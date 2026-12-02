import * as XLSX from 'xlsx';
import { SHEETS, todayISO, parseNumberSetting } from './core/schema.js';
import { parseFilesBatch, emptyDataset } from './core/parse.js';
import { mergeBatch } from './core/merge.js';
import { ragCounts, groupProjectsByPM, applyFilters, overdueMilestones, upcomingMilestones, memberLoads, visibleLoads, healthScore, perPMOverview, milestoneClass, DEFAULTS } from './core/metrics.js';
import { flaggedItemsCSV, issuesCSV } from './core/export.js';
import { buildDemoData } from './core/demo.js';

const LS_DATA = 'deptpulse:v1';
const LS_SETTINGS = 'deptpulse:settings';

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}');
    return {
      overMax: s.overMax ?? 100, highMin: s.highMin ?? 80, underMax: s.underMax ?? 50,
      horizonWeeks: s.horizonWeeks ?? 12, staleDays: s.staleDays ?? 14, today: s.today || '',
      weights: s.weights ?? { ...DEFAULTS.weights },
    };
  } catch { return { overMax: 100, highMin: 80, underMax: 50, horizonWeeks: 12, staleDays: 14, today: '', weights: { ...DEFAULTS.weights } }; }
}
function saveSettings(s) { localStorage.setItem(LS_SETTINGS, JSON.stringify(s)); }
let settings = loadSettings();
function effToday() { return settings.today || todayISO(); }

let dataset = emptyDataset();
let meta = { updatedAt: null, files: [] };
let filters = { pms: [], status: [], priority: [] };
let lastIssues = [];
let horizon = settings.horizonWeeks;

function loadStored() {
  try {
    const raw = localStorage.getItem(LS_DATA);
    if (!raw) return false;
    const o = JSON.parse(raw);
    if (o.version !== 1) { console.warn('unknown storage version'); return false; }
    dataset = o.dataset; meta = { updatedAt: o.updatedAt, files: o.files || [] };
    return dataset.projects.length > 0;
  } catch { return false; }
}
function persist() {
  // _src (original file/row of detail rows) is import-time metadata only.
  localStorage.setItem(LS_DATA, JSON.stringify(
    { version: 1, dataset, updatedAt: meta.updatedAt, files: meta.files },
    (k, v) => (k === '_src' ? undefined : v),
  ));
}

function readMulti(select) { return [...select.selectedOptions].map((o) => o.value); }

function currentFiltered() { return applyFilters(dataset, filters); }

function el(tag, text, cls) { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }

function render() {
  const f = currentFiltered();
  const today = effToday();
  const counts = ragCounts(f.projects);
  const overdue = overdueMilestones(f.milestones, { today });
  // Workload + overload KPI follow the filters: related members only, but
  // each member's total stays cross-PM (global), so overload is not hidden.
  const allLoads = memberLoads(dataset, { ...settings, today });
  const loads = visibleLoads(allLoads, f);
  const overloaded = loads.filter((l) => l.band === 'red').length;
  const health = healthScore(f, { ...settings, today, horizonWeeks: horizon });
  const kpis = document.getElementById('kpis');
  kpis.innerHTML = '';
  const kpi = (label, n, fn, extra) => {
    const d = el('div', null, 'kpi' + (extra ? ' ' + extra : ''));
    d.appendChild(el('div', String(n), 'n')); d.appendChild(el('div', label, 'l'));
    if (fn) d.onclick = fn;
    kpis.appendChild(d);
  };
  kpi('專案數', f.projects.length, null);
  kpi('🔴 紅', counts.R, () => setStatusFilter(['R']));
  kpi('🟡 黃', counts.Y, () => setStatusFilter(['Y']));
  kpi('🟢 綠', counts.G, () => setStatusFilter(['G']));
  kpi('逾期里程碑', overdue.length, null);
  kpi('超載成員', overloaded, null);
  const h = el('div', null, 'kpi health');
  h.title = `專案 ${health.sub.project} / 里程碑 ${health.sub.milestone} / 負載 ${health.sub.workload} / 挑戰 ${health.sub.challenge}；${health.bandLabel}`;
  h.appendChild(el('div', `${health.score}`, 'n')); h.appendChild(el('div', `部門健康分數 ${health.bandLabel}`, 'l'));
  kpis.appendChild(h);

  renderRAG(f); renderChallenges(f, today); renderLoad(loads); renderMilestones(f, today); renderPM(f, today, allLoads);
  document.getElementById('dataTime').textContent = meta.updatedAt ? `資料更新時間 ${meta.updatedAt}｜${meta.files.join(', ')}` : '無資料';
  // PM filter options
  const pms = [...new Set(dataset.projects.map((p) => p.PM))].sort();
  const sel = document.getElementById('fPM');
  const cur = new Set(filters.pms);
  sel.innerHTML = '';
  for (const pm of pms) { const o = document.createElement('option'); o.value = pm; o.textContent = pm; if (cur.has(pm)) o.selected = true; sel.appendChild(o); }
}

function setStatusFilter(s) {
  filters.status = s;
  document.getElementById('fStatus').querySelectorAll('option').forEach((o) => { o.selected = s.includes(o.value); });
  saveHash(); render();
}

function openModal(title, node) {
  const m = document.getElementById('modal');
  const b = document.getElementById('modalBody');
  b.innerHTML = ''; b.appendChild(el('h3', title)); b.appendChild(node);
  m.hidden = false;
}
function showMore(title, items, renderItem) {
  const d = el('div');
  items.forEach((it) => d.appendChild(renderItem(it)));
  openModal(`${title}（共 ${items.length}）`, d);
}

// How many fixed-height rows fit in a panel body right now. Panels are sized
// by the viewport grid (independent of content), so clientHeight is stable
// across renders; on resize we re-render (see init).
function fitCount(bodyEl, rowH, reserved = 48) {
  const h = bodyEl.clientHeight;
  if (!h) return 6;
  return Math.max(2, Math.floor((h - reserved) / rowH));
}

function renderRAG(f) {
  const body = document.getElementById('ragBody'); body.innerHTML = '';
  const groups = groupProjectsByPM(f.projects);
  if (!groups.length) { body.appendChild(el('div', '尚無資料：請匯入檔案或載入範例資料。', 'empty')); return; }
  const sym = { R: '●紅', Y: '▲黃', G: '✓綠' };
  // Fill the actual panel height instead of a fixed row count.
  const avail = body.clientHeight - 40; // reserve space for the "+N 更多" button
  const H_ROW = 46, H_GRP = 30;
  let used = 0;
  const rest = [];
  let spilled = false;
  for (const g of groups) {
    const gd = el('div', null, 'pmgroup');
    gd.appendChild(el('h3', `${g.pm}（${g.projects.length}）`));
    if (!spilled) {
      if (used + H_GRP > avail && used > 0) { spilled = true; }
      else used += H_GRP;
    }
    for (const p of g.projects) {
      if (spilled || used + H_ROW > avail) { spilled = true; rest.push(p); continue; }
      used += H_ROW;
      const row = el('div', null, 'proj');
      const dot = el('span', sym[p.Status], `dot ${p.Status}`);
      row.appendChild(dot);
      const mid = el('div'); mid.style.flex = '1'; mid.style.minWidth = '0';
      const t = el('div', `${p.ProjectName} [${p.ProjectID}]`); t.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      t.title = p.StatusReason || p.ProjectName;
      mid.appendChild(t);
      const bar = el('div', null, 'bar'); const fill = el('i'); fill.style.width = `${p.Progress ?? 0}%`; bar.appendChild(fill);
      mid.appendChild(bar);
      row.appendChild(mid);
      const tag = el('span', `${p.Priority === 'High' ? '高' : p.Priority === 'Low' ? '低' : '中'} ${p.EndDate || ''}`);
      tag.style.fontSize = '12px';
      row.appendChild(tag);
      if (p.LastUpdated) {
        const age = Math.round((new Date(effToday()) - new Date(p.LastUpdated)) / 86400000);
        if (age > settings.staleDays) row.appendChild(el('span', `未更新 ${age} 天`, 'stale'));
      }
      row.onclick = () => openDrawer(p);
      gd.appendChild(row);
    }
    if ([...gd.children].length > 1) body.appendChild(gd);
  }
  if (rest.length) {
    const b = el('button', `+${rest.length} 更多`); b.onclick = () => showMore('專案燈號', rest, (p) => { const d = el('div', `${p.PM} ${p.ProjectName} ${p.Status}`); return d; });
    body.appendChild(b);
  }
}

function renderChallenges(f, today) {
  const body = document.getElementById('chalBody'); body.innerHTML = '';
  const w = { High: 0, Med: 1, Low: 2 };
  const list = f.challenges.filter((c) => c.Status !== 'Closed').sort((a, b) => (w[a.Impact] - w[b.Impact]) || ((a.DueDate || '9999') < (b.DueDate || '9999') ? -1 : 1)).slice(0, 50);
  if (!list.length) { body.appendChild(el('div', '無進行中的挑戰。')); return; }
  const MAX = fitCount(body, 64, 48); let i = 0;
  for (const c of list) {
    if (i >= MAX) break; i++;
    const d = el('div');
    const chip = el('span', c.Impact === 'High' ? '高' : c.Impact === 'Low' ? '低' : '中', `chip ${c.Impact}`);
    d.appendChild(chip); d.appendChild(document.createTextNode(` ${c.Challenge}（${c.ProjectID}）`));
    if (c.Ask) { d.appendChild(document.createTextNode(' ')); d.appendChild(el('span', `需要協助：${c.Ask}`, 'ask')); }
    const meta2 = el('div', `${c.Owner || ''} ${c.DueDate || ''}`); meta2.style.fontSize = '12px'; meta2.style.color = '#666';
    d.appendChild(meta2);
    body.appendChild(d);
  }
  if (list.length > MAX) { const b = el('button', `+${list.length - MAX} 更多`); b.onclick = () => showMore('重要挑戰', list.slice(MAX), (c) => el('div', `${c.Challenge}（${c.ProjectID}）${c.Ask ? ' 需要協助：' + c.Ask : ''}`)); body.appendChild(b); }
}

function renderMilestones(f, today) {
  const body = document.getElementById('mileBody'); body.innerHTML = '';
  const end = addDays(today, horizon * 7);
  const overdue = f.milestones.filter((m) => milestoneClass(m, today) === 'overdue');
  const up = f.milestones.filter((m) => m.Status !== 'Done' && m.DueDate && m.DueDate >= today && m.DueDate <= end);
  const nameById = new Map(dataset.projects.map((p) => [p.ProjectID, p.ProjectName]));
  const pmById = new Map(dataset.projects.map((p) => [p.ProjectID, p.PM]));
  const tip = (m) => `${nameById.get(m.ProjectID) || m.ProjectID}（${pmById.get(m.ProjectID) || ''}）\n${m.Milestone} ${m.DueDate} ${m.Status}`;
  const wrap = el('div', null, 'tl');
  const lane = el('div', null, 'lane');
  lane.appendChild(el('b', `逾期（${overdue.length}）`));
  const laneMax = Math.max(2, fitCount(body, 26, 120));
  overdue.slice(0, laneMax).forEach((m) => { const d = el('div', `${m.Milestone} ${m.DueDate}`); d.style.color = 'var(--red)'; d.title = tip(m); lane.appendChild(d); });
  if (overdue.length > laneMax) { const b = el('button', `+${overdue.length - laneMax} 更多`); b.onclick = () => showMore('逾期里程碑', overdue, (m) => el('div', `${m.ProjectID} ${m.Milestone} ${m.DueDate} ${m.Status}`)); lane.appendChild(b); }
  wrap.appendChild(lane);
  const weeks = el('div', null, 'weeks');
  weeks.style.minHeight = '120px';
  // Week ticks + labels across the horizon, and a "today" line at the left.
  const axis = el('div', null, 'axis');
  for (let w = 0; w <= horizon; w++) {
    const d = addDays(today, w * 7);
    const frac = (w * 7) / (horizon * 7);
    const tick = el('span', null, 'tick');
    tick.style.left = `calc(${(frac * 100).toFixed(2)}%)`;
    const lab = el('span', d.slice(5), 'ticklab');
    lab.style.left = `calc(${(frac * 100).toFixed(2)}%)`;
    axis.appendChild(tick); axis.appendChild(lab);
  }
  const todayLine = el('span', null, 'todayline');
  const todayLab = el('span', '今天 ' + today.slice(5), 'todaylab');
  axis.appendChild(todayLine); axis.appendChild(todayLab);
  weeks.appendChild(axis);
  const colors = { 'On track': '#2e7d32', 'At risk': '#e6a100', Late: '#d32f2f', Done: '#999' };
  up.forEach((m, idx) => {
    const frac = fracOf(m.DueDate, today, end);
    const dot = el('span', null, 'mmark');
    dot.style.left = `calc(${(frac * 100).toFixed(2)}%)`; dot.style.top = `${34 + (idx % 8) * 15}px`;
    dot.style.background = colors[m.Status] || '#333';
    dot.title = tip(m);
    weeks.appendChild(dot);
    const lab = el('div', `${m.Milestone}`, ); lab.className = 'mlab'; lab.style.cssText = `left:calc(${(frac * 100).toFixed(2)}% + 12px);top:${34 + (idx % 8) * 15 - 4}px;`;
    if (idx < 12) weeks.appendChild(lab);
  });
  wrap.appendChild(weeks);
  body.appendChild(wrap);
}
function fracOf(d, a, b) {
  const t = (s) => new Date(s + 'T00:00:00').getTime();
  if (t(b) === t(a)) return 0;
  return Math.min(1, Math.max(0, (t(d) - t(a)) / (t(b) - t(a))));
}
function addDays(iso, n) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }

function renderLoad(loads) {
  const body = document.getElementById('loadBody'); body.innerHTML = '';
  const MAX = fitCount(body, 32, 60);
  loads.slice(0, MAX).forEach((l) => {
    const d = el('div', null, 'member');
    d.appendChild(el('span', `${l.member} ${l.utilization}%`, ));
    const track = el('div', null, 'track');
    const fill = el('span', null, `fill ${l.band}`);
    fill.style.width = `${Math.min(100, l.utilization)}%`;
    track.appendChild(fill);
    d.appendChild(track);
    d.title = l.parts.map((p) => `${p.project}(${p.pm}): ${p.allocation}%`).join('\n');
    const line = el('div', null, 'ref100');
    d.appendChild(el('span', l.label));
    body.appendChild(d);
  });
  if (loads.length > MAX) { const b = el('button', `+${loads.length - MAX} 更多`); b.onclick = () => showMore('團隊負載', loads.slice(MAX), (l) => el('div', `${l.member} ${l.utilization}% ${l.label}`)); body.appendChild(b); }
  const legend = el('div', `門檻：超載 >${settings.overMax}% / 滿載 ${settings.highMin}–${settings.overMax}% / 低度使用 <${settings.underMax}%（100% 參考線）`);
  legend.style.fontSize = '12px'; legend.style.color = '#666';
  body.appendChild(legend);
}

function renderPM(f, today, allLoads) {
  const body = document.getElementById('pmBody'); body.innerHTML = '';
  // Filtered subset only (all panels follow the filters); per-PM average load
  // still uses each member's global cross-PM total.
  const rows = perPMOverview(f, { ...settings, today, horizonWeeks: horizon, globalLoads: allLoads ?? memberLoads(dataset, { ...settings, today }) });
  const MAX = fitCount(body, 32, 20);
  rows.slice(0, MAX).forEach((r) => {
    const d = el('div', null, 'proj');
    d.appendChild(el('b', `${r.pm} `));
    d.appendChild(el('span', `#${r.total} R${r.counts.R}/Y${r.counts.Y}/G${r.counts.G} 逾期${r.overdue} 高挑戰${r.highChallenges} 均負載${r.avgLoad}% 分數${r.health.score}`));
    d.onclick = () => { filters.pms = [r.pm]; saveHash(); render(); };
    body.appendChild(d);
  });
  if (rows.length > MAX) {
    const b = el('button', `+${rows.length - MAX} 更多`);
    const rest = rows.slice(MAX);
    b.onclick = () => showMore('PM 總覽', rest, (r) => el('div', `${r.pm} #${r.total} R${r.counts.R}/Y${r.counts.Y}/G${r.counts.G} 逾期${r.overdue} 分數${r.health.score}`));
    body.appendChild(b);
  }
}

function openDrawer(p) {
  const dr = document.getElementById('drawer');
  const b = document.getElementById('drawerBody');
  b.innerHTML = '';
  b.appendChild(el('h3', `${p.ProjectName} [${p.ProjectID}]`));
  const rows = [
    ['PM', p.PM], ['燈號', p.Status], ['燈號原因', p.StatusReason || '—'],
    ['進度%', p.Progress ?? '—'], ['開始', p.StartDate || '—'], ['結束', p.EndDate || '—'],
    ['優先級', p.Priority], ['更新', p.LastUpdated || '—'],
  ];
  const t = document.createElement('table');
  for (const [k, v] of rows) { const tr = document.createElement('tr'); const a = document.createElement('td'); a.textContent = k; const c = document.createElement('td'); c.textContent = String(v); tr.appendChild(a); tr.appendChild(c); t.appendChild(tr); }
  b.appendChild(t);
  b.appendChild(el('h4', '挑戰'));
  dataset.challenges.filter((c) => c.ProjectID === p.ProjectID).forEach((c) => b.appendChild(el('div', `${c.Impact} ${c.Challenge} ${c.Ask ? '｜需要協助：' + c.Ask : ''} [${c.Status}]`)));
  b.appendChild(el('h4', '里程碑'));
  dataset.milestones.filter((m) => m.ProjectID === p.ProjectID).forEach((m) => b.appendChild(el('div', `${m.Milestone} ${m.DueDate} ${m.Status}`)));
  b.appendChild(el('h4', '團隊'));
  const loads = memberLoads(dataset, { ...settings, today: effToday() });
  dataset.allocation.filter((a) => a.ProjectID === p.ProjectID).forEach((a) => {
    const tot = loads.find((l) => l.member.trim().toLowerCase() === a.Member.trim().toLowerCase());
    b.appendChild(el('div', `${a.Member} ${a.Allocation}%（共 ${tot ? tot.utilization + '%' : '?'}）`));
  });
  dr.hidden = false;
}

function saveHash() {
  const h = new URLSearchParams();
  if (filters.pms.length) h.set('pm', filters.pms.join(','));
  if (filters.status.length) h.set('status', filters.status.join(','));
  if (filters.priority.length) h.set('priority', filters.priority.join(','));
  location.hash = h.toString();
}
function loadHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('pm')) filters.pms = h.get('pm').split(',');
  if (h.get('status')) filters.status = h.get('status').split(',');
  if (h.get('priority')) filters.priority = h.get('priority').split(',');
}

// ---- import ----
async function handleFiles(files) {
  const replaceAll = document.getElementById('chkReplace').checked;
  // Batch-parse first so detail CSVs validate against Projects CSVs uploaded
  // in the same action (same association rule as a self-contained xlsx).
  // Per-file isolation: a broken file fails alone (see parseFileBuffer) and
  // the summary below reports each file's outcome.
  const entries = [];
  for (const f of files) entries.push({ name: f.name, buffer: new Uint8Array(await f.arrayBuffer()) });
  const existingIds = replaceAll ? [] : dataset.projects.map((p) => p.ProjectID);
  const parsed = parseFilesBatch(entries, { today: effToday(), staleDays: settings.staleDays, existingProjectIds: existingIds });
  const fileSummaries = parsed.map((r, i) => ({
    name: r.label ?? entries[i].name,
    failed: !!r.failed,
    reason: r.failedReason || '',
    counts: {
      projects: r.dataset.projects.length,
      challenges: r.dataset.challenges.length,
      milestones: r.dataset.milestones.length,
      allocation: r.dataset.allocation.length,
    },
    rowErrors: r.issues.filter((x) => x.severity === 'error').length,
  }));
  const successCount = fileSummaries.filter((f) => !f.failed).length;
  const failedCount = fileSummaries.length - successCount;
  // Margaret R3：成功與否看「是否產生有效資料」，不是只看檔案能不能開。
  const validProjects = parsed.reduce((n, r, i) => n + (fileSummaries[i].failed ? 0 : r.dataset.projects.length), 0);
  const validDetails = parsed.reduce((n, r, i) => n + (fileSummaries[i].failed ? 0 : r.dataset.challenges.length + r.dataset.milestones.length + r.dataset.allocation.length), 0);
  const names = entries.map((e) => e.name);
  const allIssues = [];
  for (let i = 0; i < parsed.length; i++) allIssues.push(...parsed[i].issues);
  // 整批沒有任何檔案解析成功：保留既有資料與更新資訊、不寫入快取。
  if (successCount === 0) {
    lastIssues = allIssues;
    renderReport(allIssues, fileSummaries, { outcome: 'all-failed' });
    return;
  }
  // 全部取代但沒有任何有效專案列：不執行取代（不得用空資料清掉既有資料）。
  if (replaceAll && validProjects === 0) {
    lastIssues = allIssues;
    renderReport(allIssues, fileSummaries, { outcome: 'no-valid-projects' });
    return;
  }
  // 一般合併但整批沒有任何有效資料列：未變更（既有 PM 資料不可能被清空：
  // 無有效專案列就不會產生 PM 取代；只有明細的檔照現有規則歸屬、不受影響）。
  if (!replaceAll && validProjects === 0 && validDetails === 0) {
    lastIssues = allIssues;
    renderReport(allIssues, fileSummaries, { outcome: 'no-valid-data' });
    return;
  }
  // One batch merge: per-PM groups, one conflict pass, one orphan sweep —
  // the result does not depend on file order (see mergeBatch).「全部取代」
  // 只用解析成功的檔案（失敗檔的資料集為空、不會納入取代範圍）。
  const baseProjectCount = dataset.projects.length;
  const m = mergeBatch(replaceAll ? emptyDataset() : dataset, parsed.map((r, i) => ({ name: entries[i].name, dataset: r.dataset })));
  // 加分防護（Margaret R3）：全部取代會讓專案數大幅減少（超過一半）時先確認。
  if (replaceAll && baseProjectCount > 0 && m.dataset.projects.length < baseProjectCount / 2) {
    const ok = confirm(`全部取代後專案數將從 ${baseProjectCount} 變為 ${m.dataset.projects.length}，確定要繼續？`);
    if (!ok) {
      lastIssues = allIssues;
      renderReport(allIssues, fileSummaries, { outcome: 'cancelled' });
      return;
    }
  }
  const merged = m.dataset;
  allIssues.push(...m.warnings, ...m.errors);
  dataset = merged;
  meta = { updatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '), files: [...new Set([...meta.files, ...names])] };
  if (replaceAll) meta.files = names;
  lastIssues = allIssues;
  persist();
  renderReport(allIssues, fileSummaries, { outcome: 'ok', replaceAll, successCount, failedCount });
  render();
}

function renderReport(issues, fileSummaries = [], ctx = {}) {
  const sec = document.getElementById('report');
  const body = document.getElementById('reportBody');
  body.innerHTML = '';
  const errs = issues.filter((i) => i.severity === 'error').length;
  const warns = issues.filter((i) => i.severity === 'warning').length;
  // 未變更的情境（all-failed / no-valid-projects / no-valid-data / cancelled）
  // 即使沒有 issues 也要顯示說明；正常匯入（ok）沒有 issues 時才隱藏。
  const outcomeLines = {
    'all-failed': '整批沒有任何檔案解析成功：全部已跳過，未變更任何資料（既有資料與更新時間保留）。',
    'no-valid-projects': '本次匯入沒有任何有效的專案資料，未執行全部取代：未變更任何資料（既有資料與更新時間保留）。',
    'no-valid-data': '本次匯入沒有任何有效資料列，未變更任何資料（既有資料與更新時間保留）。',
    cancelled: '已取消全部取代：未變更任何資料（本次選的檔案未匯入）。',
  };
  const outcome = outcomeLines[ctx.outcome] ? ctx.outcome : 'ok';
  // 多檔成功、零警告時也要顯示逐檔成功筆數（Codex #6）：
  // 只有多檔（>1）才在無 issues 時顯示；單檔乾淨匯入維持隱藏。
  sec.hidden = issues.length === 0 && outcome === 'ok' && fileSummaries.length < 2;
  const sum = el('div', `共 ${issues.length} 項：錯誤 ${errs}（該列略過）、警告 ${warns}（保留該列）。有效專案 ${dataset.projects.length} 筆。`);
  body.appendChild(sum);
  if (outcome !== 'ok') body.appendChild(el('div', outcomeLines[outcome], 'fileFail'));
  if (outcome === 'ok' && ctx.replaceAll && ctx.failedCount > 0) {
    body.appendChild(el('div', `全部取代：僅以解析成功的 ${ctx.successCount} 個檔案取代既有資料（失敗 ${ctx.failedCount} 個檔案已跳過、不納入取代範圍）。`));
  }
  // 逐檔彙總：哪些檔案成功、哪些失敗、原因（損壞檔只影響自己）。
  // 未變更的情境（all-failed / no-valid-projects / no-valid-data / cancelled）
  // 逐檔文字與總結一致：檔案讀得開也只說「已解析，未套用」，不寫「已匯入」。
  if (fileSummaries.length > 1 || fileSummaries.some((f) => f.failed)) {
    const box = el('div', null, 'fileSummary');
    const unchanged = outcome !== 'ok';
    for (const f of fileSummaries) {
      const line = f.failed
        ? `✘ ${f.name}：失敗（${f.reason}）— 已跳過，其他檔案不受影響`
        : unchanged
          ? `✔ ${f.name}：已解析，未套用`
          : `✔ ${f.name}：已匯入（專案 ${f.counts.projects}、挑戰 ${f.counts.challenges}、里程碑 ${f.counts.milestones}、投入 ${f.counts.allocation}${f.rowErrors ? `；錯誤列 ${f.rowErrors} 已略過` : ''}）`;
      box.appendChild(el('div', line, f.failed ? 'fileFail' : unchanged ? null : 'fileOk'));
    }
    body.appendChild(box);
  }
  // issues 表格：沒有 issues 時不渲染空表（只留逐檔彙總）。
  if (issues.length > 0) {
    const t = document.createElement('table');
    const tr = document.createElement('tr');
    ['檔案', '工作表', '列', '欄', '等級', '訊息'].forEach((h) => { const th = document.createElement('th'); th.textContent = h; tr.appendChild(th); });
    t.appendChild(tr);
    issues.slice(0, 200).forEach((i) => {
      const r = document.createElement('tr');
      [i.file, i.sheet, i.row, i.column, i.severity, i.message].forEach((v) => { const td = document.createElement('td'); td.textContent = String(v); r.appendChild(td); });
      t.appendChild(r);
    });
    body.appendChild(t);
  }
}

function download(url, name) { const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); }

async function init() {
  loadHash();
  const has = loadStored();
  document.getElementById('btnImport').onclick = () => document.getElementById('fileInput').click();
  document.getElementById('fileInput').onchange = (e) => handleFiles([...e.target.files]);
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) handleFiles([...e.dataTransfer.files]); });
  document.getElementById('btnDemo').onclick = () => {
    dataset = buildDemoData(effToday());
    meta = { updatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '), files: ['範例資料'] };
    lastIssues = [];
    document.getElementById('report').hidden = true;
    persist(); render();
  };
  document.getElementById('btnClear').onclick = () => { if (confirm('確定清除本機資料？')) { dataset = emptyDataset(); meta = { updatedAt: null, files: [] }; localStorage.removeItem(LS_DATA); render(); } };
  document.getElementById('btnTplXlsx').onclick = () => { download('templates/DeptPulse_template.xlsx', 'DeptPulse_template.xlsx'); };
  document.getElementById('btnTplCsv').onclick = () => { download('templates/DeptPulse_csv_template.zip', 'DeptPulse_csv_template.zip'); };
  document.getElementById('btnExportCsv').onclick = () => {
    const csv = flaggedItemsCSV(applyFilters(dataset, filters), { ...settings, today: effToday(), horizonWeeks: horizon });
    download(URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), 'deptpulse_flagged.csv');
  };
  document.getElementById('btnReportCsv').onclick = () => {
    download(URL.createObjectURL(new Blob([issuesCSV(lastIssues)], { type: 'text/csv;charset=utf-8' })), 'deptpulse_import_report.csv');
  };
  document.getElementById('btnPrint').onclick = () => window.print();
  // kiosk: the class + button + carousel stay in sync with the ACTUAL
  // fullscreen state — Esc or any other exit path fires fullscreenchange.
  let kioskIdx = 0;
  const syncKioskButton = () => {
    const on = document.body.classList.contains('kiosk');
    const b = document.getElementById('btnKiosk');
    b.setAttribute('aria-pressed', String(on));
    b.textContent = on ? '⛶ 退出展示' : '⛶ 展示模式';
  };
  const exitKiosk = () => {
    document.body.classList.remove('kiosk');
    document.getElementById('grid').style.gridTemplateColumns = '';
    kioskIdx = 0; // 輪播計時器歸零（interval 只在 kiosk 時動作）
    syncKioskButton();
  };
  document.getElementById('btnKiosk').onclick = () => {
    if (document.body.classList.contains('kiosk')) {
      exitKiosk();
      if (document.fullscreenElement) document.exitFullscreen?.();
    } else {
      document.body.classList.add('kiosk');
      document.documentElement.requestFullscreen?.().catch(() => {});
      syncKioskButton();
    }
  };
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) syncKioskButton();
    else exitKiosk(); // Esc 退出全螢幕：同步按鈕狀態、還原版面、停用輪播
  });
  document.getElementById('btnSettings').onclick = () => {
    document.getElementById('sOver').value = settings.overMax;
    document.getElementById('sHigh').value = settings.highMin;
    document.getElementById('sUnder').value = settings.underMax;
    document.getElementById('sHorizon').value = String(settings.horizonWeeks);
    document.getElementById('sStale').value = settings.staleDays;
    document.getElementById('sToday').value = settings.today || '';
    document.getElementById('sWP').value = settings.weights.wP;
    document.getElementById('sWM').value = settings.weights.wM;
    document.getElementById('sWW').value = settings.weights.wW;
    document.getElementById('sWC').value = settings.weights.wC;
    document.getElementById('settingsDlg').showModal();
  };
  document.getElementById('sSave').onclick = () => {
    // 設定數值：空值/無效 -> 預設，但 0 是合法值（parseNumberSetting 區分未填與填 0）
    const num = (id, fb) => parseNumberSetting(document.getElementById(id).value, fb);
    settings = {
      overMax: num('sOver', 100),
      highMin: num('sHigh', 80),
      underMax: num('sUnder', 50),
      horizonWeeks: num('sHorizon', 12),
      staleDays: num('sStale', 14),
      today: document.getElementById('sToday').value || '',
      weights: {
        wP: num('sWP', 0.4),
        wM: num('sWM', 0.2),
        wW: num('sWW', 0.2),
        wC: num('sWC', 0.2),
      },
    };
    horizon = settings.horizonWeeks;
    saveSettings(settings); persist(); document.getElementById('settingsDlg').close(); render();
  };
  document.getElementById('sReset').onclick = () => { settings = { overMax: 100, highMin: 80, underMax: 50, horizonWeeks: 12, staleDays: 14, today: '', weights: { ...DEFAULTS.weights } }; horizon = 12; saveSettings(settings); document.getElementById('settingsDlg').close(); render(); };
  document.getElementById('sClose').onclick = () => document.getElementById('settingsDlg').close();
  document.getElementById('drawerClose').onclick = () => { document.getElementById('drawer').hidden = true; };
  document.getElementById('modalClose').onclick = () => { document.getElementById('modal').hidden = true; };
  document.getElementById('fPM').onchange = (e) => { filters.pms = readMulti(e.target); saveHash(); render(); };
  document.getElementById('fStatus').onchange = (e) => { filters.status = readMulti(e.target); saveHash(); render(); };
  document.getElementById('fPri').onchange = (e) => { filters.priority = readMulti(e.target); saveHash(); render(); };
  document.getElementById('btnClearFilter').onclick = () => { filters = { pms: [], status: [], priority: [] }; saveHash(); render(); };
  document.getElementById('h8').onclick = () => { horizon = 8; render(); };
  document.getElementById('h12').onclick = () => { horizon = 12; render(); };
  // sync filter selects from hash
  const setSel = (id, vals) => document.getElementById(id).querySelectorAll('option').forEach((o) => { o.selected = vals.includes(o.value); });
  setSel('fStatus', filters.status); setSel('fPri', filters.priority);
  if (!has) {
    // empty state overlay text rendered by panels
  }
  render();
  // Panel row counts are fitted to live heights; re-fit on viewport changes.
  let resizeT = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(render, 150);
  });
  // kiosk auto-rotate
  setInterval(() => {
    if (!document.body.classList.contains('kiosk')) return;
    const panels = ['pRag', 'pChal', 'pMile', 'pLoad', 'pPM'];
    document.getElementById('grid').style.gridTemplateColumns = '1fr';
    kioskIdx = (kioskIdx + 1) % (panels.length + 1);
  }, 20000);
}

init();
