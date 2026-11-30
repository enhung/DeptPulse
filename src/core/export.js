// Export: flagged-items CSV with formula-injection protection. Pure.
import { isOverdue, memberLoads, getToday } from './metrics.js';

export function escapeCell(v) {
  const s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
  return s;
}

function csvRow(cells) {
  return cells.map((c) => {
    const s = escapeCell(c);
    if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }).join(',');
}

export function flaggedItems(dataset, opts = {}) {
  const today = getToday(opts);
  const items = [];
  const pmByProject = new Map(dataset.projects.map((p) => [p.ProjectID, p.PM]));
  const nameByProject = new Map(dataset.projects.map((p) => [p.ProjectID, p.ProjectName]));
  for (const p of dataset.projects) {
    if (p.Status === 'R' || p.Status === 'Y') {
      items.push({
        Type: p.Status === 'R' ? '紅燈專案' : '黃燈專案',
        PM: p.PM, ProjectID: p.ProjectID,
        Item: p.ProjectName, 'Status/Value': p.Status,
        Date: p.EndDate || '', Detail: p.StatusReason || '',
      });
    }
  }
  for (const m of dataset.milestones) {
    if (m.Status === 'Done') continue;
    if (isOverdue(m, today)) {
      items.push({
        Type: '逾期里程碑', PM: pmByProject.get(m.ProjectID) || '', ProjectID: m.ProjectID,
        Item: m.Milestone, 'Status/Value': m.Status, Date: m.DueDate || '', Detail: nameByProject.get(m.ProjectID) || '',
      });
    } else if (m.Status === 'At risk') {
      items.push({
        Type: '有風險里程碑', PM: pmByProject.get(m.ProjectID) || '', ProjectID: m.ProjectID,
        Item: m.Milestone, 'Status/Value': m.Status, Date: m.DueDate || '', Detail: nameByProject.get(m.ProjectID) || '',
      });
    }
  }
  for (const c of dataset.challenges) {
    if (c.Status !== 'Closed' && c.Impact === 'High') {
      items.push({
        Type: '高影響挑戰', PM: pmByProject.get(c.ProjectID) || '', ProjectID: c.ProjectID,
        Item: c.Challenge, 'Status/Value': c.Impact, Date: c.DueDate || '', Detail: c.Ask || '',
      });
    }
  }
  for (const l of memberLoads(dataset, opts)) {
    if (l.band === 'red' || l.band === 'under') {
      items.push({
        Type: l.band === 'red' ? '超載成員' : '低度使用成員', PM: '', ProjectID: l.parts.map((p) => p.project).join(';'),
        Item: l.member, 'Status/Value': `${l.utilization}%`, Date: '', Detail: l.parts.map((p) => `${p.project} ${p.allocation}%`).join('; '),
      });
    }
  }
  return items;
}

export function flaggedItemsCSV(dataset, opts = {}) {
  const header = ['Type', 'PM', 'ProjectID', 'Item', 'Status/Value', 'Date', 'Detail'];
  const lines = [csvRow(header)];
  for (const it of flaggedItems(dataset, opts)) {
    lines.push(csvRow(header.map((h) => it[h] ?? '')));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function issuesCSV(issues) {
  const header = ['file', 'sheet', 'row', 'column', 'severity', 'message'];
  const lines = [csvRow(header)];
  for (const i of issues) lines.push(csvRow([i.file, i.sheet, i.row, i.column, i.severity, i.message]));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
