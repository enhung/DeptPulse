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
    // Orphan sweep is deferred when the caller merges a whole batch:
    // an intermediate merged set may not yet contain projects defined by
    // files later in the same batch, so sweeping per-file would make the
    // result depend on file order. The caller runs sweepOrphans(merged)
    // once after the last file instead.
    const errors = opts.deferSweep ? [] : sweepOrphans(resolved);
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
  pushMemberWarnings(ds, warnings);
  void base;
  void todayISO;
  return ds;
}

function pushMemberWarnings(ds, warnings) {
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

// Batch merge: fully order-independent. The caller parses every file first;
// this function then (1) groups incoming rows per PM into complete incoming
// datasets (details are attributed via the union project map, so a detail
// file needs no PM column), (2) replaces each touched PM exactly once,
// (3) resolves cross-PM ProjectID conflicts once (later LastUpdated wins
// the whole group; deterministic tie-break), (4) runs one orphan sweep.
// fileResults: [{ name, dataset }]. Returns { dataset, warnings, errors }.
export function mergeBatch(base, fileResults, opts = {}) {
  const warnings = [];
  void opts;
  const DETAIL_KEYS = ['challenges', 'milestones', 'allocation'];
  // 1. Collect incoming claims (project rows carry their PM; source tracked
  // for loser-side detail dropping) and pool all incoming detail rows.
  const claims = [];
  const incomingDetails = { challenges: [], milestones: [], allocation: [] };
  for (const fr of fileResults) {
    const ds = fr.dataset || emptyDataset();
    for (const p of ds.projects || []) {
      // src uniquely identifies the file within the batch (see
      // parseFilesBatch): two files may share a name, so the name alone
      // must never decide which side loses a conflict.
      claims.push({ row: p, pm: p.PM, lu: p.LastUpdated || '', src: p._src?.src ?? ('file:' + fr.name), file: fr.name });
    }
    for (const k of DETAIL_KEYS) for (const r of ds[k] || []) incomingDetails[k].push(r);
  }
  const incomingPMs = new Set(claims.map((c) => c.pm));
  // 2. Winner per ProjectID among base claims (non-replaced PMs only) and
  // incoming claims. Same-PM duplicates collapse silently (later date wins);
  // cross-PM duplicates warn and the loser side loses its rows entirely.
  const byId = new Map();
  const addClaim = (id, c) => { if (!byId.has(id)) byId.set(id, []); byId.get(id).push(c); };
  for (const p of base.projects || []) {
    if (incomingPMs.has(p.PM)) continue; // replaced: claim vanishes with the group
    addClaim(p.ProjectID, { row: p, pm: p.PM, lu: p.LastUpdated || '', src: 'base', file: '' });
  }
  for (const c of claims) addClaim(c.row.ProjectID, c);
  const winner = new Map(); // id -> winning claim object
  const loserSources = new Map(); // id -> Set(src), cross-PM losers only
  // Total order independent of file processing order: later date first, then
  // PM / file / row content. Batch indices are deliberately NOT used here.
  const noSrc = (row) => JSON.stringify(row, (k, v) => (k === '_src' ? undefined : v));
  const claimOrder = (a, b) => (
    (b.lu < a.lu ? -1 : b.lu > a.lu ? 1 : 0)
    || (a.pm < b.pm ? -1 : a.pm > b.pm ? 1 : 0)
    || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)
    || (noSrc(a.row) < noSrc(b.row) ? -1 : 1)
  );
  for (const [id, list] of byId) {
    const ordered = [...list].sort(claimOrder);
    winner.set(id, ordered[0]);
    if (new Set(list.map((c) => c.pm)).size > 1) {
      loserSources.set(id, new Set(ordered.slice(1).map((c) => c.src)));
      // Sorted for order-independent messages (same result, any file order).
      const parties = [...new Set(list.map((c) => c.pm))].sort().join('、');
      const w = ordered[0];
      const loserPMs = [...new Set(ordered.slice(1).map((c) => c.pm))].sort().join('、');
      warnings.push({
        file: '合併', sheet: 'Projects', row: 0, column: 'ProjectID', severity: 'warning',
        message: `專案 ${id} 在 ${parties} 間重複，保留更新較新的 ${w.pm}（${w.row.LastUpdated || '無更新日期'}）整組資料（含挑戰/里程碑/投入明細）；捨棄 ${loserPMs} 的同專案列與明細`,
      });
    }
  }
  // 3. Final projects: base survivors + winning incoming claims.
  const finalProjects = [];
  for (const p of base.projects || []) {
    const w = winner.get(p.ProjectID);
    if (w && w.src === 'base') finalProjects.push(p);
  }
  for (const c of claims) {
    if (winner.get(c.row.ProjectID) === c) finalProjects.push(c.row);
  }
  const finalIds = new Set(finalProjects.map((p) => p.ProjectID));
  // 4. Details: base rows survive only with a base-won project; incoming rows
  // survive unless their own source lost the conflict for that ID. Unknown
  // IDs are left for the single sweep below (errors with file/row).
  const ds = { projects: finalProjects, challenges: [], milestones: [], allocation: [] };
  const basePmap = projectMap(base);
  for (const k of DETAIL_KEYS) {
    const rows = [];
    for (const r of base[k] || []) {
      const bp = basePmap.get(r.ProjectID);
      if (bp && incomingPMs.has(bp.PM)) continue; // replaced PM group: dropped
      const w = winner.get(r.ProjectID);
      if (!w) rows.push(r); // no surviving project anywhere: sweep reports it
      else if (w.src === 'base') rows.push(r);
      // else: lost conflict — whole group already dropped, warning covers it
    }
    for (const r of incomingDetails[k]) {
      if (!finalIds.has(r.ProjectID)) { rows.push(r); continue; } // sweep reports
      const ls = loserSources.get(r.ProjectID);
      if (!ls || ls.size === 0) { rows.push(r); continue; }
      // Loser judgment by unique source id, never by bare file name.
      const sk = r._src?.src ?? (r._src?.file ? 'file:' + r._src.file : null);
      if (!sk || !ls.has(sk)) rows.push(r); // winner side (or sourceless): keep
      // else: loser side's own detail rows are dropped silently here —
      // the conflict warning above already names the discarded side.
    }
    ds[k] = rows;
  }
  pushMemberWarnings(ds, warnings);
  // 5. One orphan sweep over the final set.
  const errors = sweepOrphans(ds);
  return { dataset: ds, warnings, errors };
}

export function memberKey(name) {
  return normMember(name);
}
