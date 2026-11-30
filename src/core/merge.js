// Merge datasets by PM. Pure functions.
import { todayISO } from './schema.js';

export function emptyDataset() {
  return { projects: [], challenges: [], milestones: [], allocation: [] };
}

function pmOfProject(dataset, projectId) {
  const p = dataset.projects.find((x) => x.ProjectID === projectId);
  return p ? p.PM : null;
}

function projectMap(dataset) {
  const m = new Map();
  for (const p of dataset.projects) m.set(p.ProjectID, p);
  return m;
}

function normMember(s) {
  return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function mergeDataset(base, incoming, opts = {}) {
  const replaceAll = !!opts.replaceAll;
  const warnings = [];
  const finish = (ds) => {
    const resolved = resolveConflicts(ds, warnings, base);
    // Final ProjectID set is only known here: a detail row may reference a
    // project that was valid at parse time (same batch) but got replaced or
    // lost its conflict (e.g. batch replaces OLD with NEW while a stale
    // Allocation CSV still points at OLD). Such orphans are errors: report
    // them with their original file/row and drop them so they never reach
    // workload or other stats.
    const errors = sweepOrphans(resolved);
    return { dataset: resolved, warnings, errors };
  };
  if (replaceAll) {
    const ds = {
      projects: [...incoming.projects],
      challenges: [...incoming.challenges],
      milestones: [...incoming.milestones],
      allocation: [...incoming.allocation],
    };
    return finish(ds);
  }
  const pms = new Set(incoming.projects.map((p) => p.PM));
  // If incoming has no projects but has other rows, fall back: keep base + append (used for single CSV imports).
  if (pms.size === 0) {
    const ds = {
      projects: [...base.projects],
      challenges: [...base.challenges, ...incoming.challenges],
      milestones: [...base.milestones, ...incoming.milestones],
      allocation: [...base.allocation, ...incoming.allocation],
    };
    return finish(ds);
  }
  // Cross-PM conflict on the same ProjectID: the side with the later
  // LastUpdated wins the WHOLE group (project row + its challenges /
  // milestones / allocation rows). The loser's detail rows are dropped here,
  // otherwise e.g. two 60% allocations would sum to a phantom 120%.
  const incomingById = new Map(incoming.projects.map((p) => [p.ProjectID, p]));
  const droppedBaseIds = new Set(); // incoming wins: drop base rows of this ID
  const droppedIncomingIds = new Set(); // base wins: drop incoming rows of this ID
  for (const bp of base.projects) {
    if (pms.has(bp.PM)) continue; // replaced PM: whole group removed below anyway
    const ip = incomingById.get(bp.ProjectID);
    if (ip && ip.PM !== bp.PM) {
      const incWins = (ip.LastUpdated || '') >= (bp.LastUpdated || '');
      const winner = incWins ? ip : bp;
      const loser = incWins ? bp : ip;
      (incWins ? droppedBaseIds : droppedIncomingIds).add(bp.ProjectID);
      warnings.push({
        file: '合併', sheet: 'Projects', row: 0, column: 'ProjectID', severity: 'warning',
        message: `專案 ${bp.ProjectID} 在 ${bp.PM} 與 ${ip.PM} 的檔案中重複，保留更新較新的 ${winner.PM}（${winner.LastUpdated || '無更新日期'}）整組資料（含挑戰/里程碑/投入明細）；捨棄 ${loser.PM}（${loser.LastUpdated || '無更新日期'}）的同專案列與明細`,
      });
    }
  }
  const keepProjects = base.projects.filter((p) => !pms.has(p.PM) && !droppedBaseIds.has(p.ProjectID));
  const finalIncomingProjects = incoming.projects.filter((p) => !droppedIncomingIds.has(p.ProjectID));
  // Keep challenges/milestones/allocations whose project's PM is NOT being replaced.
  const basePmap = projectMap(base);
  const keepIf = (row) => {
    if (droppedBaseIds.has(row.ProjectID)) return false;
    const bp = basePmap.get(row.ProjectID);
    if (!bp) return true; // orphan: keep, flagged later
    return !pms.has(bp.PM);
  };
  const ds = {
    projects: [...keepProjects, ...finalIncomingProjects],
    challenges: [...base.challenges.filter(keepIf), ...incoming.challenges.filter((r) => !droppedIncomingIds.has(r.ProjectID))],
    milestones: [...base.milestones.filter(keepIf), ...incoming.milestones.filter((r) => !droppedIncomingIds.has(r.ProjectID))],
    allocation: [...base.allocation.filter(keepIf), ...incoming.allocation.filter((r) => !droppedIncomingIds.has(r.ProjectID))],
  };
  return finish(ds);
}

function lastUpdatedOf(p) {
  return p.LastUpdated || '';
}

// Same ProjectID with different PMs -> keep later LastUpdated, warn.
function resolveConflicts(ds, warnings, base = null) {
  const byId = new Map();
  for (const p of ds.projects) {
    if (!byId.has(p.ProjectID)) byId.set(p.ProjectID, p);
    else {
      const prev = byId.get(p.ProjectID);
      if (prev.PM !== p.PM) {
        const a = lastUpdatedOf(prev);
        const b = lastUpdatedOf(p);
        const winner = b >= a ? p : prev;
        const loser = winner === p ? prev : p;
        warnings.push({
          file: '合併', sheet: 'Projects', row: 0, column: 'ProjectID', severity: 'warning',
          message: `專案 ${p.ProjectID} 在 ${prev.PM} 與 ${p.PM} 的檔案中重複，保留更新較新的（${winner.PM}, ${winner.LastUpdated || '無更新日期'}；捨棄 ${loser.PM}）`,
        });
        byId.set(p.ProjectID, winner);
      } else {
        byId.set(p.ProjectID, p); // same PM duplicate: later import wins
      }
    }
  }
  ds.projects = [...byId.values()];
  // Member name case/space variants + inconsistent Capacity warnings
  const memberForms = new Map(); // norm -> Set(forms)
  const capacities = new Map(); // norm -> Set(capacity)
  for (const a of ds.allocation) {
    const n = normMember(a.Member);
    if (!memberForms.has(n)) memberForms.set(n, new Set());
    memberForms.get(n).add(a.Member.trim());
    if (a.Capacity != null) {
      if (!capacities.has(n)) capacities.set(n, new Set());
      capacities.get(n).add(a.Capacity);
    }
  }
  for (const [n, forms] of memberForms) {
    if (forms.size > 1) {
      warnings.push({
        file: '合併', sheet: 'Allocation', row: 0, column: 'Member', severity: 'warning',
        message: `成員名稱僅大小寫/空白不同：${[...forms].join(' / ')}（已視為同一人：${n}）`,
      });
    }
  }
  for (const [n, caps] of capacities) {
    if (caps.size > 1) {
      const vals = [...caps].sort((x, y) => x - y);
      warnings.push({
        file: '合併', sheet: 'Allocation', row: 0, column: 'Capacity', severity: 'warning',
        message: `成員 ${n} 的可用% 不一致（${vals.join(', ')}），採用最小值 ${vals[0]}`,
      });
    }
  }
  void base;
  void todayISO;
  return ds;
}

// Drop detail rows whose ProjectID survived neither the merge nor conflict
// resolution. Reports errors with the row's original file/row (see _src in
// parse.js) so the user can fix the stale file. Mutates ds detail arrays.
export function sweepOrphans(ds) {
  const ids = new Set(ds.projects.map((p) => p.ProjectID));
  const errors = [];
  const sheets = { challenges: 'Challenges', milestones: 'Milestones', allocation: 'Allocation' };
  for (const [key, sheet] of Object.entries(sheets)) {
    const kept = [];
    for (const r of ds[key]) {
      if (ids.has(r.ProjectID)) { kept.push(r); continue; }
      const src = r._src || {};
      errors.push({
        file: src.file || '合併檢查', sheet, row: src.row || 0, column: 'ProjectID',
        severity: 'error',
        message: `未知的專案編號：${r.ProjectID}（該專案不在最終資料中，該列已略過，不計入統計）`,
      });
    }
    ds[key] = kept;
  }
  return errors;
}

export function memberKey(name) {
  return normMember(name);
}
