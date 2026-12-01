// 匯入完整性回歸（fix/import-integrity）：Jensen 驗收清單的逐項證明測試。
// 第 1、4 項在 main 上已修好（無法重現缺陷）——這裡用測試鎖定行為；
// 其餘各項對應本 PR 的修正，每個 describe 對照一個驗收項目。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { parseFilesBatch, parseCsvBytes, parseFileBuffer } from '../src/core/parse.js';
import { mergeBatch, emptyDataset } from '../src/core/merge.js';
import { memberLoads, healthScore } from '../src/core/metrics.js';
import { parsePercentCell, parseNumberSetting } from '../src/core/schema.js';

const TODAY = '2026-11-30';
const enc = (s) => new Uint8Array(Buffer.from(s, 'utf8'));
const projCsv = (pm, lu, pid, name = '專案') =>
  enc(`ProjectID,ProjectName,PM,Status,LastUpdated\n${pid},${name},${pm},G,${lu}\n`);
const allocCsv = (member, pid, pct) =>
  enc(`Member,Role,ProjectID,Allocation\n${member},,${pid},${pct}\n`);
const runBatch = (entries, base = emptyDataset()) => {
  const parsed = parseFilesBatch(entries, { today: TODAY, existingProjectIds: base.projects.map((p) => p.ProjectID) });
  const m = mergeBatch(base, parsed.map((r, i) => ({ name: entries[i].name, dataset: r.dataset })));
  return { m, parsed };
};
function* permutations(arr, prefix = []) {
  if (!arr.length) yield prefix;
  for (let i = 0; i < arr.length; i++) {
    yield* permutations([...arr.slice(0, i), ...arr.slice(i + 1)], [...prefix, arr[i]]);
  }
}

// --- 驗收 1：四個 CSV 一起匯入（projects 排最後，並測所有順序） ---
// 在 main 上已無法重現「明細被靜默刪除」；本測試用實際樣本檔鎖定該行為。
describe('驗收 1：四個樣本 CSV、全部 24 種順序', () => {
  const names = ['allocation.csv', 'challenges.csv', 'milestones.csv', 'projects.csv'];
  const bufs = Object.fromEntries(names.map((n) => [
    n, new Uint8Array(readFileSync(new URL(`../public/samples/${n}`, import.meta.url))),
  ]));
  const canon = (r) => JSON.stringify({
    p: r.m.dataset.projects.map((p) => [p.ProjectID, p.PM]).sort(),
    a: r.m.dataset.allocation.map((x) => [x.Member, x.ProjectID, x.Allocation]).sort(),
    c: r.m.dataset.challenges.map((x) => [x.Challenge, x.ProjectID]).sort(),
    ms: r.m.dataset.milestones.map((x) => [x.Milestone, x.ProjectID]).sort(),
    w: r.m.warnings.map((x) => x.message).sort(),
    e: r.m.errors.map((x) => x.message).sort(),
    pi: r.parsed.flatMap((x) => x.issues).map((x) => x.message).sort(),
  });
  const run = (order) => runBatch(order.map((n) => ({ name: n, buffer: bufs[n] })));

  it('所有排列順序結果完全一致（含 projects.csv 排最後）', () => {
    const results = [];
    let count = 0;
    for (const perm of permutations(names)) {
      count++;
      results.push(canon(run(perm)));
    }
    expect(count).toBe(24);
    expect(new Set(results).size).toBe(1);
  });

  it('明細筆數符合預期、零靜默刪除（無警告無錯誤）', () => {
    const { m, parsed } = run([...names.slice(0, 3), 'projects.csv']); // projects 排最後
    expect(m.dataset.projects).toHaveLength(14);
    expect(m.dataset.allocation).toHaveLength(20);
    expect(m.dataset.challenges).toHaveLength(7);
    expect(m.dataset.milestones).toHaveLength(18);
    expect(m.warnings).toHaveLength(0);
    expect(m.errors).toHaveLength(0);
    expect(parsed.flatMap((r) => r.issues).filter((i) => i.severity === 'error')).toHaveLength(0);
  });
});

// --- 驗收 2：衝突 ProjectID 只保留勝方整組，60% 不變 120% ---
describe('驗收 2：衝突 ProjectID 的明細歸屬', () => {
  const mkXlsx = (pm, lu, member) => {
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
    return new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  };

  it('自含式活頁簿（同一檔案）：只保留勝方專案與勝方明細，60% 維持 60%', () => {
    for (const order of [[0, 1], [1, 0]]) {
      const files = [
        { name: 'DeptPulse.xlsx', buffer: mkXlsx('A', '2026-11-01', 'M1') },
        { name: 'DeptPulse.xlsx', buffer: mkXlsx('B', '2026-11-05', 'M2') },
      ];
      const { m } = runBatch(order.map((i) => files[i]));
      expect(m.dataset.projects.map((p) => p.PM)).toEqual(['B']);
      expect(m.dataset.allocation.map((a) => a.Member)).toEqual(['M2']);
      expect(m.dataset.allocation.map((a) => a.Allocation)).toEqual([60]);
      expect(memberLoads(m.dataset, {}).find((l) => l.member === 'M2').utilization).toBe(60);
    }
  });

  it('同 PM 新舊版 + 分離明細檔：同一成員 60% 不被加成 120%', () => {
    for (const order of [[0, 1], [1, 0]]) {
      const sets = [
        [
          { name: 'old-projects.csv', buffer: projCsv('Amy', '2026-11-01', 'P1') },
          { name: 'old-allocation.csv', buffer: allocCsv('小明', 'P1', 60) },
        ],
        [
          { name: 'new-projects.csv', buffer: projCsv('Amy', '2026-11-25', 'P1') },
          { name: 'new-allocation.csv', buffer: allocCsv('小明', 'P1', 60) },
        ],
      ];
      const { m } = runBatch(order.flatMap((i) => sets[i]));
      expect(m.dataset.projects).toHaveLength(1); // ProjectID 去重
      expect(m.dataset.projects[0].LastUpdated).toBe('2026-11-25'); // 新版勝出
      expect(m.dataset.allocation).toHaveLength(1); // 明細去重：不會 60+60
      expect(m.dataset.allocation[0].Allocation).toBe(60);
      expect(memberLoads(m.dataset, {}).find((l) => l.member === '小明').utilization).toBe(60);
    }
  });

  it('跨 PM + 分離明細檔（同成員兩邊都有）：去重為一筆 60%，並警告無法自動判定歸屬', () => {
    const files = [
      { name: 'a-projects.csv', buffer: projCsv('A', '2026-11-01', 'PX') },
      { name: 'a-allocation.csv', buffer: allocCsv('小明', 'PX', 60) },
      { name: 'b-projects.csv', buffer: projCsv('B', '2026-11-05', 'PX') },
      { name: 'b-allocation.csv', buffer: allocCsv('小明', 'PX', 60) },
    ];
    for (const order of [files, [files[2], files[3], files[0], files[1]]]) {
      const { m } = runBatch(order);
      expect(m.dataset.projects.map((p) => p.PM)).toEqual(['B']); // 勝方專案
      expect(m.dataset.allocation).toHaveLength(1); // 同成員去重
      expect(m.dataset.allocation[0].Allocation).toBe(60); // 60% 不變 120%
      expect(m.warnings.some((w) => /PX.*重複/.test(w.message) && /保留更新較新的 B/.test(w.message))).toBe(true);
      expect(m.warnings.some((w) => /無法自動判定歸屬/.test(w.message) && /a-allocation\.csv/.test(w.message) && /b-allocation\.csv/.test(w.message))).toBe(true);
    }
  });
});

// --- 驗收 3：同 PM 新舊版、PM 取代、同檔名都有警告，不誤刪勝方 ---
describe('驗收 3：新舊版 / 取代 / 同名檔案的警告', () => {
  it('同 PM 兩檔重複定義同一專案：警告新舊版（不再靜默）', () => {
    const { m } = runBatch([
      { name: 'team-a-old.csv', buffer: projCsv('Amy', '2026-11-01', 'P1') },
      { name: 'team-a-new.csv', buffer: projCsv('Amy', '2026-11-25', 'P1') },
    ]);
    expect(m.dataset.projects).toHaveLength(1);
    expect(m.warnings.some((w) => /新舊版本/.test(w.message) && /team-a-old\.csv/.test(w.message) && /team-a-new\.csv/.test(w.message))).toBe(true);
  });

  it('既有資料的 PM 被取代：報告列出更新/移除的專案與明細', () => {
    const base = {
      projects: [
        { ProjectID: 'P1', ProjectName: '舊一', PM: 'A', Status: 'G', Priority: 'Med', LastUpdated: '2026-11-01' },
        { ProjectID: 'P2', ProjectName: '舊二', PM: 'A', Status: 'G', Priority: 'Med', LastUpdated: '2026-11-01' },
      ],
      challenges: [], milestones: [],
      allocation: [{ Member: 'M1', Role: '', ProjectID: 'P2', Allocation: 60, Capacity: 100 }],
    };
    const { m } = runBatch([{ name: 'team-a-new.csv', buffer: projCsv('A', '2026-11-25', 'P1') }], base);
    expect(m.dataset.projects.map((p) => p.ProjectID)).toEqual(['P1']); // P2 已移除
    expect(m.dataset.allocation).toHaveLength(0); // M1 的投入隨 P2 移除
    const w = m.warnings.find((x) => /已取代 PM A 的既有資料/.test(x.message));
    expect(w).toBeTruthy();
    expect(w.message).toContain('更新 1 筆（P1）');
    expect(w.message).toContain('移除 1 筆未再出現的專案（P2）');
    expect(w.message).toContain('投入 1');
  });

  it('兩位 PM 都用範本同名檔案：同名警告 + 勝方整組保留（不誤刪勝方）', () => {
    const a = { name: 'DeptPulse_template.csv', buffer: projCsv('A', '2026-11-01', 'PX') };
    const b = { name: 'DeptPulse_template.csv', buffer: projCsv('B', '2026-11-25', 'PX') };
    for (const order of [[a, b], [b, a]]) {
      const { m } = runBatch(order);
      expect(m.dataset.projects.map((p) => p.PM)).toEqual(['B']); // 勝方資料完整保留
      expect(m.warnings.some((w) => /同名檔案「DeptPulse_template\.csv」/.test(w.message))).toBe(true);
      expect(m.warnings.some((w) => /PX.*保留更新較新的 B/.test(w.message))).toBe(true);
    }
  });
});

// --- 驗收 4：CSV ProjectID 驗證（main 已修好；鎖定行為） ---
describe('驗收 4：未知 ProjectID 逐列拒絕、無幽靈成員', () => {
  it('無法對應到專案的列：錯誤附檔名與列號、該列捨棄、成員統計不受污染', () => {
    const { m, parsed } = runBatch([
      { name: 'projects.csv', buffer: enc('ProjectID,ProjectName,PM,Status\nP1,專案一,A,G\n') },
      { name: 'allocation.csv', buffer: enc('Member,Role,ProjectID,Allocation\n幽靈,,P-GHOST,60\n小明,,P1,40\n') },
    ]);
    const parseErr = parsed[1].issues.find((i) => i.severity === 'error' && /P-GHOST/.test(i.message));
    expect(parseErr).toMatchObject({ file: 'allocation.csv', row: 2, column: 'ProjectID' });
    expect(m.dataset.allocation.map((a) => a.Member)).toEqual(['小明']); // 幽靈列已拒
    const loads = memberLoads(m.dataset, {});
    expect(loads.map((l) => l.member)).toEqual(['小明']); // 無幽靈成員
    expect(loads[0].utilization).toBe(40);
  });
});

// --- 驗收 5：百分比單位（CSV 與 xlsx 統一約定）的邊界 ---
describe('驗收 5：百分比邊界（0、0.5、1、1.0、50、100、60%、100%、空白、負數、>100）', () => {
  it('CSV 端到端：純數字照字面（1 = 1%），% 字串去 %，負數/>100/空白是錯誤', () => {
    const csv = [
      'Member,Role,ProjectID,Allocation',
      'A0,,P1,0',
      'A05,,P1,0.5',
      'A1,,P1,1',
      'A10,,P1,1.0',
      'A50,,P1,50',
      'A100,,P1,100',
      'A60p,,P1,60%',
      'A100p,,P1,100%',
      'Aneg,,P1,-5',
      'Aover,,P1,150',
      'Ablank,,P1,',
    ].join('\n');
    const r = parseCsvBytes(enc(csv + '\n'), 'allocation.csv', { today: TODAY, knownProjectIds: ['P1'] });
    const byMember = new Map(r.dataset.allocation.map((a) => [a.Member, a.Allocation]));
    expect(byMember.get('A0')).toBe(0);
    expect(byMember.get('A05')).toBe(0.5);
    expect(byMember.get('A1')).toBe(1); // 不再被當成 100%
    expect(byMember.get('A10')).toBe(1);
    expect(byMember.get('A50')).toBe(50);
    expect(byMember.get('A100')).toBe(100);
    expect(byMember.get('A60p')).toBe(60);
    expect(byMember.get('A100p')).toBe(100);
    // 錯誤列：負數、>100、空白（Allocation 必填）
    const errs = r.issues.filter((i) => i.severity === 'error');
    expect(errs.map((i) => i.row).sort((x, y) => x - y)).toEqual([2 + 8, 2 + 9, 2 + 10]);
    expect(errs.some((i) => /超出 0–100/.test(i.message) && /-5/.test(i.message))).toBe(true);
    expect(errs.some((i) => /超出 0–100/.test(i.message) && /150/.test(i.message))).toBe(true);
    expect(errs.some((i) => /無效或缺少/.test(i.message))).toBe(true);
    expect(r.dataset.allocation).toHaveLength(8);
  });

  it('xlsx 端到端：% 格式儲存格 ×100（0.45 -> 45、1 -> 100）；純數字照字面（1 -> 1）', () => {
    const mk = (z) => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ['Member', 'Role', 'ProjectID', 'Allocation'],
        ['Amy', '', 'P1', 0.45],
        ['Bob', '', 'P1', 1],
      ]);
      if (z) {
        ws['D2'].z = z;
        ws['D3'].z = z;
      }
      wb.Sheets['Allocation'] = ws;
      wb.SheetNames.push('Allocation');
      return new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    };
    const withFmt = parseFileBuffer(mk('0%'), 'fmt.xlsx', { today: TODAY, knownProjectIds: ['P1'] });
    expect(withFmt.dataset.allocation.find((a) => a.Member === 'Amy').Allocation).toBe(45);
    expect(withFmt.dataset.allocation.find((a) => a.Member === 'Bob').Allocation).toBe(100);
    const plain = parseFileBuffer(mk(null), 'plain.xlsx', { today: TODAY, knownProjectIds: ['P1'] });
    expect(plain.dataset.allocation.find((a) => a.Member === 'Amy').Allocation).toBe(0.45);
    expect(plain.dataset.allocation.find((a) => a.Member === 'Bob').Allocation).toBe(1);
  });

  it('parsePercentCell 直接邊界', () => {
    expect(parsePercentCell(0)).toBe(0);
    expect(parsePercentCell(0.5)).toBe(0.5);
    expect(parsePercentCell(1)).toBe(1);
    expect(parsePercentCell(1, { percentFormat: true })).toBe(100);
    expect(parsePercentCell(50)).toBe(50);
    expect(parsePercentCell(100)).toBe(100);
    expect(parsePercentCell('100%')).toBe(100);
    expect(parsePercentCell('60%')).toBe(60);
    expect(parsePercentCell('')).toBeNull();
    expect(parsePercentCell(null)).toBeNull();
    expect(parsePercentCell(-5)).toBe(-5); // 範圍檢查由 validateRow 報錯
    expect(parsePercentCell(150)).toBe(150);
  });
});

// --- 驗收 7：權重 0 是合法值；分數恆 0–100 ---
describe('驗收 7：設定值 0 與健康分數正規化', () => {
  const allGreen = { projects: [{ ProjectID: 'P1', PM: 'A', Status: 'G', Priority: 'High' }], challenges: [], milestones: [], allocation: [] };
  const allRed = { projects: [{ ProjectID: 'P1', PM: 'A', Status: 'R', Priority: 'High' }], challenges: [], milestones: [], allocation: [] };

  it('parseNumberSetting：填 0 保留 0；未填/無效/負數回預設', () => {
    expect(parseNumberSetting('0', 0.2)).toBe(0);
    expect(parseNumberSetting('', 0.2)).toBe(0.2);
    expect(parseNumberSetting(null, 0.2)).toBe(0.2);
    expect(parseNumberSetting('abc', 0.2)).toBe(0.2);
    expect(parseNumberSetting('-5', 0.2)).toBe(0.2); // 舊版會存成 -5
    expect(parseNumberSetting('0.6', 0.2)).toBe(0.6);
  });

  it('全綠 + wP=1 其他 0：分數 100（舊版在此會變 160）', () => {
    expect(healthScore(allGreen, { today: TODAY, weights: { wP: 1, wM: 0, wW: 0, wC: 0 } }).score).toBe(100);
  });

  it('權重和不等於 1 也不會超過 100（正規化）', () => {
    // 使用者填 wP=1、其他被舊版改回 0.2 的情境：總和 1.6，全綠仍應 <= 100
    const h = healthScore(allGreen, { today: TODAY, weights: { wP: 1, wM: 0.2, wW: 0.2, wC: 0.2 } });
    expect(h.score).toBeLessThanOrEqual(100);
    expect(h.score).toBeGreaterThanOrEqual(0);
    // 極端大權重也夾在 0–100（正規化：舊版會算出 5000）
    const big = healthScore(allRed, { today: TODAY, weights: { wP: 50, wM: 50, wW: 0, wC: 0 } });
    expect(big.score).toBe(50); // (0×50 + 100×50) / 100
  });

  it('權重全 0：採等權平均，不除以零', () => {
    const h = healthScore(allRed, { today: TODAY, weights: { wP: 0, wM: 0, wW: 0, wC: 0 } });
    expect(h.score).toBe(75); // (0+100+100+100)/4
  });
});

// --- 驗收 5b：小數誤填提示（使用者決策 2026-12-01） ---
describe('驗收 5b：整份檔案投入% 都 ≤ 1 時提示可能誤填小數', () => {
  const allocCsvOf = (vals) => enc(`Member,Role,ProjectID,Allocation\n${vals.map((v, i) => `M${i},,P1,${v}`).join('\n')}\n`);
  const hintOf = (r) => r.issues.find((i) => i.severity === 'warning' && /可能把比例誤填成小數/.test(i.message));

  it('全部 ≤ 1（0.45、0.6）：出現警告附檔名，資料照字面匯入', () => {
    const r = parseCsvBytes(allocCsvOf(['0.45', '0.6']), 'decimal-allocation.csv', { today: TODAY, knownProjectIds: ['P1'] });
    const hint = hintOf(r);
    expect(hint).toBeTruthy();
    expect(hint.file).toBe('decimal-allocation.csv');
    expect(hint.message).toContain('0.45');
    expect(r.dataset.allocation.map((a) => a.Allocation)).toEqual([0.45, 0.6]); // 不自動換算
  });
  it('混合（0.45 與 60）或全為正常值：不警告', () => {
    expect(hintOf(parseCsvBytes(allocCsvOf(['0.45', '60']), 'mixed.csv', { today: TODAY, knownProjectIds: ['P1'] }))).toBeFalsy();
    expect(hintOf(parseCsvBytes(allocCsvOf(['60', '100']), 'normal.csv', { today: TODAY, knownProjectIds: ['P1'] }))).toBeFalsy();
  });
  it('單筆 0 也會提示（0 ≤ 1）；空檔不提示', () => {
    expect(hintOf(parseCsvBytes(allocCsvOf(['0']), 'zero.csv', { today: TODAY, knownProjectIds: ['P1'] }))).toBeTruthy();
    const empty = parseCsvBytes(enc('Member,Role,ProjectID,Allocation\n'), 'empty.csv', { today: TODAY, knownProjectIds: ['P1'] });
    expect(hintOf(empty)).toBeFalsy();
  });
  it('xlsx：無格式的小數會提示；% 格式儲存格（×100 後）不提示', () => {
    const mk = (z) => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ['Member', 'Role', 'ProjectID', 'Allocation'],
        ['M1', '', 'P1', 0.45],
        ['M2', '', 'P1', 0.6],
      ]);
      if (z) { ws['D2'].z = z; ws['D3'].z = z; }
      wb.Sheets['Allocation'] = ws; wb.SheetNames.push('Allocation');
      return new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    };
    expect(hintOf(parseFileBuffer(mk(null), 'plain.xlsx', { today: TODAY, knownProjectIds: ['P1'] }))).toBeTruthy();
    const fmt = parseFileBuffer(mk('0%'), 'fmt.xlsx', { today: TODAY, knownProjectIds: ['P1'] });
    expect(hintOf(fmt)).toBeFalsy(); // % 格式：0.45 -> 45，不是小數誤填
    expect(fmt.dataset.allocation.map((a) => a.Allocation)).toEqual([45, 60]);
  });
});

// --- 驗收 2c：Allocation 選填 PM 欄（使用者決策 2026-12-01） ---
describe('驗收 2c：Allocation PM 欄自動歸屬', () => {
  const pmAllocCsv = (member, pm, pid, pct, header = 'PM') =>
    enc(`Member,Role,${header},ProjectID,Allocation\n${member},,${pm},${pid},${pct}\n`);

  it('中英欄名都支援（PM / 負責PM / 專案經理）', () => {
    for (const header of ['PM', '負責PM', '專案經理']) {
      const r = parseCsvBytes(pmAllocCsv('小明', 'Amy', 'P1', 60, header), 'allocation.csv', { today: TODAY, knownProjectIds: ['P1'] });
      expect(r.dataset.allocation[0].PM).toBe('Amy');
      expect(r.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    }
    // 沒有 PM 欄的舊檔：PM 為空字串，行為不變
    const r2 = parseCsvBytes(enc('Member,Role,ProjectID,Allocation\n小明,,P1,60\n'), 'old.csv', { today: TODAY, knownProjectIds: ['P1'] });
    expect(r2.dataset.allocation[0].PM).toBe('');
  });

  it('跨 PM 衝突 + 兩側都有填 PM：自動歸屬，敗方明細排除、60% 不翻倍', () => {
    for (const order of [[0, 1, 2, 3], [2, 3, 0, 1], [3, 1, 2, 0]]) {
      const files = [
        { name: 'a-projects.csv', buffer: projCsv('A', '2026-11-01', 'PX') },
        { name: 'a-allocation.csv', buffer: pmAllocCsv('阿華', 'A', 'PX', 60) },
        { name: 'b-projects.csv', buffer: projCsv('B', '2026-11-05', 'PX') },
        { name: 'b-allocation.csv', buffer: pmAllocCsv('小明', 'B', 'PX', 60, '負責PM') },
      ];
      const { m } = runBatch(order.map((i) => files[i]));
      expect(m.dataset.projects.map((p) => p.PM)).toEqual(['B']);
      expect(m.dataset.allocation.map((a) => a.Member)).toEqual(['小明']); // 敗方 A 的阿華被排除
      expect(m.dataset.allocation.map((a) => a.Allocation)).toEqual([60]);
      expect(memberLoads(m.dataset, {}).find((l) => l.member === '小明').utilization).toBe(60);
      expect(m.warnings.some((w) => /PX.*保留更新較新的 B/.test(w.message))).toBe(true);
      expect(m.warnings.some((w) => /無法自動判定歸屬/.test(w.message))).toBe(false); // 有 PM 欄 → 自動歸屬
    }
  });

  it('既有 A 的資料在底、單獨匯入 B 的專案表＋有 PM 欄的 Allocation：自動歸屬', () => {
    const base = {
      projects: [{ ProjectID: 'PX', ProjectName: '叉', PM: 'A', Status: 'G', Priority: 'Med', LastUpdated: '2026-11-01' }],
      challenges: [], milestones: [],
      allocation: [{ Member: '阿華', Role: '', PM: 'A', ProjectID: 'PX', Allocation: 60, Capacity: 100 }],
    };
    const { m } = runBatch([
      { name: 'b-projects.csv', buffer: projCsv('B', '2026-11-05', 'PX') },
      { name: 'b-allocation.csv', buffer: pmAllocCsv('小明', 'B', 'PX', 60, '負責PM') },
    ], base);
    expect(m.dataset.projects.map((p) => p.PM)).toEqual(['B']); // 勝方
    expect(m.dataset.allocation.map((a) => a.Member)).toEqual(['小明']); // A 的舊明細隨敗方排除
    expect(m.warnings.some((w) => /PX.*保留更新較新的 B/.test(w.message))).toBe(true);
    expect(m.warnings.some((w) => /無法自動判定歸屬/.test(w.message))).toBe(false);
  });

  it('PM 標記不屬於衝突雙方：保留並在報告點名', () => {
    const { m } = runBatch([
      { name: 'a-projects.csv', buffer: projCsv('A', '2026-11-01', 'PX') },
      { name: 'b-projects.csv', buffer: projCsv('B', '2026-11-05', 'PX') },
      { name: 'c-allocation.csv', buffer: pmAllocCsv('路人', 'C', 'PX', 60) },
    ]);
    expect(m.dataset.allocation.map((a) => a.Member)).toEqual(['路人']); // 不靜默刪除
    const note = m.warnings.find((w) => /無法自動判定歸屬/.test(w.message));
    expect(note).toBeTruthy();
    expect(note.message).toContain('標記 PM：C');
    expect(note.message).toContain('不屬於衝突雙方');
  });

  it('沒填 PM 的明細維持原做法：保留、點名、同鍵去重', () => {
    const { m } = runBatch([
      { name: 'a-projects.csv', buffer: projCsv('A', '2026-11-01', 'PX') },
      { name: 'b-projects.csv', buffer: projCsv('B', '2026-11-05', 'PX') },
      { name: 'a-allocation.csv', buffer: enc('Member,Role,ProjectID,Allocation\n小明,,PX,60\n') },
      { name: 'b-allocation.csv', buffer: enc('Member,Role,ProjectID,Allocation\n小明,,PX,60\n') },
    ]);
    expect(m.dataset.allocation).toHaveLength(1); // 同鍵去重
    expect(m.dataset.allocation[0].Allocation).toBe(60);
    const note = m.warnings.find((w) => /無法自動判定歸屬/.test(w.message));
    expect(note).toBeTruthy();
    expect(note.message).toContain('a-allocation.csv');
    expect(note.message).toContain('b-allocation.csv');
  });

  it('範本 round-trip：產出的 allocation.csv/xlsx 帶 PM 欄且解析乾淨', () => {
    const csvBuf = new Uint8Array(readFileSync(new URL('../public/templates/allocation.csv', import.meta.url)));
    const r = parseCsvBytes(new Uint8Array(csvBuf.slice(3)), 'allocation.csv', { today: TODAY, knownProjectIds: ['P-EX01'] }); // 去 BOM
    expect(r.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(r.dataset.allocation.every((a) => a.PM === '王小明')).toBe(true);
    const xlsxBuf = new Uint8Array(readFileSync(new URL('../public/templates/DeptPulse_template.xlsx', import.meta.url)));
    const wb = parseFileBuffer(xlsxBuf, 'DeptPulse_template.xlsx', { today: TODAY, knownProjectIds: ['P-EX01', 'P-EX02'] });
    expect(wb.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(wb.dataset.allocation.every((a) => a.PM === '王小明')).toBe(true);
    expect(wb.issues.some((i) => /可能把比例誤填成小數/.test(i.message ?? ''))).toBe(false); // 30/50 不是小數誤填
  });
});

// --- 驗收 2d（Margaret R1）：既有勝方＋新匯入較舊的敗方＋未標 PM 的明細 ---
describe('驗收 2d：既有勝方的明細不被未標 PM 的列加成', () => {
  // 第一批匯入 A 的 X（較新）＋Alice 60%，形成既有資料
  const buildBase = () => {
    const { m } = runBatch([
      { name: 'a-projects.csv', buffer: projCsv('A', '2026-11-20', 'X') },
      { name: 'a-allocation.csv', buffer: allocCsv('Alice', 'X', 60) },
    ]);
    expect(m.dataset.projects.map((p) => p.PM)).toEqual(['A']);
    return m.dataset;
  };
  // 第二批：B 較舊的同 ID 專案＋未標 PM 的 Alice 60%
  const mkBatch = () => ([
    { name: 'b-projects.csv', buffer: projCsv('B', '2026-11-01', 'X') },
    { name: 'b-allocation.csv', buffer: allocCsv('Alice', 'X', 60) },
  ]);

  it('三種順序：勝方仍是 A、Alice 只有 60%（不是 120%）、報告如實列出保留與捨棄', () => {
    const orders = [
      [0, 1, 2],           // 專案表在前，ctrl 在後
      [1, 0, 2],           // 明細在前
      [2, 0, 1],           // 無關檔案穿插在前
    ];
    for (const ord of orders) {
      const base = buildBase();
      const files = [...mkBatch(), { name: 'ctrl.csv', buffer: enc('ProjectID,ProjectName,PM,Status\nCTRL,無關,C,G\n') }];
      const { m } = runBatch(ord.map((i) => files[i]), base);
      expect(m.dataset.projects.map((p) => p.PM).sort()).toEqual(['A', 'C']); // A 仍是 X 的勝方
      expect(m.dataset.allocation).toHaveLength(1);
      expect(m.dataset.allocation[0].Member).toBe('Alice');
      expect(m.dataset.allocation[0].Allocation).toBe(60);
      expect(memberLoads(m.dataset, {}).find((l) => l.member === 'Alice').utilization).toBe(60); // 不會 120%
      const dup = m.warnings.find((w) => /Alice.*重複/.test(w.message));
      expect(dup).toBeTruthy();
      expect(dup.message).toContain('已保留 1 筆（既有資料）'); // 保留的是既有勝方資料
      expect(dup.message).toContain('捨棄 b-allocation.csv 第2列'); // 捨棄具名
      expect(m.warnings.some((w) => /X.*保留更新較新的 A/.test(w.message))).toBe(true);
      // 提示文字與實際結果一致：無法歸屬的列「已與勝方資料去重」
      const note = m.warnings.find((w) => /無法自動判定歸屬/.test(w.message));
      expect(note).toBeTruthy();
      expect(note.message).toContain('b-allocation.csv');
      expect(note.message).toContain('去重');
    }
  });

  it('既有勝方 vs 標記勝方 PM 的同鍵列：保留既有資料，捨棄新列並警告', () => {
    const base = buildBase();
    const { m } = runBatch([
      { name: 'b-projects.csv', buffer: projCsv('B', '2026-11-01', 'X') },
      { name: 'b-allocation.csv', buffer: enc('Member,Role,PM,ProjectID,Allocation\nAlice,,A,X,50\n') },
    ], base);
    expect(m.dataset.allocation).toHaveLength(1);
    expect(m.dataset.allocation[0].Allocation).toBe(60); // 既有勝方資料優先
    const dup = m.warnings.find((w) => /Alice.*重複/.test(w.message));
    expect(dup.message).toContain('已保留 1 筆（既有資料）');
    expect(dup.message).toContain('捨棄 b-allocation.csv 第2列');
  });
});

// --- 驗收 8b（Margaret R3）：沒有有效專案資料時不可取代清空 ---
describe('驗收 8b：檔案讀得開但沒有效資料，不得清空既有', () => {
  const mkBase = () => ({
    projects: [
      { ProjectID: 'P1', ProjectName: '一', PM: 'Amy', Status: 'G', Priority: 'Med', LastUpdated: '2026-11-20' },
      { ProjectID: 'P2', ProjectName: '二', PM: 'Bob', Status: 'G', Priority: 'Med', LastUpdated: '2026-11-20' },
    ],
    challenges: [], milestones: [],
    allocation: [{ Member: 'Alice', Role: '', ProjectID: 'P1', Allocation: 60, Capacity: 100 }],
  });
  const baseIds = (ds) => ds.projects.map((p) => p.ProjectID).sort();
  // 缺少 Projects 工作表的 XLSX（只有 Allocation 表頭＋一筆有效明細）
  const mkXlsxNoProjects = () => {
    const wb = XLSX.utils.book_new();
    wb.Sheets['Allocation'] = XLSX.utils.aoa_to_sheet([
      ['Member', 'Role', 'ProjectID', 'Allocation'],
      ['Tony', '', 'P2', 30],
    ]);
    wb.SheetNames.push('Allocation');
    return new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  };
  const four = () => ([
    { name: 'no-projects.xlsx', buffer: mkXlsxNoProjects() },
    { name: 'invalid-projects.csv', buffer: enc('ProjectID,ProjectName,PM,Status\nP9,壞列,Amy,blue\n') },
    { name: 'header-only.csv', buffer: enc('ProjectID,ProjectName,PM,Status\n') },
    { name: 'detail-only.csv', buffer: enc('Member,Role,ProjectID,Allocation\nTony,,P2,30\n') },
  ]);

  it('解析層事實：都不是 failed，但有效專案列均為 0；各有一條以上錯誤或 0 列', () => {
    for (const f of four()) {
      const parsed = parseFilesBatch([f], { today: TODAY, existingProjectIds: ['P1', 'P2'] });
      expect(parsed[0].failed, `${f.name} 不應判定為硬失敗`).toBeFalsy();
      expect(parsed[0].dataset.projects, `${f.name} 不應有有效專案列`).toHaveLength(0);
    }
    const invalid = parseFilesBatch([four()[1]], { today: TODAY, existingProjectIds: [] })[0];
    expect(invalid.issues.some((i) => i.severity === 'error' && /燈號/.test(i.message))).toBe(true);
    const noSheet = parseFilesBatch([four()[0]], { today: TODAY, existingProjectIds: [] })[0];
    expect(noSheet.issues.some((i) => i.severity === 'error' && /缺少必要工作表：Projects/.test(i.message))).toBe(true);
  });

  it('一般合併：四種輸入都不會動既有專案（不會把任何 PM 取代成空的）', () => {
    for (const f of four()) {
      const base = mkBase();
      const { m } = runBatch([f], base);
      expect(baseIds(m.dataset), `${f.name}：既有專案原封不動`).toEqual(['P1', 'P2']);
      expect(m.dataset.allocation.some((a) => a.Member === 'Alice' && a.Allocation === 60)).toBe(true);
      expect(m.warnings.some((w) => /已取代 PM/.test(w.message))).toBe(false); // 沒有任何 PM 被取代
    }
  });

  it('只有明細的輸入照現有規則歸屬：附加到既有專案、不清空', () => {
    const base = mkBase();
    const { m } = runBatch([four()[3]], base);
    expect(m.dataset.projects).toHaveLength(2);
    const tony = m.dataset.allocation.find((a) => a.Member === 'Tony');
    expect(tony).toBeTruthy(); // 明細正常附加
    expect(tony.ProjectID).toBe('P2');
    expect(m.dataset.allocation.some((a) => a.Member === 'Alice')).toBe(true); // 既有明細保留
    expect(m.errors).toHaveLength(0);
  });

  it('混合批次：A 的有效檔＋B 的全無效檔，B 的既有資料不受影響', () => {
    const base = mkBase(); // Amy: P1, Bob: P2
    const { m } = runBatch([
      { name: 'amy-new.csv', buffer: enc('ProjectID,ProjectName,PM,Status,LastUpdated\nP1,一新,Amy,G,2026-11-25\n') },
      { name: 'bob-invalid.csv', buffer: enc('ProjectID,ProjectName,PM,Status\nP2B,壞列,Bob,blue\n') },
    ], base);
    expect(baseIds(m.dataset)).toEqual(['P1', 'P2']); // Bob 的 P2 保留，不會被空的取代
    expect(m.dataset.projects.find((p) => p.ProjectID === 'P1').LastUpdated).toBe('2026-11-25'); // Amy 正常更新
  });
});

// --- 驗收 8：單一損壞 xlsx 逐檔隔離 ---
describe('驗收 8：損壞檔只讓該檔失敗', () => {
  const good = { name: 'projects.csv', buffer: enc('ProjectID,ProjectName,PM,Status\nP1,專案一,A,G\n') };
  const truncated = () => new Uint8Array(
    readFileSync(new URL('../public/samples/DeptPulse_sample.xlsx', import.meta.url)).slice(0, 300),
  );

  it('截斷的 xlsx：不拋例外、標記 failed、原因入報告、其他檔正常', () => {
    const { m, parsed } = runBatch([good, { name: 'broken.xlsx', buffer: truncated() }]);
    expect(parsed[0].dataset.projects).toHaveLength(1); // 好檔照常解析
    expect(parsed[1].failed).toBe(true);
    expect(parsed[1].failedReason).toMatch(/無法解析/);
    expect(parsed[1].issues.some((i) => i.severity === 'error' && /broken\.xlsx|已跳過/.test(`${i.file}${i.message}`))).toBe(true);
    expect(m.dataset.projects.map((p) => p.ProjectID)).toEqual(['P1']); // 合併完成
    expect(m.errors).toHaveLength(0);
  });

  it('0-byte 與偽裝 xlsx 也不影響其他檔', () => {
    for (const bad of [
      { name: 'empty.xlsx', buffer: new Uint8Array(0) },
      { name: 'fake.xlsx', buffer: enc('hello,not,an,xlsx\n1,2,3,4\n') },
    ]) {
      const { m, parsed } = runBatch([good, bad]);
      expect(m.dataset.projects.map((p) => p.ProjectID)).toEqual(['P1']);
      expect(parsed[1].issues.some((i) => i.severity === 'error')).toBe(true);
    }
  });
});

