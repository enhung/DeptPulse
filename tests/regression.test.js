import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  decodeCsvBytes, parseCsvBytes, parseFilesBatch,
} from '../src/core/parse.js';
import { mergeDataset, sweepOrphans, mergeBatch } from '../src/core/merge.js';
import { emptyDataset } from '../src/core/merge.js';
import {
  memberLoads, visibleLoads, perPMOverview, healthScore,
} from '../src/core/metrics.js';

const TODAY = '2026-11-30';
const enc = (s) => new Uint8Array(Buffer.from(s, 'utf8'));

// --- 1. CSV 關聯驗證與 xlsx 一致 ---
describe('CSV association validation', () => {
  const csvAlloc = 'Member,Role,ProjectID,Allocation\n李工程,後端,P-X,60\n';
  it('unknown ProjectID in Allocation CSV is an error and the row is dropped', () => {
    const r = parseCsvBytes(enc(csvAlloc), 'allocation.csv', { today: TODAY, knownProjectIds: ['P-A'] });
    expect(r.detected).toBe('Allocation');
    expect(r.issues.some((i) => i.severity === 'error' && /未知的專案編號：P-X/.test(i.message) && i.row === 2)).toBe(true);
    expect(r.dataset.allocation).toHaveLength(0);
  });
  it('known ProjectID passes (same rule as xlsx)', () => {
    const r = parseCsvBytes(enc(csvAlloc), 'allocation.csv', { today: TODAY, knownProjectIds: ['P-A', 'P-X'] });
    expect(r.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(r.dataset.allocation).toHaveLength(1);
  });
  it('same-batch Projects CSV validates a detail CSV (parseFilesBatch)', () => {
    const projects = enc('ProjectID,ProjectName,PM,Status\nP-X,測試專案,林小慧,G\n');
    const alloc = enc(csvAlloc);
    const out = parseFilesBatch(
      [{ name: 'projects.csv', buffer: projects }, { name: 'allocation.csv', buffer: alloc }],
      { today: TODAY, existingProjectIds: [] },
    );
    // pass 2 with the batch union: no unknown-ID error for P-X
    const allocRes = out.find((r) => r.detected === 'Allocation');
    expect(allocRes.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(allocRes.dataset.allocation).toHaveLength(1);
  });
});

// --- 1b. CSV 編碼 ---
describe('CSV decoding', () => {
  const csv = 'Member,Role,ProjectID,Allocation\n測試員,後端,P1,50\n';
  it('UTF-8 without BOM keeps Chinese intact', () => {
    const noBom = new Uint8Array(Buffer.from(csv, 'utf8'));
    expect(noBom[0]).not.toBe(0xef);
    const r = parseCsvBytes(noBom, 'allocation.csv', { today: TODAY, knownProjectIds: ['P1'] });
    expect(r.dataset.allocation[0].Member).toBe('測試員');
    expect(r.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
  });
  it('UTF-8 with BOM keeps Chinese intact', () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from(csv, 'utf8')]);
    const r = parseCsvBytes(bom, 'allocation.csv', { today: TODAY, knownProjectIds: ['P1'] });
    expect(r.dataset.allocation[0].Member).toBe('測試員');
  });
  it('Big5 fallback decodes with an info note', () => {
    // 測試 in Big5: B4 FA B8 D5；其餘為 ASCII
    const head = Buffer.from('Member,Role,ProjectID,Allocation\n', 'ascii');
    const row = Buffer.concat([Buffer.from([0xb4, 0xfa, 0xb8, 0xd5]), Buffer.from(',,P1,50\n', 'ascii')]);
    const big5 = new Uint8Array(Buffer.concat([head, row]));
    const d = decodeCsvBytes(big5);
    expect(d.encoding).toBe('big5');
    expect(d.text).toContain('測試');
    const r = parseCsvBytes(big5, 'allocation.csv', { today: TODAY, knownProjectIds: ['P1'] });
    expect(r.dataset.allocation[0].Member).toBe('測試');
    expect(r.issues.some((i) => i.severity === 'info' && /Big5/.test(i.message))).toBe(true);
  });
});

// --- 2. 篩選後的負載 / KPI ---
describe('filtered workload', () => {
  const dataset = {
    projects: [
      { ProjectID: 'P1', PM: '張小芬', Status: 'G', Priority: 'Med' },
      { ProjectID: 'P2', PM: '林小慧', Status: 'G', Priority: 'Med' },
    ],
    challenges: [], milestones: [],
    allocation: [
      { Member: '李工程', ProjectID: 'P1', Allocation: 60, Capacity: 100 },
      { Member: '李工程', ProjectID: 'P2', Allocation: 60, Capacity: 100 }, // 跨 PM 共 120% 超載
      { Member: '錢設計', ProjectID: 'P2', Allocation: 20, Capacity: 100 },
    ],
  };
  it('narrows members but keeps global totals', () => {
    const all = memberLoads(dataset, {});
    expect(all.find((l) => l.member === '李工程').utilization).toBe(120);
    const filteredAlloc = dataset.allocation.filter((a) => a.ProjectID === 'P1');
    const vis = visibleLoads(all, { allocation: filteredAlloc });
    expect(vis.map((l) => l.member)).toEqual(['李工程']); // 只有 P1 相關成員
    expect(vis[0].utilization).toBe(120); // 但總量仍是跨 PM 的完整負載
    expect(vis.filter((l) => l.band === 'red')).toHaveLength(1); // KPI 超載=1
  });
  it('perPMOverview avgLoad uses global totals on a filtered subset', () => {
    const sub = { ...dataset, projects: dataset.projects.filter((p) => p.PM === '張小芬') };
    const all = memberLoads(dataset, {});
    const rows = perPMOverview(sub, { today: TODAY, globalLoads: all });
    expect(rows).toHaveLength(1);
    expect(rows[0].avgLoad).toBe(120);
  });
});

// --- 3. 跨 PM 衝突：落敗方明細整組捨棄 ---
describe('cross-PM conflict drops loser details', () => {
  const mkAlloc = (member, pid) => ({ Member: member, Role: '', ProjectID: pid, Allocation: 60, Capacity: 100 });
  it('incoming wins: loser (base) details dropped', () => {
    const base = {
      projects: [{ ProjectID: 'PX', PM: 'A', LastUpdated: '2026-11-01' }],
      challenges: [{ ProjectID: 'PX', Challenge: 'old', Impact: 'Med', Status: 'Open' }],
      milestones: [], allocation: [mkAlloc('M1', 'PX')],
    };
    const incoming = {
      projects: [{ ProjectID: 'PX', PM: 'B', LastUpdated: '2026-11-05' }],
      challenges: [{ ProjectID: 'PX', Challenge: 'new', Impact: 'High', Status: 'Open' }],
      milestones: [], allocation: [mkAlloc('M2', 'PX')],
    };
    const { dataset, warnings } = mergeDataset(base, incoming);
    expect(dataset.projects).toHaveLength(1);
    expect(dataset.projects[0].PM).toBe('B');
    expect(dataset.allocation.map((a) => a.Member)).toEqual(['M2']); // M1 明細已捨棄，不會 60+60=120
    expect(dataset.challenges.map((c) => c.Challenge)).toEqual(['new']);
    expect(warnings.some((w) => /捨棄 A/.test(w.message) && /明細/.test(w.message))).toBe(true);
  });
  it('base wins: loser (incoming) details dropped', () => {
    const base = {
      projects: [{ ProjectID: 'PX', PM: 'A', LastUpdated: '2026-11-09' }],
      challenges: [], milestones: [], allocation: [mkAlloc('M1', 'PX')],
    };
    const incoming = {
      projects: [{ ProjectID: 'PX', PM: 'B', LastUpdated: '2026-11-02' }],
      challenges: [], milestones: [], allocation: [mkAlloc('M2', 'PX')],
    };
    const { dataset, warnings } = mergeDataset(base, incoming);
    expect(dataset.projects[0].PM).toBe('A');
    expect(dataset.allocation.map((a) => a.Member)).toEqual(['M1']);
    expect(warnings.some((w) => /捨棄 B/.test(w.message))).toBe(true);
  });
  it('no phantom overload after conflict', () => {
    const base = {
      projects: [{ ProjectID: 'PX', PM: 'A', LastUpdated: '2026-11-01' }],
      challenges: [], milestones: [], allocation: [{ Member: 'M', Role: '', ProjectID: 'PX', Allocation: 60, Capacity: 100 }],
    };
    const incoming = {
      projects: [{ ProjectID: 'PX', PM: 'B', LastUpdated: '2026-11-05' }],
      challenges: [], milestones: [], allocation: [{ Member: 'M', Role: '', ProjectID: 'PX', Allocation: 60, Capacity: 100 }],
    };
    const { dataset } = mergeDataset(base, incoming);
    const loads = memberLoads(dataset, {});
    expect(loads.find((l) => l.member === 'M').utilization).toBe(60); // 不是 120
  });
  it('healthScore still works on merged set', () => {
    expect(healthScore({ projects: [], challenges: [], milestones: [], allocation: [] }, { today: TODAY }).score).toBe(100);
  });
});

// --- 合併後孤兒明細（R2 阻擋項） ---
describe('post-merge orphan sweep', () => {
  it('batch replacing OLD with NEW drops stale details with file+row errors', () => {
    // 既有：PM A 的 OLD＋其投入（負載 100%）
    const first = parseFilesBatch([
      { name: 'old_projects.csv', buffer: enc('ProjectID,ProjectName,PM,Status\nOLD,舊專案,A,G\n') },
      { name: 'old_allocation.csv', buffer: enc('Member,Role,ProjectID,Allocation\n王小明,,OLD,100\n') },
    ], { today: TODAY, existingProjectIds: [] });
    let base = emptyDataset();
    for (const r of first) base = mergeDataset(base, r.dataset).dataset;
    expect(base.projects.map((p) => p.ProjectID)).toEqual(['OLD']);
    expect(memberLoads(base, {}).find((l) => l.member === '王小明').utilization).toBe(100);

    // 同一批：只含 NEW 的專案表＋仍指向 OLD 的 Allocation CSV
    // （解析當下 OLD 仍在既有資料中，故 parse 階段不報錯）
    const second = parseFilesBatch([
      { name: 'projects.csv', buffer: enc('ProjectID,ProjectName,PM,Status\nNEW,新專案,A,G\n') },
      { name: 'allocation.csv', buffer: enc('Member,Role,ProjectID,Allocation\n王小明,,OLD,100\n') },
    ], { today: TODAY, existingProjectIds: base.projects.map((p) => p.ProjectID) });
    let merged = base;
    const issues = [];
    for (const r of second) {
      issues.push(...r.issues);
      const m = mergeDataset(merged, r.dataset);
      merged = m.dataset;
      issues.push(...m.warnings, ...m.errors);
    }
    // 最終只剩 NEW；OLD 的投入列被捨棄並記 error（附原始檔名與列號）
    expect(merged.projects.map((p) => p.ProjectID)).toEqual(['NEW']);
    expect(merged.allocation).toHaveLength(0);
    const orphan = issues.find((i) => i.severity === 'error' && /OLD/.test(i.message));
    expect(orphan).toBeTruthy();
    expect(orphan.file).toBe('allocation.csv');
    expect(orphan.row).toBe(2);
    expect(orphan.sheet).toBe('Allocation');
    expect(memberLoads(merged, {})).toHaveLength(0); // 不再有 phantom 100%
  });

  it('sweepOrphans covers challenges/milestones and rows without _src', () => {
    const ds = {
      projects: [{ ProjectID: 'P1', PM: 'A' }],
      challenges: [{ ProjectID: 'PX', Challenge: 'c', _src: { file: 'ch.csv', row: 5 } }],
      milestones: [{ ProjectID: 'PY', Milestone: 'm' }],
      allocation: [{ ProjectID: 'P1', Member: 'm', Allocation: 10 }],
    };
    const errors = sweepOrphans(ds);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({ file: 'ch.csv', sheet: 'Challenges', row: 5, severity: 'error' });
    expect(errors[1].file).toBe('合併檢查'); // 缺 _src（範例資料等）仍可報
    expect(ds.challenges).toHaveLength(0);
    expect(ds.milestones).toHaveLength(0);
    expect(ds.allocation).toHaveLength(1);
  });
});

// --- 批次順序無關（R3 阻擋項） ---
describe('batch file order independence', () => {
  const projBuf = () => enc('ProjectID,ProjectName,PM,Status\nNEXT,新專案,A,G\n');
  const allocBuf = () => enc('Member,Role,ProjectID,Allocation\n王小明,,NEXT,60\n');
  const runBatch = (order) => {
    const files = {
      alloc: { name: 'allocation.csv', buffer: allocBuf() },
      proj: { name: 'projects.csv', buffer: projBuf() },
    };
    const entries = order.map((k) => files[k]);
    const parsed = parseFilesBatch(entries, { today: TODAY, existingProjectIds: [] });
    let merged = emptyDataset();
    const issues = [];
    for (const r of parsed) {
      issues.push(...r.issues);
      const m = mergeDataset(merged, r.dataset, { deferSweep: true });
      merged = m.dataset;
      issues.push(...m.warnings, ...m.errors);
    }
    issues.push(...sweepOrphans(merged));
    return { merged, issues };
  };
  it.each([['alloc', 'proj'], ['proj', 'alloc']])('order %s keeps the valid row', (a, b) => {
    const { merged, issues } = runBatch([a, b]);
    expect(merged.projects.map((p) => p.ProjectID)).toEqual(['NEXT']);
    expect(merged.allocation).toHaveLength(1);
    expect(merged.allocation[0].Member).toBe('王小明');
    expect(issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(memberLoads(merged, {}).find((l) => l.member === '王小明').utilization).toBe(60);
  });
});

// --- 批次合併與順序無關（R4 架構重構） ---
describe('mergeBatch is order-independent', () => {
  const base = {
    projects: [
      { ProjectID: 'P_OLD', ProjectName: '舊', PM: 'A', Status: 'G', Priority: 'Med', LastUpdated: '2026-11-20' },
      { ProjectID: 'P_GONE', ProjectName: '走', PM: 'A', Status: 'G', Priority: 'Med', LastUpdated: '2026-11-20' },
      { ProjectID: 'P_X', ProjectName: '叉', PM: 'D', Status: 'G', Priority: 'Med', LastUpdated: '2026-11-20' },
      { ProjectID: 'P_KEEP', ProjectName: '留', PM: 'C', Status: 'G', Priority: 'Med', LastUpdated: '2026-11-20' },
    ],
    challenges: [],
    milestones: [],
    allocation: [
      { Member: 'Alice', ProjectID: 'P_OLD', Allocation: 40, Capacity: 100 },
      { Member: 'Bob', ProjectID: 'P_GONE', Allocation: 30, Capacity: 100 },
      { Member: 'Zara', ProjectID: 'P_X', Allocation: 50, Capacity: 100 },
      { Member: 'Ken', ProjectID: 'P_KEEP', Allocation: 20, Capacity: 100 },
    ],
  };
  // 4 種情境裝在同一批：更新既有（Alice 40→60）、OLD→NEW 孤兒（Bob/chOld）、
  // 跨 PM 衝突（P_X: A 舊 vs B 新）、未動控制組（P_KEEP/C）。
  const mkBatch = () => [
    { name: 'pa.csv', buffer: enc('ProjectID,ProjectName,PM,Status,LastUpdated\nP_OLD,舊,A,G,2026-11-26\nP_NEW,新,A,G,2026-11-26\n') },
    { name: 'pb.csv', buffer: enc('ProjectID,ProjectName,PM,Status,LastUpdated\nP_X,叉,B,G,2026-11-25\n') },
    { name: 'da.csv', buffer: enc('Member,Role,ProjectID,Allocation\nAlice,,P_OLD,60\nBob,,P_GONE,30\nYan,,P_X,60\n') },
    { name: 'dc.csv', buffer: enc('ProjectID,Challenge,Impact\nP_NEW,ch1,High\nP_GONE,chOld,Med\n') },
  ];
  const canon = (res) => JSON.stringify({
    p: res.dataset.projects.map((p) => [p.ProjectID, p.PM]).sort(),
    a: res.dataset.allocation.map((a) => [a.Member, a.ProjectID, a.Allocation]).sort(),
    c: res.dataset.challenges.map((c) => [c.Challenge, c.ProjectID]).sort(),
    w: res.warnings.map((w) => w.message).sort(),
    e: res.errors.map((e) => `${e.file}#${e.row}:${e.message}`).sort(),
  });
  const run = (entries) => {
    const parsed = parseFilesBatch(entries, { today: TODAY, existingProjectIds: base.projects.map((p) => p.ProjectID) });
    const frs = parsed.map((r, i) => ({ name: entries[i].name, dataset: r.dataset }));
    const m = mergeBatch(base, frs);
    return { m, parseIssues: parsed.flatMap((r) => r.issues) };
  };
  function* permutations(arr, prefix = []) {
    if (!arr.length) yield prefix;
    for (let i = 0; i < arr.length; i++) {
      yield* permutations([...arr.slice(0, i), ...arr.slice(i + 1)], [...prefix, arr[i]]);
    }
  }
  it('all 24 orders give identical results', () => {
    const results = [];
    for (const perm of permutations(mkBatch())) {
      const { m, parseIssues } = run(perm);
      expect(parseIssues.filter((i) => i.severity === 'error')).toHaveLength(0);
      results.push(canon(m));
    }
    expect(new Set(results).size).toBe(1);
    // 內容斷言（任一順序）
    const { m } = run(mkBatch());
    expect(m.dataset.projects.map((p) => [p.ProjectID, p.PM]).sort()).toEqual([
      ['P_KEEP', 'C'], ['P_NEW', 'A'], ['P_OLD', 'A'], ['P_X', 'B'],
    ]);
    expect(m.dataset.allocation.map((a) => [a.Member, a.ProjectID, a.Allocation]).sort()).toEqual([
      ['Alice', 'P_OLD', 60], ['Ken', 'P_KEEP', 20], ['Yan', 'P_X', 60],
    ]);
    expect(m.dataset.challenges.map((c) => c.Challenge)).toEqual(['ch1']);
    expect(m.warnings.filter((w) => /P_X.*間重複.*保留更新較新/.test(w.message))).toHaveLength(1);
    const orphanFiles = m.errors.map((e) => `${e.file}#${e.row}`).sort();
    expect(orphanFiles).toEqual(['da.csv#3', 'dc.csv#3']);
  });
});

// --- 同名檔案的跨 PM 衝突（R5） ---
describe('same-name files conflict (R5)', () => {
  const mkXlsx = (pm, lu, member, chal) => {
    const wb = XLSX.utils.book_new();
    wb.Sheets['Projects'] = XLSX.utils.aoa_to_sheet([
      ['ProjectID', 'ProjectName', 'PM', 'Status', 'LastUpdated'],
      ['PX', '叉', pm, 'G', lu],
    ]);
    wb.SheetNames.push('Projects');
    wb.Sheets['Allocation'] = XLSX.utils.aoa_to_sheet([
      ['Member', 'Role', 'ProjectID', 'Allocation'],
      [member, '', 'PX', 60],
    ]);
    wb.SheetNames.push('Allocation');
    wb.Sheets['Challenges'] = XLSX.utils.aoa_to_sheet([
      ['ProjectID', 'Challenge', 'Impact'],
      ['PX', chal, 'High'],
    ]);
    wb.SheetNames.push('Challenges');
    return new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  };
  const runBoth = (order) => {
    const files = {
      a: { name: 'DeptPulse.xlsx', buffer: mkXlsx('A', '2026-11-20', 'M1', 'chA') },
      b: { name: 'DeptPulse.xlsx', buffer: mkXlsx('B', '2026-11-25', 'M2', 'chB') },
    };
    const entries = order.map((k) => files[k]);
    const parsed = parseFilesBatch(entries, { today: TODAY, existingProjectIds: [] });
    return mergeBatch(emptyDataset(), parsed.map((r, i) => ({ name: entries[i].name, dataset: r.dataset })));
  };
  const canonNoSrc = (m) => JSON.stringify({
    p: m.dataset.projects.map((p) => [p.ProjectID, p.PM]).sort(),
    a: m.dataset.allocation.map((a) => [a.Member, a.ProjectID, a.Allocation]).sort(),
    c: m.dataset.challenges.map((c) => [c.Challenge, c.ProjectID]).sort(),
    w: m.warnings.map((w) => w.message).sort(),
    e: m.errors.map((e) => `${e.file}#${e.row}:${e.message}`).sort(),
  });
  it('keeps the winner group in both orders (details NOT dropped)', () => {
    const r1 = runBoth(['a', 'b']);
    const r2 = runBoth(['b', 'a']);
    for (const m of [r1, r2]) {
      expect(m.dataset.projects.map((p) => [p.ProjectID, p.PM])).toEqual([['PX', 'B']]);
      expect(m.dataset.allocation.map((a) => a.Member)).toEqual(['M2']);
      expect(m.dataset.challenges.map((c) => c.Challenge)).toEqual(['chB']);
      expect(m.errors).toHaveLength(0);
      expect(m.warnings.some((w) => /保留.*B.*整組/.test(w.message))).toBe(true);
    }
    expect(canonNoSrc(r1)).toBe(canonNoSrc(r2));
  });
  it('labels disambiguate same names in row sources', () => {
    const m = runBoth(['a', 'b']);
    expect(m.dataset.allocation[0]._src.file).toBe('DeptPulse.xlsx（第2個檔案）');
    const m2 = runBoth(['b', 'a']);
    expect(m2.dataset.allocation[0]._src.file).toBe('DeptPulse.xlsx（第1個檔案）');
  });
  it('permutations with same-named files + control file are identical', () => {
    const ctrl = { name: 'ctrl.csv', buffer: enc('ProjectID,ProjectName,PM,Status\nP,控,C,G\n') };
    const mk = () => ([
      { name: 'DeptPulse.xlsx', buffer: mkXlsx('A', '2026-11-20', 'M1', 'chA') },
      { name: 'DeptPulse.xlsx', buffer: mkXlsx('B', '2026-11-25', 'M2', 'chB') },
      ctrl,
    ]);
    const outs = [];
    const permIdx = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const pi of permIdx) {
      const entries = pi.map((i) => mk()[i]);
      const parsed = parseFilesBatch(entries, { today: TODAY, existingProjectIds: [] });
      outs.push(canonNoSrc(mergeBatch(emptyDataset(), parsed.map((r, i) => ({ name: entries[i].name, dataset: r.dataset })))));
    }
    expect(new Set(outs).size).toBe(1);
    expect(JSON.parse(outs[0]).p).toEqual([['P', 'C'], ['PX', 'B']]);
  });
});
