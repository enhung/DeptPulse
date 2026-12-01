// Generates xlsx template + csv files + zip from schema. Committed to public/templates + public/samples via demo.
import * as XLSX from 'xlsx';
import { writeFileSync as fsWrite, mkdirSync } from 'node:fs';
function writeXlsx(wb, file) {
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  fsWrite(file, buf);
}
import { SHEETS, SHEET_NAMES } from '../src/core/schema.js';
import { buildDemoData } from '../src/core/demo.js';

mkdirSync(new URL('../public/templates', import.meta.url), { recursive: true });
mkdirSync(new URL('../public/samples', import.meta.url), { recursive: true });
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const rootDir = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const pub = (p) => path.join(rootDir, 'public', p);

// Example rows (fictional)
const examples = {
  Projects: [
    { ProjectID: 'P-EX01', ProjectName: '範例專案 Aurora', PM: '王小明', Status: 'G', StatusReason: '', Progress: 60, StartDate: '2026-09-01', EndDate: '2026-12-31', Priority: 'High', LastUpdated: '2026-11-28' },
    { ProjectID: 'P-EX02', ProjectName: '範例專案 Beacon', PM: '王小明', Status: 'Y', StatusReason: '等待設計稿', Progress: 40, StartDate: '2026-10-01', EndDate: '2027-01-31', Priority: 'Med', LastUpdated: '2026-11-20' },
  ],
  Challenges: [
    { ProjectID: 'P-EX02', Challenge: '設計資源不足', Impact: 'Med', Owner: '王小明', Ask: '需設計支援 20%', DueDate: '2026-12-15', Status: 'Open' },
  ],
  Milestones: [
    { ProjectID: 'P-EX01', Milestone: 'Beta 上線', DueDate: '2026-12-01', Status: 'On track' },
    { ProjectID: 'P-EX02', Milestone: '設計定稿', DueDate: '2026-12-10', Status: 'At risk' },
  ],
  Allocation: [
    { Member: '王小明', Role: 'PM', PM: '王小明', ProjectID: 'P-EX01', Allocation: 30, Capacity: 100 },
    { Member: '李工程', Role: '後端', PM: '王小明', ProjectID: 'P-EX01', Allocation: 50, Capacity: 100 },
  ],
};

const instructions = [
  ['DeptPulse 範本說明（請勿刪除此工作表）'],
  ['每個 PM 填一份活頁簿（或一組 CSV）。欄位可用英文或中文（括號內別名）。* 為必填。'],
  ['Projects: ProjectID 唯一；Status 填 G/Y/R（綠/黃/紅）；Progress 填 0–100；日期用 yyyy-mm-dd。'],
  ['百分比欄位統一約定：填 0–100 的數字（60 = 60%）或含 % 的文字（60%）；'],
  ['在 Excel 使用「百分比」儲存格格式時可輸入 0.6 這類比例值（顯示 60%，匯入自動 ×100）。'],
  ['純數字 1 代表 1%（不是 100%）；0.5 代表 0.5%。'],
  ['若整份檔案的投入% 都 ≤ 1（例如全部填 0.45 這種小數），匯入時會警告可能把比例誤填成小數。'],
  ['Allocation 有選填欄 PM（PM／負責PM）：多位 PM 的資料放在同一檔時建議填寫，'],
  ['跨 PM 的專案衝突會以此欄自動判定明細歸屬（沒填則保留資料並在報告點名請你確認）。'],
  ['Challenges/Milestones/Allocation 的 ProjectID 必須存在於 Projects。'],
  ['完成後在儀表板按「匯入檔案」一次匯入多檔；重新匯入只取代該 PM 的資料。'],
];

// xlsx workbook
const wb = XLSX.utils.book_new();
const ws0 = XLSX.utils.aoa_to_sheet(instructions);
wb.SheetNames.push('說明'); wb.Sheets['說明'] = ws0;
for (const name of SHEET_NAMES) {
  const keys = SHEETS[name].map((c) => c.key);
  const aoa = [keys, ...examples[name].map((r) => keys.map((k) => r[k] ?? ''))];
  wb.Sheets[name] = XLSX.utils.aoa_to_sheet(aoa);
  wb.SheetNames.push(name);
}
writeXlsx(wb, pub('templates/DeptPulse_template.xlsx'));

// CSVs (BOM) + zip via SheetJS? Write individual CSVs; zip with plain store (no dep): use xlsx to write csv per sheet, then simple zip? To avoid extra dep, write 4 csv files and also a .zip is optional — write CSVs + note. Use tiny hand-rolled stored zip.
import { createRequire } from 'node:module';
const csvFiles = {};
for (const name of SHEET_NAMES) {
  const keys = SHEETS[name].map((c) => c.key);
  const ws = XLSX.utils.aoa_to_sheet([keys, ...examples[name].map((r) => keys.map((k) => r[k] ?? ''))]);
  const csv = XLSX.utils.sheet_to_csv(ws);
  const fname = { Projects: 'projects.csv', Challenges: 'challenges.csv', Milestones: 'milestones.csv', Allocation: 'allocation.csv' }[name];
  fsWrite(pub(`templates/${fname}`), '\uFEFF' + csv, 'utf8');
  csvFiles[fname] = '\uFEFF' + csv;
}
// minimal stored (method 0) zip writer.
// Local file header layout (PKZIP spec): sig@0, version@4, flags@6,
// method@8, time@10, date@12, crc@14, csize@18, usize@22, namelen@26,
// extralen@28. The previous writer put the UTF-8 flag (0x0800) at offset 8 —
// the METHOD field — so `unzip -t` reported "unknown compression method".
function crc32(str) {
  const table = crc32.t || (crc32.t = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })());
  let crc = 0 ^ -1;
  const buf = Buffer.from(str, 'utf8');
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}
function dosDateTime(d = new Date()) {
  const time = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
  const date = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  return { time, date };
}
function makeZip(files) {
  const { time, date } = dosDateTime();
  const parts = []; const central = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    const crc = crc32(content);
    const nb = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(0, 8); lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, nb, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(0, 10); ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nb.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36); ch.writeUInt32LE(0, 38); ch.writeUInt32LE(offset, 42);
    central.push(ch, nb);
    offset += lh.length + nb.length + data.length;
  }
  const csize = central.reduce((s, b) => s + b.length, 0);
  const cstart = offset;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(csize, 12); end.writeUInt32LE(cstart, 16);
  return Buffer.concat([...parts, ...central, end]);
}
fsWrite(pub('templates/DeptPulse_csv_template.zip'), makeZip(csvFiles));

// samples from demo data (today-relative at build time; UI regenerates relative dates at runtime too)
const demo = buildDemoData(new Date().toISOString().slice(0, 10));
const swb = XLSX.utils.book_new();
for (const name of SHEET_NAMES) {
  const keys = SHEETS[name].map((c) => c.key);
  const key = { Projects: 'projects', Challenges: 'challenges', Milestones: 'milestones', Allocation: 'allocation' }[name];
  const aoa = [keys, ...demo[key].map((r) => keys.map((k) => r[k] ?? ''))];
  swb.Sheets[name] = XLSX.utils.aoa_to_sheet(aoa);
  swb.SheetNames.push(name);
}
writeXlsx(swb, pub('samples/DeptPulse_sample.xlsx'));
for (const name of SHEET_NAMES) {
  const keys = SHEETS[name].map((c) => c.key);
  const key = { Projects: 'projects', Challenges: 'challenges', Milestones: 'milestones', Allocation: 'allocation' }[name];
  const ws = XLSX.utils.aoa_to_sheet([keys, ...demo[key].map((r) => keys.map((k) => r[k] ?? ''))]);
  const fname = { Projects: 'projects.csv', Challenges: 'challenges.csv', Milestones: 'milestones.csv', Allocation: 'allocation.csv' }[name];
  fsWrite(pub(`samples/${fname}`), '\uFEFF' + XLSX.utils.sheet_to_csv(ws), 'utf8');
}
console.log('templates + samples written');
