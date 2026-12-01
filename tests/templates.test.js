// 範本 ZIP 完整性：舊版產生器把 UTF-8 旗標寫進 method 欄位（offset 8），
// unzip -t 對每個條目回報 unknown compression method。此測試做純 JS 的
// 結構驗證（不依賴系統 unzip），並在有 unzip 的環境加跑 unzip -t。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const ZIP_PATH = new URL('../public/templates/DeptPulse_csv_template.zip', import.meta.url);
const buf = () => new Uint8Array(readFileSync(ZIP_PATH));

function crc32(u8) {
  let c;
  const table = crc32.t || (crc32.t = (() => {
    const t = [];
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })());
  let crc = 0 ^ -1;
  for (let i = 0; i < u8.length; i++) crc = (crc >>> 8) ^ table[(crc ^ u8[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

// Minimal ZIP reader for stored entries: walks EOCD -> central directory,
// checks each local header, method, sizes and CRC.
function zipEntries(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 22) throw new Error('too short for EOCD');
  const eocd = u8.length - 22;
  if (dv.getUint32(eocd, true) !== 0x06054b50) throw new Error('EOCD 簽名不存在');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error(`central[${i}] 簽名無效`);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = Buffer.from(u8.subarray(p + 46, p + 46 + nameLen)).toString('utf8');
    if (dv.getUint32(localOff, true) !== 0x04034b50) throw new Error(`${name}: local 簽名無效`);
    const localMethod = dv.getUint16(localOff + 8, true);
    if (localMethod !== method) throw new Error(`${name}: central/local method 不一致（${method} vs ${localMethod}）`);
    if (method !== 0) throw new Error(`${name}: 壓縮 method=${method}（範本必須是 stored=0）`);
    if (csize !== usize) throw new Error(`${name}: stored 條目 csize 應等於 usize`);
    const localNameLen = dv.getUint16(localOff + 26, true);
    const localExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + localNameLen + localExtraLen;
    const data = u8.subarray(dataStart, dataStart + csize);
    if (data.length !== csize) throw new Error(`${name}: 資料長度不足`);
    if (crc32(data) !== crc) throw new Error(`${name}: CRC 不符`);
    out.push({ name, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe('CSV 範本 ZIP（build-templates.mjs 產物）', () => {
  it('結構完整：EOCD/central/local 簽名、method=0、CRC 全部通過', () => {
    const entries = zipEntries(buf());
    expect(entries.map((e) => e.name).sort()).toEqual(
      ['allocation.csv', 'challenges.csv', 'milestones.csv', 'projects.csv'],
    );
  });

  it('內容與 public/templates 個別 CSV 逐 byte 一致（含 BOM）', () => {
    const entries = new Map(zipEntries(buf()).map((e) => [e.name, e.data]));
    for (const name of ['projects.csv', 'challenges.csv', 'milestones.csv', 'allocation.csv']) {
      const loose = new Uint8Array(readFileSync(new URL(`../public/templates/${name}`, import.meta.url)));
      const inZip = entries.get(name);
      expect(inZip, `ZIP 缺 ${name}`).toBeTruthy();
      expect(inZip[0]).toBe(0xef); // BOM
      expect(inZip[1]).toBe(0xbb);
      expect(inZip[2]).toBe(0xbf);
      expect(Buffer.from(inZip).equals(Buffer.from(loose)), `${name} 內容應與鬆散檔一致`).toBe(true);
    }
  });

  it('unzip -t 全數通過（有 unzip 的環境）', () => {
    let hasUnzip = true;
    try { execFileSync('which', ['unzip'], { stdio: 'pipe' }); } catch { hasUnzip = false; }
    if (!hasUnzip) return; // 無 unzip 的環境以純 JS 結構驗證為準
    const out = execFileSync('unzip', ['-t', ZIP_PATH.pathname], { stdio: 'pipe' }).toString();
    expect(out).toContain('No errors detected');
  });
});
