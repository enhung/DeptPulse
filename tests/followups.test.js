// Codex 複審 6 項追修的可重跑證明測試（第 4、5、2、3 項）。
// 第 1 項（全部取代＋全失敗）在 PR #2 已修，證明測試見
// e2e replaceAll-failure.spec.js / no-valid-data.spec.js / import-summary.spec.js；
// 第 6 項（多檔成功顯示逐檔筆數）的 e2e 在 batch-order.spec.js。
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseFilesBatch, parseFileBuffer, parseCsvBytes } from '../src/core/parse.js';
import { mergeBatch, emptyDataset } from '../src/core/merge.js';
import { isPercentFormat } from '../src/core/schema.js';

const TODAY = '2026-11-30';
const enc = (s) => new Uint8Array(Buffer.from(s, 'utf8'));

// --- 追修 4：去重結果與檔案選取順序無關 ---
describe('追修 4：去重結果與檔案選取順序無關', () => {
  // 同名兩份 allocation.csv（Alice 20% 與 60%），專案 PX 有跨 PM 衝突。
  const proj = (pm, lu) => enc(`ProjectID,ProjectName,PM,Status,LastUpdated\nPX,叉,${pm},G,${lu}\n`);
  const alloc = (pct) => enc(`Member,Role,ProjectID,Allocation\nAlice,,PX,${pct}\n`);
  const run = (aFirst) => {
    const entries = aFirst
      ? [
        { name: 'DeptPulse_template.csv', buffer: proj('B', '2026-11-25') },
        { name: 'allocation.csv', buffer: alloc(20) },
        { name: 'allocation.csv', buffer: alloc(60) },
        { name: 'DeptPulse_template.csv', buffer: proj('A', '2026-11-01') },
      ]
      : [
        { name: 'DeptPulse_template.csv', buffer: proj('B', '2026-11-25') },
        { name: 'allocation.csv', buffer: alloc(60) },
        { name: 'allocation.csv', buffer: alloc(20) },
        { name: 'DeptPulse_template.csv', buffer: proj('A', '2026-11-01') },
      ];
    const parsed = parseFilesBatch(entries, { today: TODAY, existingProjectIds: [] });
    return mergeBatch(emptyDataset(), parsed.map((r, i) => ({ name: entries[i].name, dataset: r.dataset })));
  };

  it('20%/60% 兩檔、兩種選取順序：結果一致（不再隨順序翻轉）', () => {
    const r1 = run(true);
    const r2 = run(false);
    expect(r1.dataset.allocation).toHaveLength(1);
    expect(r2.dataset.allocation).toHaveLength(1);
    // 內容排序固定保留較前的一筆（20），兩種順序相同
    expect(r1.dataset.allocation[0].Allocation).toBe(r2.dataset.allocation[0].Allocation);
    expect(r1.dataset.allocation[0].Member).toBe('Alice');
    // 報告寫明可追溯規則，不靜默依順序決定
    for (const m of [r1, r2]) {
      expect(m.warnings.some((w) => /Alice.*重複/.test(w.message) && /與檔案選取順序無關/.test(w.message))).toBe(true);
    }
  });
});

// --- 追修 5：自訂格式不得誤判為百分比縮放 ---
describe('追修 5：isPercentFormat 只認未轉義、不在引號內的 %', () => {
  it('格式判定', () => {
    expect(isPercentFormat('0%')).toBe(true);
    expect(isPercentFormat('0.0%')).toBe(true);
    expect(isPercentFormat('0\\%')).toBe(false); // \ 後的 % 是字面值
    expect(isPercentFormat('0"%"')).toBe(false); // 引號內的 % 是字面值
    expect(isPercentFormat('General')).toBe(false);
    expect(isPercentFormat('"成長率"%')).toBe(true); // 引號外仍是百分比格式
    expect(isPercentFormat(null)).toBe(false);
  });

  it('端到端：60 搭配 0\\% / 0"%" 仍是 60；真正的 0% 才縮放', () => {
    const wb = XLSX.utils.book_new();
    wb.Sheets['Projects'] = XLSX.utils.aoa_to_sheet([
      ['ProjectID', 'ProjectName', 'PM', 'Status'],
      ['P1', '專案一', 'A', 'G'],
    ]);
    wb.SheetNames.push('Projects');
    const ws = XLSX.utils.aoa_to_sheet([
      ['Member', 'Role', 'ProjectID', 'Allocation'],
      ['Amy', '', 'P1', 60],
      ['Bob', '', 'P1', 60],
      ['Cara', '', 'P1', 0.45],
    ]);
    ws['D2'].z = '0\\%';
    ws['D3'].z = '0"%"';
    ws['D4'].z = '0%';
    wb.Sheets['Allocation'] = ws; wb.SheetNames.push('Allocation');
    const r = parseFileBuffer(new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })), 'fmt.xlsx', { today: TODAY, knownProjectIds: ['P1'] });
    expect(r.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(r.dataset.allocation.find((a) => a.Member === 'Amy').Allocation).toBe(60);
    expect(r.dataset.allocation.find((a) => a.Member === 'Bob').Allocation).toBe(60);
    expect(r.dataset.allocation.find((a) => a.Member === 'Cara').Allocation).toBe(45);
  });
});

// --- 追修 2：先排除敗方版本，再依勝方 PM 標籤判定 ---
describe('追修 2：A 舊版/新版 + B，專案與明細來自同一個勝方版本', () => {
  const mkX = (pm, lu, member, pct) => {
    const wb = XLSX.utils.book_new();
    wb.Sheets['Projects'] = XLSX.utils.aoa_to_sheet([
      ['ProjectID', 'ProjectName', 'PM', 'Status', 'LastUpdated'],
      ['PX', '叉', pm, 'G', lu],
    ]);
    wb.SheetNames.push('Projects');
    wb.Sheets['Allocation'] = XLSX.utils.aoa_to_sheet([
      ['Member', 'Role', 'PM', 'ProjectID', 'Allocation'],
      [member, '', pm, 'PX', pct],
    ]);
    wb.SheetNames.push('Allocation');
    return new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  };
  const files = () => ([
    { name: 'DeptPulse_template.xlsx', buffer: mkX('A', '2026-11-01', 'Alice', 90) }, // A 舊版
    { name: 'DeptPulse_template.xlsx', buffer: mkX('A', '2026-11-10', 'Alice', 60) }, // A 新版
    { name: 'DeptPulse_template.xlsx', buffer: mkX('B', '2026-10-01', 'Bob', 30) },   // B
  ]);

  it('三檔所有排列：專案 A 新版（11/10）、Alice 60%（不是 90%、不是 150%）', () => {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) {
      if (new Set([i, j, k]).size !== 3) continue;
      const fs = files();
      const entries = [fs[i], fs[j], fs[k]];
      const parsed = parseFilesBatch(entries, { today: TODAY, existingProjectIds: [] });
      const m = mergeBatch(emptyDataset(), parsed.map((r, x) => ({ name: entries[x].name, dataset: r.dataset })));
      expect(m.dataset.projects).toHaveLength(1);
      expect(m.dataset.projects[0].PM).toBe('A'); // 勝方 PM
      expect(m.dataset.projects[0].LastUpdated).toBe('2026-11-10'); // 勝方版本＝新版
      const alice = m.dataset.allocation.filter((a) => a.Member === 'Alice');
      expect(alice).toHaveLength(1); // 不會 90+60=150
      expect(alice[0].Allocation).toBe(60); // 來自勝方版本，不是舊版 90
      expect(m.dataset.allocation.some((a) => a.Member === 'Bob')).toBe(false); // 敗方 B 明細排除
    }
  });
});

// --- 追修 3：Excel 錯誤儲存格不得成為數字 ---
describe('追修 3：t=\'e\' 錯誤格與錯誤碼字串一律拒列', () => {
  const mkErrWb = (cell) => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Member', 'Role', 'ProjectID', 'Allocation'],
      ['Amy', '', 'P1', 7],
    ]);
    ws['D2'] = cell;
    wb.Sheets['Allocation'] = ws; wb.SheetNames.push('Allocation');
    return new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  };

  it('#DIV/0!（t:e, v:7, w:#DIV/0!）：列被拒、不產生 7%', () => {
    const r = parseFileBuffer(mkErrWb({ t: 'e', v: 7 }), 'err.xlsx', { today: TODAY, knownProjectIds: ['P1'] });
    expect(r.dataset.allocation).toHaveLength(0); // 不會變成 7%
    const issue = r.issues.find((i) => i.severity === 'error' && i.row === 2);
    expect(issue).toBeTruthy();
    expect(issue.message).toContain('Excel 錯誤值');
    expect(issue.message).toContain('#DIV/0!');
    expect(issue.column).toBe('Allocation');
  });

  it('無 w 的錯誤格仍列出錯誤碼（#N/A、#REF!）', () => {
    const na = parseFileBuffer(mkErrWb({ t: 'e', v: 0x2a }), 'na.xlsx', { today: TODAY, knownProjectIds: ['P1'] });
    expect(na.issues.some((i) => /#N\/A/.test(i.message))).toBe(true);
    expect(na.dataset.allocation).toHaveLength(0);
    const ref = parseFileBuffer(mkErrWb({ t: 'e', v: 0x17 }), 'ref.xlsx', { today: TODAY, knownProjectIds: ['P1'] });
    expect(ref.issues.some((i) => /#REF!/.test(i.message))).toBe(true);
  });

  it('CSV 出現 #DIV/0! 字串：比照拒絕並列出錯誤碼', () => {
    const r = parseCsvBytes(enc('Member,Role,ProjectID,Allocation\nAmy,,P1,#DIV/0!\n'), 'e.csv', { today: TODAY, knownProjectIds: ['P1'] });
    expect(r.dataset.allocation).toHaveLength(0);
    expect(r.issues.some((i) => i.severity === 'error' && i.row === 2 && /Excel 錯誤值（#DIV\/0!）/.test(i.message))).toBe(true);
  });

  it('錯誤碼出現在其他欄位（成員 #N/A、xlsx 文字格 #REF!）也拒列', () => {
    const csv = parseCsvBytes(enc('Member,Role,ProjectID,Allocation\n#N/A,,P1,60\n'), 'm.csv', { today: TODAY, knownProjectIds: ['P1'] });
    expect(csv.dataset.allocation).toHaveLength(0);
    expect(csv.issues.some((i) => i.column === 'Member' && /#N\/A/.test(i.message))).toBe(true);
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Member', 'Role', 'ProjectID', 'Allocation'],
      ['#REF!', '', 'P1', 60],
    ]);
    wb.Sheets['Allocation'] = ws; wb.SheetNames.push('Allocation');
    const tx = parseFileBuffer(new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })), 't.xlsx', { today: TODAY, knownProjectIds: ['P1'] });
    expect(tx.dataset.allocation).toHaveLength(0);
    expect(tx.issues.some((i) => /#REF!/.test(i.message))).toBe(true);
  });

  it('同一列多個錯誤格：每格各列一條錯誤', () => {
    const r = parseCsvBytes(enc('Member,Role,ProjectID,Allocation\n#N/A,,P1,#DIV/0!\n'), 'multi.csv', { today: TODAY, knownProjectIds: ['P1'] });
    expect(r.dataset.allocation).toHaveLength(0);
    const cols = r.issues.filter((i) => i.severity === 'error' && i.row === 2).map((i) => i.column).sort();
    expect(cols).toEqual(['Allocation', 'Member']);
  });
});
