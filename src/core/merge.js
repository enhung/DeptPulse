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
// datasets (details are attributed via the union project map, or the
// optional PM column on Allocation rows for cross-PM conflicts), (2)
// replaces each touched PM exactly once and REPORTS what that replacement
// removed (nothing is ever silently deleted), (3) resolves ProjectID
// contests once — cross-PM or same-PM versions — so the winner's whole
// group survives and loser-side details are excluded, or, when a detail
// row cannot be attributed (no PM label, non-claiming file), kept with an
// explicit warning and de-duplicated per natural key (a member's 60% must
// never sum into a phantom 120%), (4) runs one orphan sweep.
// fileResults: [{ name, dataset }]. Returns { dataset, warnings, errors }.
export function mergeBatch(base, fileResults, opts = {}) {
  const warnings = [];
  void opts;
  const DETAIL_KEYS = ['challenges', 'milestones', 'allocation'];
  const SHEET_ZH = { challenges: '挑戰', milestones: '里程碑', allocation: '投入' };
  const NATURAL_KEY = {
    allocation: (r) => `alloc:${memberKey(r.Member)}`,
    challenges: (r) => `chal:${String(r.Challenge ?? '').trim().toLowerCase()}`,
    milestones: (r) => `mile:${String(r.Milestone ?? '').trim().toLowerCase()}|${r.DueDate ?? ''}`,
  };
  const NATURAL_DESC = {
    allocation: (r) => `成員 ${r.Member}`,
    challenges: (r) => `「${r.Challenge}」`,
    milestones: (r) => `「${r.Milestone}（${r.DueDate ?? '無日期'}）」`,
  };
  const noSrc = (row) => JSON.stringify(row, (k, v) => (k === '_src' ? undefined : v));
  const srcLabel = (r) => r?._src?.file ?? '未知檔案';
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
      claims.push({ row: p, pm: p.PM, lu: p.LastUpdated || '', src: p._src?.src ?? ('file:' + fr.name), file: fr.name, label: p._src?.file ?? fr.name });
    }
    for (const k of DETAIL_KEYS) for (const r of ds[k] || []) incomingDetails[k].push(r);
  }
  const incomingPMs = new Set(claims.map((c) => c.pm));
  // 1b. Same-named files in one batch: say so (once per name), so an
  // accidental double-pick is visible and the 第N個檔案 labels make sense.
  const nameCounts = new Map();
  for (const fr of fileResults) nameCounts.set(fr.name, (nameCounts.get(fr.name) || 0) + 1);
  for (const [name, n] of [...nameCounts].filter(([, n]) => n > 1).sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    warnings.push({
      file: '合併', sheet: '', row: 0, column: '', severity: 'warning',
      message: `批次中有 ${n} 個同名檔案「${name}」：已依來源分開處理（報告以「第N個檔案」區分），不會互相覆蓋`,
    });
  }
  // 2. Winner per ProjectID among base claims (non-replaced PMs only) and
  // incoming claims. Multi-claim ids are contests (cross-PM conflict or
  // same-PM versions): later date wins, losers lose their rows AND their
  // own-file details; both cases warn (same-PM versions used to be silent).
  const byId = new Map();
  const addClaim = (id, c) => { if (!byId.has(id)) byId.set(id, []); byId.get(id).push(c); };
  for (const p of base.projects || []) {
    if (incomingPMs.has(p.PM)) continue; // replaced: claim vanishes with the group
    addClaim(p.ProjectID, { row: p, pm: p.PM, lu: p.LastUpdated || '', src: 'base', file: '', label: '既有資料' });
  }
  for (const c of claims) addClaim(c.row.ProjectID, c);
  const winner = new Map(); // id -> winning claim object
  const loserSources = new Map(); // id -> Set(src), every contest's losers
  const claimSrcsById = new Map(); // id -> Set(all claim srcs)
  // Total order independent of file processing order: later date first, then
  // PM / file / row content. Batch indices are deliberately NOT used here.
  const claimOrder = (a, b) => (
    (b.lu < a.lu ? -1 : b.lu > a.lu ? 1 : 0)
    || (a.pm < b.pm ? -1 : a.pm > b.pm ? 1 : 0)
    || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)
    || (noSrc(a.row) < noSrc(b.row) ? -1 : 1)
  );
  for (const [id, list] of byId) {
    claimSrcsById.set(id, new Set(list.map((c) => c.src)));
    const ordered = [...list].sort(claimOrder);
    winner.set(id, ordered[0]);
    if (list.length < 2) continue;
    const losers = ordered.slice(1);
    loserSources.set(id, new Set(losers.map((c) => c.src)));
    const pmSet = new Set(list.map((c) => c.pm));
    if (pmSet.size > 1) {
      // Sorted for order-independent messages (same result, any file order).
      const parties = [...pmSet].sort().join('、');
      const w = ordered[0];
      const loserPMs = [...new Set(losers.map((c) => c.pm))].sort().join('、');
      warnings.push({
        file: '合併', sheet: 'Projects', row: 0, column: 'ProjectID', severity: 'warning',
        message: `專案 ${id} 在 ${parties} 間重複，保留更新較新的 ${w.pm}（${w.row.LastUpdated || '無更新日期'}）整組資料（含挑戰/里程碑/投入明細）；捨棄 ${loserPMs} 的同專案列與明細`,
      });
    } else {
      const w = ordered[0];
      const pm = w.pm;
      const files = [...new Set(ordered.map((c) => c.label || c.file))].sort().join('、');
      const wLabel = w.label || w.file;
      warnings.push({
        file: '合併', sheet: 'Projects', row: 0, column: 'ProjectID', severity: 'warning',
        message: `專案 ${id} 在 PM ${pm} 的多個檔案間重複（${files}）：視為新舊版本，保留較新的 ${wLabel}（${w.lu || '無更新日期'}）整組資料；較舊檔案對此專案的明細一併捨棄，請確認版本`,
      });
    }
  }
  // 2b. PM-replacement report: base rows removed because their PM was
  // replaced by this import are listed per PM — never silently deleted.
  const incomingIdsByPM = new Map(); // pm -> Set(id)
  for (const c of claims) {
    if (!incomingIdsByPM.has(c.pm)) incomingIdsByPM.set(c.pm, new Set());
    incomingIdsByPM.get(c.pm).add(c.row.ProjectID);
  }
  const replaceDrops = new Map(); // pm -> { updated:[], removed:[], details:{k:count} }
  const dropOf = (pm) => {
    if (!replaceDrops.has(pm)) {
      replaceDrops.set(pm, { updated: [], removed: [], details: { challenges: 0, milestones: 0, allocation: 0 } });
    }
    return replaceDrops.get(pm);
  };
  for (const p of base.projects || []) {
    if (!incomingPMs.has(p.PM)) continue;
    const d = dropOf(p.PM);
    const incomingIds = incomingIdsByPM.get(p.PM) ?? new Set();
    (incomingIds.has(p.ProjectID) ? d.updated : d.removed).push(p.ProjectID);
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
  // 4. Details: for a contested id (cross-PM conflict or same-PM versions) all
  // rows claiming a SURVIVING side go into one pool and are de-duplicated per
  // natural key — the existing winner's rows, rows labeled with the winner
  // PM, and the winner's own files rank above rows we cannot attribute, so
  // an unlabeled loser-side row can never double an existing winner row into
  // a phantom 120% (Margaret R1). The loser side's rows are excluded up
  // front. Uncontested ids keep the plain append flow. Unknown IDs are left
  // for the single sweep below (errors with file/row).
  const ds = { projects: finalProjects, challenges: [], milestones: [], allocation: [] };
  const basePmap = projectMap(base);
  const unattributedNote = new Map(); // id -> Set(label)
  const noteOf = (id, label) => {
    if (!unattributedNote.has(id)) unattributedNote.set(id, new Set());
    unattributedNote.get(id).add(label);
  };
  // tiers: 1 = 既有勝方資料, 2 = 標記勝方 PM, 3 = 勝方自己的檔案, 4 = 無法歸屬
  const descOf = (e) => (e.base ? '既有資料' : `${srcLabel(e.row)} 第${e.row._src?.row ?? '?'}列`);
  for (const k of DETAIL_KEYS) {
    const rows = [];
    const pool = []; // { row, base, tier } — winner-side rows for contested ids
    for (const r of base[k] || []) {
      const bp = basePmap.get(r.ProjectID);
      if (bp && incomingPMs.has(bp.PM)) { dropOf(bp.PM).details[k]++; continue; } // replaced PM group: dropped, reported above
      const w = winner.get(r.ProjectID);
      if (!w) { rows.push(r); continue; } // no surviving project anywhere: sweep reports it
      if (w.src !== 'base') continue; // lost the contest — warning covers it
      const list = byId.get(r.ProjectID);
      if (list && list.length > 1) pool.push({ row: r, base: true, tier: 1 }); // 既有勝方資料：與新匯入的同鍵列一起比對
      else rows.push(r); // uncontested id: keep as-is
    }
    for (const r of incomingDetails[k]) {
      if (!finalIds.has(r.ProjectID)) { rows.push(r); continue; } // sweep reports
      const list = byId.get(r.ProjectID);
      if (!list || list.length < 2) { rows.push(r); continue; } // uncontested id: keep
      const w = winner.get(r.ProjectID);
      // (1) First exclude loser versions: if the row's own file declared this project and
      // that declaration lost the contest (self-contained workbook), the whole file belongs to the
      // loser version — even if the row is labeled with the winner PM, it is excluded here;
      // the project and its details must come from the same winning version.
      const ls = loserSources.get(r.ProjectID);
      const sk = r._src?.src ?? (r._src?.file ? 'file:' + r._src.file : null);
      if (ls && sk && ls.has(sk)) continue; // loser version's own details: dropped, contest warning covers it
      // (2) Then use the PM label (Allocation optional column) to determine cross-PM attribution.
      if (k === 'allocation' && r.PM) {
        const parties = new Set(list.map((c) => c.pm));
        if (parties.size > 1) {
          if (parties.has(r.PM) && r.PM !== w.pm) continue; // Loser-side label: whole group discarded, conflict warning already documented
          if (r.PM !== w.pm) {
            pool.push({ row: r, base: false, tier: 4 });
            noteOf(r.ProjectID, `${srcLabel(r)}（標記 PM：${r.PM}，不屬於衝突雙方）`);
            continue;
          }
          pool.push({ row: r, base: false, tier: 2 }); // 勝方標記：可歸屬
          continue;
        }
        // 同 PM 新舊版本：標記無法分辨版本，走下方來源判定＋去重。
      }
      // (3) 勝方來源檔（自含式活頁簿）與無法歸屬的明細檔。
      const srcs = claimSrcsById.get(r.ProjectID);
      if (srcs && srcs.size > 1 && (!sk || !srcs.has(sk))) {
        pool.push({ row: r, base: false, tier: 4 }); // 無法歸屬：去重後至多保留一筆，報告點名
        noteOf(r.ProjectID, srcLabel(r));
        continue;
      }
      pool.push({ row: r, base: false, tier: 3 }); // winner side (its own file claimed the id)
    }
    if (pool.length > 0) {
      const groups = new Map(); // pid::naturalKey -> pool entries
      for (const e of pool) {
        const key = `${e.row.ProjectID}::${NATURAL_KEY[k](e.row)}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(e);
      }
      for (const [, g] of [...groups].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        // Deterministic, order-independent pick: confirmable-winner rows first
        // (tier), then row CONTENT — never the file label (同名檔案的「第N個」
        // 標籤隨選取順序改變，用它排序會讓結果隨順序翻轉) or batch index.
        const sorted = [...g].sort((a, b) =>
          (a.tier - b.tier)
          || noSrc(a.row).localeCompare(noSrc(b.row)));
        const kept = sorted[0];
        rows.push(kept.row);
        if (g.length > 1) {
          const others = sorted.slice(1).map(descOf).sort().join('、');
          warnings.push({
            file: '合併', sheet: k === 'allocation' ? 'Allocation' : k === 'challenges' ? 'Challenges' : 'Milestones',
            row: kept.row._src?.row ?? 0, column: '', severity: 'warning',
            message: `專案 ${kept.row.ProjectID} 的${SHEET_ZH[k]}${NATURAL_DESC[k](kept.row)}重複：已保留 1 筆（${descOf(kept)}），捨棄 ${others}；無法判定版本時固定保留內容排序較前的一筆（與檔案選取順序無關），請確認保留的版本正確`,
          });
        }
      }
    }
    ds[k] = rows;
  }
  // 4b. One note per contested id that saw rows we could not attribute (no
  // PM label + non-claiming file, or a PM label outside the contest): they
  // were de-duplicated against the winner side (kept at most one per key,
  // dropped when a confirmable-winner row wins) — the report names every
  // such file so the user can verify the outcome.
  for (const [id, files] of [...unattributedNote].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const list = [...files].sort().join('、');
    const w = winner.get(id);
    const pmSet = new Set(byId.get(id).map((c) => c.pm));
    const msg = pmSet.size > 1
      ? `專案 ${id} 在多方間重複（保留 ${w.pm} 的整組資料）。以下明細無法自動判定歸屬（未隨附專案表且無 PM 標記，或 PM 標記不屬於衝突雙方），已與勝方資料去重、至多保留一筆：${list}。請確認屬於勝方 ${w.pm}；若屬於敗方請從檔案移除後重新匯入`
      : `專案 ${id} 在 PM ${w.pm} 的多個檔案間有新舊版本（保留較新的 ${w.label || w.file}）。以下未隨附專案表的明細檔也引用了 ${id}，已去除重複、至多保留一筆：${list}。若屬於較舊版本請移除後重新匯入`;
    warnings.push({ file: '合併', sheet: '', row: 0, column: '', severity: 'warning', message: msg });
  }
  // 2c. Replacement summaries (after details counting): per replaced PM.
  for (const [pm, d] of [...replaceDrops].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const droppedDetails = d.details.challenges + d.details.milestones + d.details.allocation;
    if (d.updated.length === 0 && d.removed.length === 0 && droppedDetails === 0) continue;
    const parts = [];
    if (d.updated.length) parts.push(`更新 ${d.updated.length} 筆（${d.updated.slice(0, 10).join('、')}${d.updated.length > 10 ? '…' : ''}）`);
    if (d.removed.length) parts.push(`移除 ${d.removed.length} 筆未再出現的專案（${d.removed.slice(0, 10).join('、')}${d.removed.length > 10 ? '…' : ''}）`);
    if (droppedDetails) parts.push(`移除其明細 ${droppedDetails} 筆（挑戰 ${d.details.challenges}、里程碑 ${d.details.milestones}、投入 ${d.details.allocation}）`);
    warnings.push({
      file: '合併', sheet: 'Projects', row: 0, column: 'PM', severity: 'warning',
      message: `已取代 PM ${pm} 的既有資料：${parts.join('，')}。若非刻意取代，請還原檔案後重新匯入`,
    });
  }
  pushMemberWarnings(ds, warnings);
  // 5. One orphan sweep over the final set.
  const errors = sweepOrphans(ds);
  // Order-independent warning list (identical output for any file order).
  warnings.sort((a, b) => (a.message < b.message ? -1 : a.message > b.message ? 1 : 0));
  return { dataset: ds, warnings, errors };
}

export function memberKey(name) {
  return normMember(name);
}
