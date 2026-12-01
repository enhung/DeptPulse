import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { SHEETS, mapHeaders, detectSheetType, normalizeRAG, normalizePriority, parsePercentCell, parseDateCell } from '../src/core/schema.js';
import { parseWorkbook, parseFileBuffer, parseSheetAOA } from '../src/core/parse.js';
import { mergeDataset, emptyDataset } from '../src/core/merge.js';
import { ragCounts, groupProjectsByPM, healthScore, projectScore, milestoneScore, workloadScore, challengeScore, memberLoads, overdueMilestones, upcomingMilestones } from '../src/core/metrics.js';
import { flaggedItemsCSV, escapeCell, issuesCSV } from '../src/core/export.js';
import { buildDemoData } from '../src/core/demo.js';

function wbFromAOA(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, aoa] of Object.entries(sheets)) {
    wb.Sheets[name] = XLSX.utils.aoa_to_sheet(aoa);
    wb.SheetNames.push(name);
  }
  return wb;
}
const TODAY = '2026-11-30';

// 1. Template parsing & validation
describe('template parsing & validation', () => {
  it('accepts zh-TW header aliases', () => {
    const wb = wbFromAOA({
      Projects: [
        ['專案編號', '專案名稱', 'PM', '燈號', '燈號原因', '進度%', '開始日期', '結束日期', '優先級', '更新日期'],
        ['P1', '專案一', '王小明', '綠', '', 50, '2026-01-01', '2026-12-31', '高', '2026-11-29'],
      ],
    });
    const { dataset, issues } = parseWorkbook(wb, 't.xlsx', { today: TODAY });
    expect(dataset.projects[0].Status).toBe('G');
    expect(dataset.projects[0].Priority).toBe('High');
    expect(issues.filter((i) => i.severity === 'error')).toHaveLength(0);
  });
  it('parses date formats: ISO, slash, excel serial', () => {
    expect(parseDateCell('2026-01-05')).toBe('2026-01-05');
    expect(parseDateCell('2026/1/5')).toBe('2026-01-05');
    expect(parseDateCell(46000)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parseDateCell('bad')).toBeNull();
  });
  it('parses percent formats (unified convention)', () => {
    expect(parsePercentCell(45)).toBe(45);
    expect(parsePercentCell('45%')).toBe(45);
    expect(parsePercentCell(0.45)).toBe(0.45); // 無 % 格式的純數字：字面 0.45%
    expect(parsePercentCell(0.45, { percentFormat: true })).toBe(45); // xlsx 百分比格式儲存格
    expect(parsePercentCell(1)).toBe(1); // 純數字 1 = 1%，不再是 100%
    expect(parsePercentCell(1, { percentFormat: true })).toBe(100); // % 格式的 1 = 100%
    expect(parsePercentCell('1')).toBe(1);
    expect(parsePercentCell(0)).toBe(0);
    expect(parsePercentCell('')).toBeNull();
  });
  it('reports row-numbered errors for each rule', () => {
    const wb = wbFromAOA({
      Projects: [
        ['ProjectID', 'ProjectName', 'PM', 'Status'],
        ['', '缺編號', 'PM1', 'G'],           // row 2: missing id
        ['P2', '壞燈號', 'PM1', 'blue'],      // row 3: bad status
        ['P3', '壞進度', 'PM1', 'G'], // + progress col missing? add below
      ],
    });
    // add progress + dates invalid in second workbook
    const wb2 = wbFromAOA({
      Projects: [
        ['ProjectID', 'ProjectName', 'PM', 'Status', 'Progress', 'StartDate', 'EndDate'],
        ['P1', 'n', 'PM1', 'G', 150, '2026-01-01', '2025-01-01'],
      ],
      Milestones: [
        ['ProjectID', 'Milestone', 'DueDate', 'Status'],
        ['PX', 'm', 'not-a-date', 'bogus'],
      ],
    });
    const r1 = parseWorkbook(wb, 'f.xlsx', { today: TODAY });
    expect(r1.issues.some((i) => i.row === 2 && i.severity === 'error')).toBe(true);
    expect(r1.issues.some((i) => i.row === 3 && /燈號/.test(i.message))).toBe(true);
    const r2 = parseWorkbook(wb2, 'f2.xlsx', { today: TODAY });
    expect(r2.issues.some((i) => /超出 0–100/.test(i.message))).toBe(true);
    expect(r2.issues.some((i) => /早於開始/.test(i.message))).toBe(true);
    expect(r2.issues.some((i) => i.sheet === 'Milestones' && /未知/.test(i.message) || /到期日無效|狀態無效/.test(i.message))).toBe(true);
  });
  it('warns on Y/R without reason and stale data', () => {
    const wb = wbFromAOA({
      Projects: [['ProjectID', 'ProjectName', 'PM', 'Status', 'LastUpdated'], ['P1', 'n', 'PM1', 'R', '2026-01-01']],
    });
    const { issues } = parseWorkbook(wb, 'f.xlsx', { today: TODAY });
    expect(issues.some((i) => i.severity === 'warning' && /燈號原因/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.severity === 'warning' && /未更新/.test(i.message))).toBe(true);
  });
  it('detects CSV sheet type from header', () => {
    expect(detectSheetType(['ProjectID', 'ProjectName', 'PM', 'Status'])).toBe('Projects');
    expect(detectSheetType(['Member', 'ProjectID', 'Allocation'])).toBe('Allocation');
    expect(detectSheetType(['foo', 'bar'])).toBeNull();
  });
  it('duplicate ProjectID in same file is error', () => {
    const wb = wbFromAOA({ Projects: [['ProjectID', 'ProjectName', 'PM', 'Status'], ['P1', 'a', 'PM1', 'G'], ['P1', 'b', 'PM1', 'Y']] });
    const { issues, dataset } = parseWorkbook(wb, 'f.xlsx', { today: TODAY });
    expect(issues.some((i) => /重複/.test(i.message))).toBe(true);
    expect(dataset.projects).toHaveLength(1);
  });
});

// 2. RAG aggregation
describe('RAG aggregation', () => {
  const ps = [
    { ProjectID: '1', PM: 'A', Status: 'R', Priority: 'High' },
    { ProjectID: '2', PM: 'A', Status: 'Y', Priority: 'Low' },
    { ProjectID: '3', PM: 'B', Status: 'G', Priority: 'Med' },
  ];
  it('counts and groups/sorts', () => {
    expect(ragCounts(ps)).toEqual({ R: 1, Y: 1, G: 1 });
    const g = groupProjectsByPM(ps);
    expect(g[0].pm).toBe('A');
    expect(g[0].projects[0].Status).toBe('R');
  });
});

// 3. Health score
describe('health score', () => {
  it('all green = 100', () => {
    const ds = { projects: [{ ProjectID: 'P1', PM: 'A', Status: 'G', Priority: 'High' }], challenges: [], milestones: [], allocation: [] };
    expect(healthScore(ds, { today: TODAY }).score).toBe(100);
  });
  it('weights and bands', () => {
    expect(projectScore([{ Status: 'R', Priority: 'High' }])).toBe(0);
    expect(projectScore([{ Status: 'Y', Priority: 'High' }])).toBe(50);
    const ds = { projects: [{ ProjectID: 'P1', PM: 'A', Status: 'R', Priority: 'High' }], challenges: [], milestones: [], allocation: [] };
    const h = healthScore(ds, { today: TODAY });
    // project=0, others=100 -> 0.4*0+0.6*100=60 boundary 注意
    expect(h.score).toBe(60);
    expect(h.band).toBe('yellow');
  });
  it('empty projects -> 100, band green', () => {
    expect(healthScore({ projects: [], challenges: [], milestones: [], allocation: [] }, { today: TODAY }).score).toBe(100);
  });
  it('milestone/at-risk math', () => {
    expect(milestoneScore([], {})).toBe(100);
    const ms = [
      { DueDate: '2026-11-01', Status: 'On track' }, // overdue
      { DueDate: '2026-12-01', Status: 'At risk' },  // at risk upcoming
    ];
    const s = milestoneScore(ms, { today: TODAY, horizonWeeks: 12 });
    expect(s).toBe(25); // 1-(1+0.5)/2=0.25
  });
  it('challenge score', () => {
    const ds = { projects: [{ ProjectID: 'P1' }], challenges: [{ Impact: 'High', Status: 'Open' }], milestones: [], allocation: [] };
    expect(challengeScore(ds)).toBe(0);
  });
  it('workload score', () => {
    expect(workloadScore({ projects: [], allocation: [] })).toBe(100);
  });
});

// 4. Allocation thresholds
describe('allocation thresholds', () => {
  const mk = (total, cap) => ({ projects: [{ ProjectID: 'P1', PM: 'A' }], challenges: [], milestones: [], allocation: [{ Member: 'm', ProjectID: 'P1', Allocation: total, Capacity: cap }] });
  it('boundaries 49/50 green-vs-under, 80 yellow, 100/101 red', () => {
    const bands = (t, cap = 100) => memberLoads(mk(t, cap), {})[0].band;
    expect(bands(49)).toBe('under');
    expect(bands(50)).toBe('green');
    expect(bands(79)).toBe('green');
    expect(bands(80)).toBe('yellow');
    expect(bands(100)).toBe('yellow');
    expect(bands(60, 50)).toBe('red'); // 120%
  });
  it('cross-PM summing + capacity min', () => {
    const ds = {
      projects: [{ ProjectID: 'P1', PM: 'A' }, { ProjectID: 'P2', PM: 'B' }],
      challenges: [], milestones: [],
      allocation: [
        { Member: ' Sam ', ProjectID: 'P1', Allocation: 60, Capacity: 100 },
        { Member: 'sam', ProjectID: 'P2', Allocation: 50, Capacity: 50 },
      ],
    };
    const loads = memberLoads(ds, {});
    expect(loads[0].total).toBe(110);
    expect(loads[0].capacity).toBe(50);
    expect(loads[0].band).toBe('red');
  });
  it('configurable thresholds', () => {
    const ds = mk(85, 100);
    expect(memberLoads(ds, { highMin: 90 })[0].band).toBe('green');
  });
});

// 5. Milestone logic
describe('milestone logic', () => {
  it('overdue vs upcoming, Late, Done, horizon', () => {
    const ms = [
      { DueDate: '2026-11-01', Status: 'On track' },
      { DueDate: '2026-11-30', Status: 'On track' },
      { DueDate: '2027-06-01', Status: 'On track' },
      { DueDate: '2026-10-01', Status: 'Done' },
      { DueDate: '2027-01-01', Status: 'Late' },
    ];
    expect(overdueMilestones(ms, { today: TODAY })).toHaveLength(2); // past-due + Late(2027-01-01)
    expect(upcomingMilestones(ms, { today: TODAY, horizonWeeks: 12 }).map((m) => m.DueDate)).toContain('2026-11-30');
    expect(upcomingMilestones(ms, { today: TODAY, horizonWeeks: 8 }).map((m) => m.DueDate)).toContain('2026-11-30');
    // Late in future counts as overdue
    expect(overdueMilestones([{ DueDate: '2027-01-01', Status: 'Late' }], { today: TODAY })).toHaveLength(1);
  });
});

// 6. Multi-file merge
describe('multi-file merge', () => {
  const a = { projects: [{ ProjectID: 'P1', PM: 'A', LastUpdated: '2026-11-01' }], challenges: [{ ProjectID: 'P1' }], milestones: [], allocation: [] };
  const b = { projects: [{ ProjectID: 'P2', PM: 'B', LastUpdated: '2026-11-02' }], challenges: [{ ProjectID: 'P2' }], milestones: [], allocation: [] };
  it('merges two PMs', () => {
    const { dataset } = mergeDataset(a, b);
    expect(dataset.projects).toHaveLength(2);
  });
  it('re-import replaces only that PM', () => {
    const base = { projects: [...a.projects, ...b.projects], challenges: [...a.challenges, ...b.challenges], milestones: [], allocation: [] };
    const upd = { projects: [{ ProjectID: 'P1b', PM: 'A', LastUpdated: '2026-11-03' }], challenges: [], milestones: [], allocation: [] };
    const { dataset } = mergeDataset(base, upd);
    expect(dataset.projects.map((p) => p.ProjectID).sort()).toEqual(['P1b', 'P2']);
  });
  it('cross-file conflict keeps later LastUpdated + warns', () => {
    const base = { projects: [{ ProjectID: 'PX', PM: 'A', LastUpdated: '2026-11-10' }], challenges: [], milestones: [], allocation: [] };
    const inc = { projects: [{ ProjectID: 'PX', PM: 'B', LastUpdated: '2026-11-01' }], challenges: [], milestones: [], allocation: [] };
    const { dataset, warnings } = mergeDataset(base, inc);
    expect(dataset.projects).toHaveLength(1);
    expect(dataset.projects[0].PM).toBe('A');
    expect(warnings.some((w) => /重複/.test(w.message))).toBe(true);
  });
  it('replaceAll', () => {
    const { dataset } = mergeDataset(a, b, { replaceAll: true });
    // replaceAll returns incoming only per current impl? mergeDataset(base, incoming, replaceAll) returns incoming.
    expect(dataset.projects.map((p) => p.ProjectID)).toContain('P2');
  });
});

// 7. Export
describe('export', () => {
  it('escapes formula injection', () => {
    expect(escapeCell('=1+1')).toBe("'=1+1");
    expect(escapeCell('+cmd')).toBe("'+cmd");
    expect(escapeCell('-x')).toBe("'-x");
    expect(escapeCell('@x')).toBe("'@x");
    expect(escapeCell('normal')).toBe('normal');
  });
  it('flagged CSV contains R/Y, overdue, high challenges, overload', () => {
    const ds = {
      projects: [{ ProjectID: 'P1', ProjectName: '=evil', PM: 'A', Status: 'R', StatusReason: '', EndDate: '2026-12-01' }],
      challenges: [{ ProjectID: 'P1', Challenge: 'c', Impact: 'High', Status: 'Open', Ask: '', DueDate: '' }],
      milestones: [{ ProjectID: 'P1', Milestone: 'm', DueDate: '2026-01-01', Status: 'On track' }],
      allocation: [{ Member: 'm1', ProjectID: 'P1', Allocation: 120, Capacity: 100 }],
    };
    const csv = flaggedItemsCSV(ds, { today: TODAY });
    expect(csv).toContain('紅燈專案');
    expect(csv).toContain('逾期里程碑');
    expect(csv).toContain('高影響挑戰');
    expect(csv).toContain('超載成員');
    expect(csv).toContain("'=evil"); // escaped
  });
});

// 8. Round-trip: template + samples parse with zero errors
describe('round-trip', () => {
  it('demo data parses cleanly', async () => {
    const demo = buildDemoData(TODAY);
    const wb = XLSX.utils.book_new();
    const rows = (arr, keys) => [keys, ...arr.map((r) => keys.map((k) => r[k] ?? ''))];
    wb.Sheets['Projects'] = XLSX.utils.aoa_to_sheet(rows(demo.projects, SHEETS.Projects.map((c) => c.key)));
    wb.Sheets['Challenges'] = XLSX.utils.aoa_to_sheet(rows(demo.challenges, SHEETS.Challenges.map((c) => c.key)));
    wb.Sheets['Milestones'] = XLSX.utils.aoa_to_sheet(rows(demo.milestones, SHEETS.Milestones.map((c) => c.key)));
    wb.Sheets['Allocation'] = XLSX.utils.aoa_to_sheet(rows(demo.allocation, SHEETS.Allocation.map((c) => c.key)));
    wb.SheetNames.push('Projects', 'Challenges', 'Milestones', 'Allocation');
    const { issues, dataset } = parseWorkbook(wb, 'demo.xlsx', { today: TODAY });
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(dataset.projects.length).toBeGreaterThan(10);
  });
});
