// Metrics: RAG aggregation, milestones, allocation bands, health score. Pure, injectable today.
import { todayISO, daysBetween } from './schema.js';
import { memberKey } from './merge.js';

export const DEFAULTS = {
  horizonWeeks: 12,
  staleDays: 14,
  overMax: 100,
  highMin: 80,
  underMax: 50,
  weights: { wP: 0.4, wM: 0.2, wW: 0.2, wC: 0.2 },
};

export function getToday(opts = {}) {
  return opts.today ?? todayISO();
}

export function ragCounts(projects) {
  const c = { R: 0, Y: 0, G: 0 };
  for (const p of projects) if (c[p.Status] != null) c[p.Status]++;
  return c;
}

export function groupProjectsByPM(projects) {
  const m = new Map();
  for (const p of projects) {
    if (!m.has(p.PM)) m.set(p.PM, []);
    m.get(p.PM).push(p);
  }
  const order = { R: 0, Y: 1, G: 2 };
  const pw = { High: 0, Med: 1, Low: 2 };
  for (const list of m.values()) {
    list.sort((a, b) => (order[a.Status] - order[b.Status]) || (pw[a.Priority] - pw[b.Priority]) || a.ProjectID.localeCompare(b.ProjectID));
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hant')).map(([pm, list]) => ({ pm, projects: list }));
}

export function applyFilters(dataset, filters = {}) {
  const { pms = null, status = null, priority = null } = filters;
  const projects = dataset.projects.filter((p) =>
    (!pms || pms.length === 0 || pms.includes(p.PM)) &&
    (!status || status.length === 0 || status.includes(p.Status)) &&
    (!priority || priority.length === 0 || priority.includes(p.Priority)));
  const ids = new Set(projects.map((p) => p.ProjectID));
  return {
    projects,
    challenges: dataset.challenges.filter((c) => ids.has(c.ProjectID)),
    milestones: dataset.milestones.filter((m) => ids.has(m.ProjectID)),
    allocation: dataset.allocation.filter((a) => ids.has(a.ProjectID)),
  };
}

export function milestoneClass(m, today) {
  if (m.Status === 'Done') return 'done';
  if (m.DueDate == null) return 'nodate';
  if (m.Status === 'Late' || m.DueDate < today) return 'overdue';
  return 'upcoming';
}

export function isOverdue(m, today) {
  return milestoneClass(m, today) === 'overdue';
}

export function upcomingMilestones(milestones, opts = {}) {
  const today = getToday(opts);
  const horizon = opts.horizonWeeks ?? DEFAULTS.horizonWeeks;
  const end = addDays(today, horizon * 7);
  return milestones.filter((m) => m.Status !== 'Done' && m.DueDate && m.DueDate >= today && m.DueDate <= end);
}

export function overdueMilestones(milestones, opts = {}) {
  const today = getToday(opts);
  return milestones.filter((m) => isOverdue(m, today));
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Member totals across all PMs.
export function memberLoads(dataset, opts = {}) {
  const overMax = opts.overMax ?? DEFAULTS.overMax;
  const highMin = opts.highMin ?? DEFAULTS.highMin;
  const underMax = opts.underMax ?? DEFAULTS.underMax;
  const totals = new Map(); // key -> {member(display), total, capacity, parts[]}
  const pmByProject = new Map(dataset.projects.map((p) => [p.ProjectID, p.PM]));
  for (const a of dataset.allocation) {
    const k = memberKey(a.Member);
    if (!totals.has(k)) totals.set(k, { member: a.Member.trim(), total: 0, capacity: null, parts: [] });
    const e = totals.get(k);
    e.total += a.Allocation || 0;
    e.parts.push({ project: a.ProjectID, pm: pmByProject.get(a.ProjectID) || '', allocation: a.Allocation });
    if (a.Capacity != null) e.capacity = e.capacity == null ? a.Capacity : Math.min(e.capacity, a.Capacity);
  }
  const out = [];
  for (const e of totals.values()) {
    const cap = e.capacity ?? 100;
    const util = (e.total / cap) * 100;
    let band = 'green';
    let label = '正常';
    if (util > overMax) { band = 'red'; label = '超載'; }
    else if (util >= highMin) { band = 'yellow'; label = '滿載'; }
    else if (util < underMax) { band = 'under'; label = '低度使用'; }
    out.push({ ...e, capacity: cap, utilization: Math.round(util * 10) / 10, band, label });
  }
  out.sort((a, b) => b.utilization - a.utilization);
  return out;
}

// Members related to a filtered project set, keeping each member's GLOBAL
// (cross-PM) totals. Used so PM/status/priority filters narrow the workload
// panel and the overload KPI to related members without understating loads.
export function visibleLoads(allLoads, filteredDataset) {
  const keep = new Set((filteredDataset.allocation || []).map((a) => memberKey(a.Member)));
  return allLoads.filter((l) => keep.has(memberKey(l.member)));
}

const STATUS_VALUE = { G: 1, Y: 0.5, R: 0 };
const PRIORITY_W = { High: 3, Med: 2, Low: 1 };

export function projectScore(projects) {
  if (projects.length === 0) return 100;
  let num = 0; let den = 0;
  for (const p of projects) {
    const w = PRIORITY_W[p.Priority] ?? 2;
    den += w;
    num += w * (STATUS_VALUE[p.Status] ?? 0);
  }
  return (num / den) * 100;
}

export function milestoneScore(milestones, opts = {}) {
  const today = getToday(opts);
  const horizon = opts.horizonWeeks ?? DEFAULTS.horizonWeeks;
  const end = addDays(today, horizon * 7);
  const relevant = milestones.filter((m) => m.Status !== 'Done' && m.DueDate && (m.DueDate < today || m.DueDate <= end));
  if (relevant.length === 0) return 100;
  let overdue = 0; let atRisk = 0;
  for (const m of relevant) {
    if (isOverdue(m, today)) overdue++;
    else if (m.Status === 'At risk') atRisk++;
  }
  return 100 * (1 - (overdue + 0.5 * atRisk) / relevant.length);
}

export function workloadScore(dataset, opts = {}) {
  const loads = memberLoads(dataset, opts);
  if (loads.length === 0) return 100;
  const val = { green: 1, yellow: 0.75, under: 0.5, red: 0 };
  const avg = loads.reduce((s, m) => s + (val[m.band] ?? 0), 0) / loads.length;
  return avg * 100;
}

export function challengeScore(dataset) {
  const open = dataset.challenges.filter((c) => c.Status !== 'Closed');
  const n = dataset.projects.length;
  if (n === 0) return 100;
  let pts = 0;
  for (const c of open) {
    if (c.Impact === 'High') pts += 3;
    else if (c.Impact === 'Med') pts += 2;
    else if (c.Impact === 'Low') pts += 1;
  }
  return 100 * Math.max(0, 1 - pts / (3 * n));
}

export function healthScore(dataset, opts = {}) {
  const w = { ...DEFAULTS.weights, ...(opts.weights || {}) };
  const p = projectScore(dataset.projects);
  const m = milestoneScore(dataset.milestones, opts);
  const wl = workloadScore(dataset, opts);
  const c = challengeScore(dataset);
  // 權重依總和正規化：任何合法權重（含 0）都讓分數落在 0–100
  // （wP=1 其他=0 時全綠 = 100，不再出現 1.6×100=160）。全 0 時退回等權平均。
  const sum = w.wP + w.wM + w.wW + w.wC;
  const raw = sum > 0
    ? (w.wP * p + w.wM * m + w.wW * wl + w.wC * c) / sum
    : (p + m + wl + c) / 4;
  const score = Math.max(0, Math.min(100, Math.round(raw)));
  const band = score >= 80 ? 'green' : score >= 60 ? 'yellow' : 'red';
  const bandLabel = band === 'green' ? '健康' : band === 'yellow' ? '注意' : '警示';
  return { score, band, bandLabel, sub: { project: r(p), milestone: r(m), workload: r(wl), challenge: r(c) } };
}

function r(x) { return Math.round(x * 10) / 10; }

export function perPMOverview(dataset, opts = {}) {
  const groups = groupProjectsByPM(dataset.projects);
  const pmByProject = new Map(dataset.projects.map((p) => [p.ProjectID, p]));
  return groups.map(({ pm, projects }) => {
    const ids = new Set(projects.map((p) => p.ProjectID));
    const ms = dataset.milestones.filter((m) => ids.has(m.ProjectID));
    const ch = dataset.challenges.filter((c) => ids.has(c.ProjectID) && c.Status !== 'Closed');
    const sub = {
      projects,
      challenges: ch,
      milestones: ms,
      allocation: dataset.allocation.filter((a) => ids.has(a.ProjectID)),
    };
    const today = getToday(opts);
    const overdue = ms.filter((m) => isOverdue(m, today)).length;
    const high = ch.filter((c) => c.Impact === 'High').length;
    const counts = ragCounts(projects);
    const pmHealth = healthScore(sub, opts);
    // avg team load of members on this PM's projects (their global totals).
    // Callers (filtered views) may pass precomputed global loads so the
    // average stays cross-PM even when `dataset` itself is a filtered subset.
    const loads = opts.globalLoads ?? memberLoads(dataset, opts);
    const membersOnPM = new Set(sub.allocation.map((a) => memberKey(a.Member)));
    const rel = loads.filter((l) => membersOnPM.has(memberKey(l.member)));
    const avgLoad = rel.length ? rel.reduce((s, x) => s + x.utilization, 0) / rel.length : 0;
    void pmByProject;
    return { pm, counts, total: projects.length, overdue, highChallenges: high, avgLoad: Math.round(avgLoad * 10) / 10, health: pmHealth };
  });
}

export { daysBetween };
