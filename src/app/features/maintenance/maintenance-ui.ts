import { MaintenanceError, MaintenanceRecord, MaintenanceSnapshot } from './maintenance.model';
export function errorKeys(error: unknown): string[] {
  if (!(error instanceof MaintenanceError)) return ['query'];
  return error.kind === 'validation' && error.details.length ? error.details.map(k => k === 'parts' ? 'partsInvalid' : k === 'repairers' ? 'repairersInvalid' : k) : [error.kind];
}
export function repairerNames(r: MaintenanceSnapshot): string { return r.repairers.map(x => x.name).join(' / '); }
export function partNames(r: MaintenanceSnapshot): string { return r.spareParts.map(p => p.name + ' × ' + p.quantity + ' ' + p.unit).join(' / '); }
export function changedFields(before: MaintenanceSnapshot | null, after: MaintenanceSnapshot): string[] {
  if (!before) return ['created'];
  return (['lineId','machineId','productionDate','shiftId','sessionId','faultDescription','faultCategory','reportedAt','startedAt','endedAt','diagnosis','correctiveAction','status','notes','repairers','spareParts'] as const)
    .filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(key => ({ lineId: 'line', machineId: 'machine', shiftId: 'shift', sessionId: 'session', spareParts: 'parts' } as Record<string,string>)[key] ?? key);
}
export function repairerUsage(rows: MaintenanceRecord[]): { key: string; name: string; kind: string; records: number }[] {
  const result = new Map<string, {key:string;name:string;kind:string;records:number}>();
  for (const r of rows) for (const p of r.repairers) {
    const key = p.kind === 'user' ? 'u:' + p.userId : 'e:' + p.name.trim().toLocaleLowerCase();
    const entry = result.get(key) ?? { key, name: p.name, kind: p.kind, records: 0 };
    entry.records++; result.set(key, entry);
  }
  return [...result.values()];
}
