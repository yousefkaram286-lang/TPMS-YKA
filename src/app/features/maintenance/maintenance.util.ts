import { MaintenanceDraft, MaintenanceError, MaintenanceFilter, MaintenanceHistoryEntry, MaintenanceRecord, MaintenanceReferences, MaintenanceSnapshot, MAINTENANCE_STATUSES } from './maintenance.model';

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
export function timestampMillis(value: string | null): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !isCalendarDate(value.slice(0, 10))) return null;
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : null;
}
export function repairMinutes(start: string | null, end: string | null): number | null {
  const a = timestampMillis(start), b = timestampMillis(end);
  return a === null || b === null || b < a ? null : (b - a) / 60000;
}
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value) || !isCalendarDate(value.slice(0, 10))) return null;
  const date = new Date(value);
  const [h, m] = value.slice(11).split(':').map(Number);
  return Number.isFinite(date.getTime()) && date.getHours() === h && date.getMinutes() === m ? date.toISOString() : null;
}
export function isoToLocalInput(value: string | null): string {
  if (!value || timestampMillis(value) === null) return '';
  const d = new Date(value), pad = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** A whitelist: extra client fields can never become prices, inventory writes or audit edits. */
export function maintenanceDraft(value: MaintenanceDraft): MaintenanceDraft {
  return {
    id: value.id, lineId: value.lineId, machineId: value.machineId || null,
    productionDate: value.productionDate, shiftId: value.shiftId, sessionId: value.sessionId || null,
    faultDescription: value.faultDescription.trim(), faultCategory: value.faultCategory.trim(),
    reportedAt: value.reportedAt, startedAt: value.startedAt || null, endedAt: value.endedAt || null,
    diagnosis: value.diagnosis.trim(), correctiveAction: value.correctiveAction.trim(),
    status: value.status, notes: value.notes.trim(),
    repairers: value.repairers.map(r => r.kind === 'user' ? { kind: 'user', userId: r.userId, name: r.name.trim() } : { kind: 'external', name: r.name.trim() }),
    spareParts: value.spareParts.map(p => ({ name: p.name.trim(), quantity: p.quantity, unit: p.unit.trim() }))
  };
}
export function validateMaintenance(d: MaintenanceDraft): string[] {
  const errors: string[] = [];
  if (!d.id || !d.lineId || !d.shiftId) errors.push('requiredReferences');
  if (!isCalendarDate(d.productionDate)) errors.push('productionDate');
  if (!d.faultDescription.trim() || !d.faultCategory.trim()) errors.push('faultRequired');
  if (d.faultDescription.length > 4000 || d.faultCategory.length > 120 || [d.diagnosis, d.correctiveAction, d.notes].some(v => v.length > 4000)) errors.push('textLimit');
  if (!MAINTENANCE_STATUSES.includes(d.status)) errors.push('status');
  if (timestampMillis(d.reportedAt) === null) errors.push('reportedAt');
  if (d.startedAt && timestampMillis(d.startedAt) === null) errors.push('startedAt');
  if (d.endedAt && timestampMillis(d.endedAt) === null) errors.push('endedAt');
  if (d.endedAt && (!d.startedAt || repairMinutes(d.startedAt, d.endedAt) === null)) errors.push('timeOrder');
  if (d.status === 'IN_PROGRESS' && !d.startedAt) errors.push('startRequired');
  if (d.status === 'COMPLETED' && (!d.startedAt || !d.endedAt)) errors.push('completionTimes');
  if (!Array.isArray(d.repairers) || d.repairers.length > 100) errors.push('repairers');
  else {
    const keys = new Set<string>();
    for (const r of d.repairers) {
      const key = r.kind === 'user' ? 'u:' + r.userId : 'e:' + r.name.trim().toLocaleLowerCase();
      if (!r.name.trim() || r.name.length > 200 || (r.kind === 'user' && !r.userId) || !['user', 'external'].includes(r.kind) || keys.has(key)) errors.push('repairers');
      keys.add(key);
    }
  }
  if (!Array.isArray(d.spareParts) || d.spareParts.length > 100 || d.spareParts.some(p => !p.name.trim() || p.name.length > 200 || !p.unit.trim() || p.unit.length > 40 || !Number.isFinite(p.quantity) || p.quantity <= 0)) errors.push('parts');
  return [...new Set(errors)];
}
export function validateReferences(d: MaintenanceDraft, refs: MaintenanceReferences, previous?: MaintenanceRecord): void {
  const existing = (collection: { id: string; active: boolean }[], id: string | null, oldId?: string | null) => !id || collection.some(x => x.id === id && (x.active || oldId === id));
  if (!existing(refs.lines, d.lineId, previous?.lineId) || !existing(refs.shifts, d.shiftId, previous?.shiftId) || !existing(refs.machines, d.machineId, previous?.machineId)) throw new MaintenanceError('validation', ['inactiveReference']);
  if (d.machineId && !(previous?.machineId === d.machineId && previous?.lineId === d.lineId) && !refs.machines.some(m => m.id === d.machineId && m.lineId === d.lineId)) throw new MaintenanceError('validation', ['machineMismatch']);
  const historicalSessionLink = previous?.sessionId === d.sessionId && previous?.lineId === d.lineId
    && previous?.shiftId === d.shiftId && previous?.productionDate === d.productionDate;
  if (d.sessionId && !historicalSessionLink && !refs.sessions.some(s => s.id === d.sessionId && s.lineId === d.lineId && s.shiftId === d.shiftId && s.date.slice(0, 10) === d.productionDate)) throw new MaintenanceError('validation', ['sessionMismatch']);
  for (const r of d.repairers) if (r.kind === 'user') {
    const retained = previous?.repairers.some(old => old.kind === 'user' && old.userId === r.userId);
    if (!retained && !refs.users.some(u => u.id === r.userId && u.active)) throw new MaintenanceError('validation', ['repairerUnavailable']);
  }
}
export function filterMaintenance(rows: readonly MaintenanceRecord[], f: MaintenanceFilter): MaintenanceRecord[] {
  return rows.filter(r => (!f.from || r.productionDate >= f.from) && (!f.to || r.productionDate <= f.to)
    && (!f.lineId || r.lineId === f.lineId) && (!f.shiftId || r.shiftId === f.shiftId)
    && (!f.sessionId || r.sessionId === f.sessionId) && (!f.machineId || r.machineId === f.machineId)
    && (!f.status || r.status === f.status));
}
export function validateMaintenanceFilter(f: MaintenanceFilter): void {
  if ((f.from && !isCalendarDate(f.from)) || (f.to && !isCalendarDate(f.to)) || (f.from && f.to && f.from > f.to)) throw new MaintenanceError('validation', ['dateRange']);
}
/** Union of known intervals PER LINE, not a sum of fault durations or legacy DT. */
export function maintenanceCoverage(rows: readonly MaintenanceRecord[]): { knownMinutes: number | null; incomplete: number; intervals: number } {
  const byLine = new Map<string, [number, number][]>();
  let incomplete = 0, intervals = 0;
  for (const r of rows) {
    const start = timestampMillis(r.startedAt), end = timestampMillis(r.endedAt);
    if (start === null || end === null || end < start) { incomplete++; continue; }
    const list = byLine.get(r.lineId) ?? []; list.push([start, end]); byLine.set(r.lineId, list); intervals++;
  }
  let total = 0;
  for (const list of byLine.values()) {
    list.sort((a, b) => a[0] - b[0]); let a = list[0][0], b = list[0][1];
    for (const [start, end] of list.slice(1)) { if (start <= b) b = Math.max(b, end); else { total += b - a; a = start; b = end; } }
    total += b - a;
  }
  return { knownMinutes: intervals ? total / 60000 : rows.length ? null : 0, incomplete, intervals };
}
export function partUsage(rows: readonly MaintenanceRecord[]): { name: string; unit: string; quantity: number; records: number }[] {
  const parts = new Map<string, { name: string; unit: string; quantity: number; ids: Set<string> }>();
  for (const r of rows) for (const p of r.spareParts) {
    const key = JSON.stringify([p.name.trim().toLocaleLowerCase(), p.unit.trim().toLocaleLowerCase()]);
    const item = parts.get(key) ?? { name: p.name, unit: p.unit, quantity: 0, ids: new Set<string>() };
    item.quantity += p.quantity; item.ids.add(r.id); parts.set(key, item);
  }
  return [...parts.values()].map(p => ({ name: p.name, unit: p.unit, quantity: p.quantity, records: p.ids.size }));
}
export function snapshotOf(r: MaintenanceSnapshot): MaintenanceSnapshot {
  return structuredClone({ ...maintenanceDraft(r), lineName: r.lineName, machineName: r.machineName,
    shiftName: r.shiftName, repairDurationMinutes: repairMinutes(r.startedAt, r.endedAt) });
}
export function auditEntry(before: MaintenanceRecord | null, after: MaintenanceSnapshot, actor: { id: string; name: string }, at: string): MaintenanceHistoryEntry {
  return { version: (before?.version ?? 0) + 1, changedAt: at, actorId: actor.id, actorName: actor.name,
    before: before ? snapshotOf(before) : null, after: snapshotOf(after) };
}
