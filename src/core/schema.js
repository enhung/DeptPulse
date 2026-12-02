// Single source of truth for template columns + parser. Pure, no DOM.
// Canonical English header + zh-TW aliases. Matching: trim, case- and whitespace-insensitive.

export const SHEETS = {
  Projects: [
    { key: 'ProjectID', aliases: ['專案編號', '专案编号'], required: true, type: 'text' },
    { key: 'ProjectName', aliases: ['專案名稱'], required: true, type: 'text' },
    { key: 'PM', aliases: ['PM', '負責PM', '专案经理'], required: true, type: 'text' },
    { key: 'Status', aliases: ['燈號', '灯号', '狀態'], required: true, type: 'rag' },
    { key: 'StatusReason', aliases: ['燈號原因', '原因'], required: false, type: 'text' },
    { key: 'Progress', aliases: ['進度%', '进度%', '進度'], required: false, type: 'percent' },
    { key: 'StartDate', aliases: ['開始日期'], required: false, type: 'date' },
    { key: 'EndDate', aliases: ['結束日期'], required: false, type: 'date' },
    { key: 'Priority', aliases: ['優先級', '优先级', '優先度'], required: false, type: 'priority' },
    { key: 'LastUpdated', aliases: ['更新日期'], required: false, type: 'date' },
  ],
  Challenges: [
    { key: 'ProjectID', aliases: ['專案編號'], required: true, type: 'text' },
    { key: 'Challenge', aliases: ['挑戰'], required: true, type: 'text' },
    { key: 'Impact', aliases: ['影響'], required: true, type: 'impact' },
    { key: 'Owner', aliases: ['負責人'], required: false, type: 'text' },
    { key: 'Ask', aliases: ['需要協助', 'NeedHelpFrom', '需求'], required: false, type: 'text' },
    { key: 'DueDate', aliases: ['期限'], required: false, type: 'date' },
    { key: 'Status', aliases: ['狀態'], required: false, type: 'openClosed' },
  ],
  Milestones: [
    { key: 'ProjectID', aliases: ['專案編號'], required: true, type: 'text' },
    { key: 'Milestone', aliases: ['里程碑'], required: true, type: 'text' },
    { key: 'DueDate', aliases: ['到期日', '期限'], required: true, type: 'date' },
    { key: 'Status', aliases: ['狀態'], required: true, type: 'milestoneStatus' },
  ],
  Allocation: [
    { key: 'Member', aliases: ['成員', '成员', '姓名'], required: true, type: 'text' },
    { key: 'Role', aliases: ['角色'], required: false, type: 'text' },
    // 選填：跨 PM 的專案衝突時，以此欄判定明細歸屬（使用者決策 2026-12-01）。
    // 沒填時沿用原做法：保留資料、報告點名、相同鍵去重。
    { key: 'PM', aliases: ['負責PM', '负责PM', '專案經理', '专案经理'], required: false, type: 'text' },
    { key: 'ProjectID', aliases: ['專案編號'], required: true, type: 'text' },
    { key: 'Allocation', aliases: ['投入%', '投入', '分配%'], required: true, type: 'percent' },
    { key: 'Capacity', aliases: ['可用%', '可用'], required: false, type: 'percent' },
  ],
};

export const SHEET_NAMES = Object.keys(SHEETS);

function normHeader(h) {
  return String(h ?? '').trim().toLowerCase().replace(/\s+/g, '');
}

export function mapHeaders(sheetName, headerRow) {
  const defs = SHEETS[sheetName];
  const mapping = {}; // colIndex -> key
  const seenKey = new Map();
  const unknownCols = [];
  headerRow.forEach((h, i) => {
    const n = normHeader(h);
    if (!n) return;
    const def = defs.find((d) => normHeader(d.key) === n || d.aliases.some((a) => normHeader(a) === n));
    if (def) {
      if (seenKey.has(def.key)) {
        // duplicate header: keep first
        return;
      }
      seenKey.set(def.key, i);
      mapping[i] = def.key;
    } else {
      unknownCols.push({ index: i, name: String(h) });
    }
  });
  const missing = defs.filter((d) => d.required && ![...seenKey.keys()].includes(d.key)).map((d) => d.key);
  return { mapping, missing, unknownCols };
}

// Detect sheet type from a header row (for CSV). Returns sheet name or null.
export function detectSheetType(headerRow) {
  let best = null;
  let bestScore = 0;
  for (const name of SHEET_NAMES) {
    const defs = SHEETS[name];
    const required = defs.filter((d) => d.required).map((d) => d.key);
    const { mapping } = mapHeaders(name, headerRow);
    const found = new Set(Object.values(mapping));
    const score = required.filter((k) => found.has(k)).length;
    if (score > bestScore && score === required.length) {
      best = name;
      bestScore = score;
    }
  }
  return best;
}

// ---- value normalizers (pure, tested) ----
export function normalizeRAG(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (['g', 'green', '綠', '绿', '✓綠'].includes(s)) return 'G';
  if (['y', 'yellow', '黃', '黄', '▲黃'].includes(s)) return 'Y';
  if (['r', 'red', '紅', '红', '●紅'].includes(s)) return 'R';
  return null;
}

export function normalizePriority(v) {
  if (v == null || v === '') return 'Med';
  const s = String(v).trim().toLowerCase();
  if (['high', 'h', '高'].includes(s)) return 'High';
  if (['low', 'l', '低'].includes(s)) return 'Low';
  if (['med', 'medium', 'm', '中'].includes(s)) return 'Med';
  return null;
}

export function normalizeImpact(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (['high', 'h', '高'].includes(s)) return 'High';
  if (['med', 'medium', 'm', '中'].includes(s)) return 'Med';
  if (['low', 'l', '低'].includes(s)) return 'Low';
  return null;
}

export function normalizeMilestoneStatus(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (['done', '完成', '已完成'].includes(s)) return 'Done';
  if (['on track', 'ontrack', 'on-track', '正常', '进行中', '進行中'].includes(s)) return 'On track';
  if (['at risk', 'atrisk', 'at-risk', '有風險', '有风险'].includes(s)) return 'At risk';
  if (['late', '延遲', '延迟', '逾期'].includes(s)) return 'Late';
  return null;
}

export function normalizeOpenClosed(v) {
  if (v == null || v === '') return 'Open';
  const s = String(v).trim().toLowerCase();
  if (['open', '開啟', '开启', '開', '進行中', '待處理'].includes(s)) return 'Open';
  if (['closed', '已關閉', '已关闭', '關閉', '完成', '已完成'].includes(s)) return 'Closed';
  return null;
}

// 百分比單位統一約定（同步寫在 README 與範本說明）：
// - 數字 + Excel「百分比」儲存格格式（z 含 %）：儲存格內部是 0–1 比例，×100
//   （0.45 -> 45、1 -> 100，與 Excel 顯示一致）。
// - 其他數字（CSV 一律是字串；xlsx 無 % 格式的儲存格）：照字面 0–100 百分點
//   （60 -> 60、"1" -> 1、"0.5" -> 0.5；數字 1 不再被當成 100%）。
// - 字串：去掉 % 號後照字面（"60%" -> 60、"100%" -> 100、"1" -> 1）。
// 0–100 的範圍檢查由 validateRow 負責（負數、>100 列為錯誤）。
export function parsePercentCell(v, opts = {}) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    const pct = opts.percentFormat ? v * 100 : v;
    return Math.round(pct * 100) / 100;
  }
  const s = String(v).trim();
  const body = s.replace(/%/g, '').trim();
  if (body === '') return null;
  const n = Number(body);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

// Excel percent number formats contain a real, unescaped '%' (e.g. '0%',
// '0.00%'). A '%' inside a quoted literal ('0"%"') or after a backslash
// escape ('0\%') is just displayed text — those formats are NOT percent
// scaling, and treating them as such turned a plain 60 into 6000.
export function isPercentFormat(z) {
  if (typeof z !== 'string') return false;
  let inQuote = false;
  for (let i = 0; i < z.length; i++) {
    const c = z[i];
    if (inQuote) {
      if (c === '"') inQuote = false;
      continue;
    }
    if (c === '\\') { i++; continue; } // \X：下一個字元是字面值，跳過
    if (c === '"') { inQuote = true; continue; } // "..."：字面文字段
    if (c === '%') return true;
  }
  return false;
}

// 設定欄位解析：區分「未填」（空字串 -> fallback）與「填 0」（0 是合法值，
// 不可像 `Number(v) || fallback` 一樣被改成預設）。無效或負數 -> fallback。
export function parseNumberSetting(raw, fallback, opts = {}) {
  const min = opts.min ?? 0;
  const s = raw == null ? '' : String(raw).trim();
  if (s === '') return fallback;
  const n = Number(s);
  if (!Number.isFinite(n) || n < min) return fallback;
  return n;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

export function toISODate(y, m, d) {
  return `${y}-${pad(m)}-${pad(d)}`;
}

// Parse dates to yyyy-mm-dd or null. Accepts Date, Excel serial, ISO, yyyy/mm/dd, yyyy/m/d.
export function parseDateCell(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return toISODate(v.getFullYear(), v.getMonth() + 1, v.getDate());
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    // Excel serial (1900 system). Round to day.
    if (v < 1 || v > 80000) return null;
    const base = Date.UTC(1899, 11, 30);
    const ms = base + Math.round(v) * 86400000;
    const d = new Date(ms);
    return toISODate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return toISODate(y, mo, d);
}

export function daysBetween(aISO, bISO) {
  const a = new Date(aISO + 'T00:00:00');
  const b = new Date(bISO + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

export function todayISO(d = new Date()) {
  return toISODate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}
