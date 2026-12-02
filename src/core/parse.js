// Parsing + validation. Pure functions (no DOM). Uses SheetJS (xlsx) for workbook reading.
import * as XLSX from 'xlsx';
import {
  SHEETS, SHEET_NAMES, mapHeaders, detectSheetType,
  normalizeRAG, normalizePriority, normalizeImpact,
  normalizeMilestoneStatus, normalizeOpenClosed,
  parsePercentCell, isPercentFormat, parseDateCell, todayISO, daysBetween,
} from './schema.js';

export function emptyDataset() {
  return { projects: [], challenges: [], milestones: [], allocation: [] };
}

// Validate one mapped row object. fmts: column key -> Excel number format (z),
// used to tell percent-format cells (0–1 ratios) from plain 0–100 numbers.
// errs: column key -> Excel error text (t:'e' cells like #DIV/0!, or the same
// pasted as a string): any error cell rejects the whole row, one issue each
// (Codex #3 — an error cell must never become a number, e.g. #DIV/0!'s code 7
// imported as 7%).
// Returns {row, issues[]} — row is normalized or null if error-skipped.
function validateRow(sheet, obj, rowNum, ctx, fmts = {}, errs = {}) {
  const issues = [];
  const err = (column, message) => issues.push({ sheet, row: rowNum, column, severity: 'error', message });
  const warn = (column, message) => issues.push({ sheet, row: rowNum, column, severity: 'warning', message });
  const t = (v) => (v == null ? '' : String(v).trim());

  if (Object.keys(errs).length > 0) {
    for (const [column, code] of Object.entries(errs)) {
      err(column, `儲存格是 Excel 錯誤值（${code}），該列已略過`);
    }
    return { row: null, issues };
  }

  if (sheet === 'Projects') {
    const ProjectID = t(obj.ProjectID);
    const ProjectName = t(obj.ProjectName);
    const PM = t(obj.PM);
    if (!ProjectID) err('ProjectID', '缺少專案編號（ProjectID）');
    if (!ProjectName) err('ProjectName', '缺少專案名稱（ProjectName）');
    if (!PM) err('PM', '缺少 PM');
    const Status = normalizeRAG(obj.Status);
    if (!Status) err('Status', `燈號無效：${obj.Status ?? ''}（請填 G/Y/R 或 綠/黃/紅）`);
    let Progress = obj.Progress == null || obj.Progress === '' ? null : parsePercentCell(obj.Progress, { percentFormat: isPercentFormat(fmts?.Progress) });
    if (obj.Progress != null && obj.Progress !== '' && Progress == null) err('Progress', `進度% 無效：${obj.Progress}`);
    if (Progress != null && (Progress < 0 || Progress > 100)) err('Progress', `進度% 超出 0–100：${obj.Progress}`);
    let StartDate = null; let EndDate = null; let LastUpdated = null;
    if (obj.StartDate != null && obj.StartDate !== '') {
      StartDate = parseDateCell(obj.StartDate);
      if (!StartDate) err('StartDate', `開始日期無效：${obj.StartDate}`);
    }
    if (obj.EndDate != null && obj.EndDate !== '') {
      EndDate = parseDateCell(obj.EndDate);
      if (!EndDate) err('EndDate', `結束日期無效：${obj.EndDate}`);
    }
    if (obj.LastUpdated != null && obj.LastUpdated !== '') {
      LastUpdated = parseDateCell(obj.LastUpdated);
      if (!LastUpdated) err('LastUpdated', `更新日期無效：${obj.LastUpdated}`);
    }
    if (StartDate && EndDate && EndDate < StartDate) err('EndDate', `結束日期 ${EndDate} 早於開始日期 ${StartDate}`);
    let Priority = normalizePriority(obj.Priority);
    if (obj.Priority != null && obj.Priority !== '' && !Priority) err('Priority', `優先級無效：${obj.Priority}（請填 High/Med/Low 或 高/中/低）`);
    if (!Priority) Priority = 'Med';
    const StatusReason = t(obj.StatusReason);
    if ((Status === 'Y' || Status === 'R') && !StatusReason) warn('StatusReason', '黃/紅燈建議填寫燈號原因');
    if (LastUpdated) {
      const staleDays = ctx?.staleDays ?? 14;
      const age = daysBetween(LastUpdated, ctx?.today ?? todayISO());
      if (age > staleDays) warn('LastUpdated', `資料已 ${age} 天未更新（超過 ${staleDays} 天）`);
    }
    const hasError = issues.some((i) => i.severity === 'error');
    if (hasError) return { row: null, issues };
    return { row: { ProjectID, ProjectName, PM, Status, StatusReason, Progress, StartDate, EndDate, Priority, LastUpdated }, issues };
  }

  if (sheet === 'Challenges') {
    const ProjectID = t(obj.ProjectID);
    const Challenge = t(obj.Challenge);
    if (!ProjectID) err('ProjectID', '缺少專案編號（ProjectID）');
    else if (ctx?.projectIds && !ctx.projectIds.has(ProjectID)) err('ProjectID', `未知的專案編號：${ProjectID}`);
    if (!Challenge) err('Challenge', '缺少挑戰說明（Challenge）');
    const Impact = normalizeImpact(obj.Impact);
    if (!Impact) err('Impact', `影響無效：${obj.Impact ?? ''}（請填 High/Med/Low 或 高/中/低）`);
    let DueDate = null;
    if (obj.DueDate != null && obj.DueDate !== '') {
      DueDate = parseDateCell(obj.DueDate);
      if (!DueDate) err('DueDate', `期限無效：${obj.DueDate}`);
    }
    let Status = normalizeOpenClosed(obj.Status);
    if (obj.Status != null && obj.Status !== '' && !Status) err('Status', `狀態無效：${obj.Status}（請填 Open/Closed）`);
    if (!Status) Status = 'Open';
    const hasError = issues.some((i) => i.severity === 'error');
    if (hasError) return { row: null, issues };
    return { row: { ProjectID, Challenge, Impact, Owner: t(obj.Owner), Ask: t(obj.Ask), DueDate, Status }, issues };
  }

  if (sheet === 'Milestones') {
    const ProjectID = t(obj.ProjectID);
    const Milestone = t(obj.Milestone);
    if (!ProjectID) err('ProjectID', '缺少專案編號（ProjectID）');
    else if (ctx?.projectIds && !ctx.projectIds.has(ProjectID)) err('ProjectID', `未知的專案編號：${ProjectID}`);
    if (!Milestone) err('Milestone', '缺少里程碑（Milestone）');
    let DueDate = null;
    if (obj.DueDate == null || obj.DueDate === '') err('DueDate', '缺少到期日（DueDate）');
    else {
      DueDate = parseDateCell(obj.DueDate);
      if (!DueDate) err('DueDate', `到期日無效：${obj.DueDate}`);
    }
    const Status = normalizeMilestoneStatus(obj.Status);
    if (!Status) err('Status', `狀態無效：${obj.Status ?? ''}（請填 Done/On track/At risk/Late 或 完成/正常/有風險/延遲）`);
    const hasError = issues.some((i) => i.severity === 'error');
    if (hasError) return { row: null, issues };
    return { row: { ProjectID, Milestone, DueDate, Status }, issues };
  }

  if (sheet === 'Allocation') {
    const Member = t(obj.Member);
    const ProjectID = t(obj.ProjectID);
    if (!Member) err('Member', '缺少成員（Member）');
    if (!ProjectID) err('ProjectID', '缺少專案編號（ProjectID）');
    else if (ctx?.projectIds && !ctx.projectIds.has(ProjectID)) err('ProjectID', `未知的專案編號：${ProjectID}`);
    let Allocation = obj.Allocation == null || obj.Allocation === '' ? null : parsePercentCell(obj.Allocation, { percentFormat: isPercentFormat(fmts?.Allocation) });
    if (Allocation == null) err('Allocation', `投入% 無效或缺少：${obj.Allocation ?? ''}`);
    else if (Allocation < 0 || Allocation > 100) err('Allocation', `投入% 超出 0–100：${obj.Allocation}`);
    let Capacity = null;
    if (obj.Capacity != null && obj.Capacity !== '') {
      Capacity = parsePercentCell(obj.Capacity, { percentFormat: isPercentFormat(fmts?.Capacity) });
      if (Capacity == null) err('Capacity', `可用% 無效：${obj.Capacity}`);
      else if (Capacity <= 0 || Capacity > 100) err('Capacity', `可用% 超出範圍 (0,100]：${obj.Capacity}`);
    }
    const hasError = issues.some((i) => i.severity === 'error');
    if (hasError) return { row: null, issues };
    return { row: { Member, Role: t(obj.Role), PM: t(obj.PM), ProjectID, Allocation, Capacity }, issues };
  }
  return { row: null, issues };
}

// Decode CSV bytes: UTF-8 with or without BOM; fall back to Big5
// (common for CSVs saved by Traditional-Chinese Excel) with an explicit note.
// Pure and unit-tested.
export function decodeCsvBytes(u8) {
  const bytes = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
  let hadBOM = false;
  let body = bytes;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    hadBOM = true;
    body = bytes.slice(3);
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(body), encoding: hadBOM ? 'utf8-bom' : 'utf8', hadBOM };
  } catch {
    return { text: new TextDecoder('big5').decode(body), encoding: 'big5', hadBOM };
  }
}

function toU8(buffer) {
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}

// Cell descriptor: { v, z, t, w } — value, Excel number format, cell type
// and cached display text. Percent-format cells (z contains an unescaped,
// unquoted '%') hold 0–1 ratios and must be scaled ×100; everything else is
// a literal 0–100 percent (see parsePercentCell in schema.js). Cells with
// t === 'e' are Excel error values (#DIV/0! etc.) — never valid data (see
// cellErrText below).
function isCellDesc(c) {
  return c != null && typeof c === 'object' && 'v' in c && 'z' in c;
}
function cellVal(c) {
  return isCellDesc(c) ? c.v : c;
}
function cellFmt(c) {
  return isCellDesc(c) ? c.z : undefined;
}

// ECMA-376 error cell codes (SheetJS keeps them as numeric v with t:'e').
const XLSX_ERROR_TEXT = {
  0x00: '#NULL!', 0x07: '#DIV/0!', 0x0F: '#VALUE!', 0x17: '#REF!',
  0x1D: '#NAME?', 0x24: '#NUM!', 0x2A: '#N/A', 0x2B: '#GETTING_DATA',
};
// Error text pasted as a literal string (CSV, or a text cell in xlsx).
const ERR_TEXT_RE = /^#(DIV\/0!|N\/A|VALUE!|REF!|NAME\?|NUM!|NULL!|GETTING_DATA)$/i;

// Returns the error text ('#DIV/0!' …) when the cell/value must be rejected
// as an Excel error, or null when the value is usable.
function cellErrText(cell, val) {
  if (isCellDesc(cell) && cell.t === 'e') {
    if (typeof cell.w === 'string' && cell.w.trim() !== '') return cell.w.trim();
    return XLSX_ERROR_TEXT[val] ?? `#ERR(${val})`;
  }
  if (typeof val === 'string' && ERR_TEXT_RE.test(val.trim())) return val.trim();
  return null;
}

function sheetToRows(ws) {
  if (!ws || !ws['!ref']) return [];
  const range = XLSX.utils.decode_range(ws['!ref']);
  const rows = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const row = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      row.push(cell ? { v: cell.v, z: cell.z, t: cell.t, w: cell.w } : null);
    }
    rows.push(row);
  }
  return rows;
}

function isEmptyRow(r) {
  return !r || r.every((c) => {
    const v = cellVal(c);
    return v == null || String(v).trim() === '';
  });
}

export function parseSheetAOA(sheetName, aoa, fileName, ctx) {
  const issues = [];
  const rows = [];
  if (!aoa || aoa.length === 0) {
    issues.push({ file: fileName, sheet: sheetName, row: 1, column: '', severity: 'error', message: `缺少工作表或工作表為空：${sheetName}` });
    return { rows, issues };
  }
  const header = (aoa[0] || []).map(cellVal);
  const { mapping, missing, unknownCols } = mapHeaders(sheetName, header);
  if (missing.length > 0) {
    issues.push({ file: fileName, sheet: sheetName, row: 1, column: missing.join(','), severity: 'error', message: `缺少必要欄位：${missing.join('、')}` });
    return { rows, issues };
  }
  if (unknownCols.length > 0) {
    issues.push({ file: fileName, sheet: sheetName, row: 1, column: unknownCols.map((c) => c.name).join(','), severity: 'info', message: `忽略未知欄位：${unknownCols.map((c) => c.name).join('、')}` });
  }
  const seenProjectIds = new Set();
  const projectIds = ctx?.projectIds;
  for (let r = 1; r < aoa.length; r++) {
    const raw = aoa[r];
    if (isEmptyRow(raw)) continue;
    const rowNum = r + 1;
    const obj = {};
    const fmts = {};
    const errs = {};
    for (const [ci, key] of Object.entries(mapping)) {
      const cell = raw[Number(ci)];
      const v = cellVal(cell);
      obj[key] = v;
      fmts[key] = cellFmt(cell);
      const et = cellErrText(cell, v);
      if (et) errs[key] = et;
    }
    const effCtx = sheetName === 'Projects' ? ctx : { ...ctx, projectIds: ctx?.mergedProjectIds ?? projectIds };
    const { row, issues: ri } = validateRow(sheetName, obj, rowNum, effCtx, fmts, errs);
    for (const i of ri) issues.push({ file: fileName, ...i });
    if (!row) continue;
    // Source tag on every row (projects included): file = display name (with
    // 第N個檔案 when names collide in a batch), row = Excel row number,
    // src = unique per-file id so conflict resolution can tell same-named
    // files apart. Stripped before persist; never shown for project rows.
    row._src = { file: ctx.fileLabel ?? fileName, row: rowNum, src: ctx.sourceId ?? fileName };
    if (sheetName === 'Projects') {
      if (seenProjectIds.has(row.ProjectID)) {
        issues.push({ file: fileName, sheet: sheetName, row: rowNum, column: 'ProjectID', severity: 'error', message: `同一檔案內重複的專案編號：${row.ProjectID}` });
        continue;
      }
      seenProjectIds.add(row.ProjectID);
    }
    rows.push(row);
  }
  return { rows, issues };
}

// 使用者決策（2026-12-01）：同一檔案內所有非空投入%（至少 1 筆）都 ≤ 1 時，
// 匯入報告出現 warning 提醒「可能把比例誤填成小數」（例如想填 45% 卻填 0.45）。
// 資料仍照字面匯入，不自動換算；採用解析後的值，所以 Excel % 格式儲存格
// （0.45 顯示 45%）不會誤報。
export function allocationDecimalHint(rows, disp) {
  const vals = (rows || []).map((r) => r.Allocation).filter((v) => v != null);
  if (vals.length === 0) return null;
  if (!vals.every((v) => v <= 1)) return null;
  return {
    file: disp, sheet: 'Allocation', row: 0, column: 'Allocation', severity: 'warning',
    message: `此檔所有投入%（${vals.length} 筆）都 ≤ 1：可能把比例誤填成小數（例如想填 45% 卻填 0.45）。資料已照字面匯入、未自動換算；若應為百分比，請改填 0–100 的數值（45 = 45%）後重新匯入`,
  };
}

// Parse a SheetJS workbook object. projectIds context: validate Projects first, then others against merged ids.
export function parseWorkbook(wb, fileName = 'workbook.xlsx', opts = {}) {
  const ctx = { today: opts.today ?? todayISO(), staleDays: opts.staleDays ?? 14, sourceId: opts.sourceId, fileLabel: opts.fileLabel };
  const disp = opts.fileLabel ?? fileName; // display name for issues (disambiguated on collision)
  const issues = [];
  const dataset = emptyDataset();
  const available = new Set(wb.SheetNames || []);
  // Accept sheet names case-insensitively among canonical names
  const findSheet = (name) => (wb.SheetNames || []).find((s) => s.trim().toLowerCase() === name.toLowerCase());
  let projectRows = [];
  const ps = findSheet('Projects');
  if (!ps) {
    issues.push({ file: disp, sheet: 'Projects', row: 1, column: '', severity: 'error', message: '缺少必要工作表：Projects' });
  } else {
    const aoa = sheetToRows(wb.Sheets[ps]);
    const out = parseSheetAOA('Projects', aoa, disp, ctx);
    projectRows = out.rows;
    issues.push(...out.issues);
  }
  dataset.projects = projectRows;
  // Details may reference projects from other files in the same import batch
  // (e.g. an Allocation CSV uploaded together with a Projects CSV), so the
  // validation set is the union of this file's IDs and caller-supplied IDs.
  const known = opts.knownProjectIds ? new Set(opts.knownProjectIds) : new Set();
  const mergedProjectIds = new Set([...projectRows.map((p) => p.ProjectID), ...known]);
  const ctx2 = { ...ctx, mergedProjectIds };
  for (const name of ['Challenges', 'Milestones', 'Allocation']) {
    const sn = findSheet(name);
    if (!sn) continue; // optional sheets may be absent (template has all, but import tolerates)
    const aoa = sheetToRows(wb.Sheets[sn]);
    const out = parseSheetAOA(name, aoa, disp, ctx2);
    issues.push(...out.issues);
    if (name === 'Challenges') dataset.challenges = out.rows;
    if (name === 'Milestones') dataset.milestones = out.rows;
    if (name === 'Allocation') {
      dataset.allocation = out.rows;
      const hint = allocationDecimalHint(out.rows, disp);
      if (hint) issues.push(hint);
    }
  }
  void available;
  return { dataset, issues };
}

// Parse a CSV given as raw bytes. Decoding is explicit (not left to SheetJS
// codepage sniffing) so UTF-8 without BOM is never garbled; Big5 falls back
// with an info-level note. Association validation matches xlsx: detail rows
// are checked against opts.knownProjectIds (union with same-batch Projects).
export function parseCsvBytes(u8, fileName, opts = {}) {
  const disp = opts.fileLabel ?? fileName; // display name for issues (disambiguated on collision)
  const { text, encoding } = decodeCsvBytes(u8);
  let wb;
  try {
    // raw: true keeps every CSV cell as its original string ("1" stays "1",
    // "60%" stays "60%") so the percent unit rule matches the visible text
    // instead of SheetJS's numeric coercion.
    wb = XLSX.read(text, { type: 'string', raw: true, cellDates: true });
  } catch (e) {
    return { dataset: emptyDataset(), issues: [{ file: disp, sheet: '', row: 0, column: '', severity: 'error', message: `CSV 解析失敗（已跳過，不影響其他檔案）：${e?.message || e}` }], detected: null, failed: true, failedReason: `CSV 解析失敗：${e?.message || e}` };
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  const aoa = sheetToRows(ws);
  if (!aoa || aoa.length === 0) {
    return { dataset: emptyDataset(), issues: [{ file: disp, sheet: '', row: 0, column: '', severity: 'error', message: 'CSV 為空（已跳過）' }], detected: null, failed: true, failedReason: 'CSV 為空' };
  }
  const detected = detectSheetType(aoa[0].map(cellVal));
  if (!detected) {
    return { dataset: emptyDataset(), issues: [{ file: disp, sheet: '', row: 1, column: '', severity: 'error', message: '無法從標題列判斷表格類型（需要 Projects/Challenges/Milestones/Allocation 的必要欄位）' }], detected: null, failed: true, failedReason: '無法從標題列判斷表格類型' };
  }
  const issues = [];
  if (encoding === 'big5') {
    issues.push({ file: disp, sheet: detected, row: 1, column: '', severity: 'info', message: '此 CSV 非 UTF-8，已改用 Big5 解碼；建議另存為 UTF-8（含 BOM）後重新匯入' });
  }
  const ctx = { today: opts.today ?? todayISO(), staleDays: opts.staleDays ?? 14, sourceId: opts.sourceId, fileLabel: opts.fileLabel };
  const known = opts.knownProjectIds ? new Set(opts.knownProjectIds) : null;
  // Same rule as xlsx: details must reference a known ProjectID. When the
  // caller supplies no ID set (standalone parse), the check is skipped and
  // parseFilesBatch / merge re-checks with the batch union.
  const out = parseSheetAOA(detected, aoa, disp, known ? { ...ctx, mergedProjectIds: known, projectIds: known } : { ...ctx, mergedProjectIds: null, projectIds: null });
  issues.push(...out.issues);
  const dataset = emptyDataset();
  if (detected === 'Projects') dataset.projects = out.rows;
  if (detected === 'Challenges') dataset.challenges = out.rows;
  if (detected === 'Milestones') dataset.milestones = out.rows;
  if (detected === 'Allocation') {
    dataset.allocation = out.rows;
    const hint = allocationDecimalHint(out.rows, disp);
    if (hint) issues.push(hint);
  }
  return { dataset, issues, detected };
}

export function parseFileBuffer(buffer, fileName, opts = {}) {
  const lower = fileName.toLowerCase();
  const u8 = toU8(buffer);
  if (lower.endsWith('.csv')) {
    return parseCsvBytes(u8, fileName, opts);
  }
  // 逐檔隔離：單一損壞的活頁簿只讓該檔失敗（附檔名與原因），不可中斷整批。
  try {
    const wb = XLSX.read(u8, { type: 'array', cellDates: true, cellNF: true });
    return parseWorkbook(wb, fileName, opts);
  } catch (e) {
    const disp = opts.fileLabel ?? fileName;
    return {
      dataset: emptyDataset(),
      issues: [{ file: disp, sheet: '', row: 0, column: '', severity: 'error', message: `檔案無法解析（可能損壞或格式不相符），已跳過、不影響其他檔案：${e?.message || e}` }],
      failed: true,
      failedReason: `檔案無法解析：${e?.message || e}`,
    };
  }
}

// Parse a batch of files (one import action, possibly multi-file). Two passes
// so that a detail CSV uploaded together with its Projects CSV validates
// against the batch union — same association rule as a self-contained xlsx.
// Each file gets a unique sourceId (batch index) that mergeBatch uses to tell
// same-named files apart; the display label gains 第N個檔案 on collision.
export function parseFilesBatch(entries, opts = {}) {
  const counts = {};
  for (const e of entries) counts[e.name] = (counts[e.name] || 0) + 1;
  const seen = {};
  const tagged = entries.map((e, i) => {
    seen[e.name] = (seen[e.name] || 0) + 1;
    return {
      ...e,
      sourceId: `batch#${i}`,
      fileLabel: counts[e.name] > 1 ? `${e.name}（第${seen[e.name]}個檔案）` : e.name,
    };
  });
  const existing = new Set(opts.existingProjectIds ?? []);
  const parseOne = (t, known) => parseFileBuffer(t.buffer, t.name, { ...opts, knownProjectIds: known, sourceId: t.sourceId, fileLabel: t.fileLabel });
  const withMeta = (results) => results.map((r, i) => ({ ...r, name: tagged[i].name, label: tagged[i].fileLabel }));
  const first = tagged.map((t) => parseOne(t, existing));
  const batchIds = new Set(existing);
  for (const r of first) for (const p of r.dataset.projects) batchIds.add(p.ProjectID);
  const grown = [...batchIds].some((id) => !existing.has(id));
  if (!grown) return withMeta(first);
  return withMeta(tagged.map((t) => parseOne(t, batchIds)));
}

export function revalidateMerged(dataset, fileName = '合併檢查', opts = {}) {
  // Re-check cross references after merge (unknown ProjectID) — used by merge + tests.
  const issues = [];
  const ids = new Set(dataset.projects.map((p) => p.ProjectID));
  const check = (rows, sheet) => {
    rows.forEach((r) => {
      if (!ids.has(r.ProjectID)) {
        issues.push({ file: fileName, sheet, row: 0, column: 'ProjectID', severity: 'error', message: `未知的專案編號：${r.ProjectID}` });
      }
    });
  };
  check(dataset.challenges, 'Challenges');
  check(dataset.milestones, 'Milestones');
  check(dataset.allocation, 'Allocation');
  void opts;
  return issues;
}
