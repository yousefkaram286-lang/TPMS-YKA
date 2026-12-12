import { inject, InjectionToken } from '@angular/core';
import { SupabaseService } from '../../core/services/supabase.service';
import { MaintenanceDraft, MaintenanceError, MaintenanceFilter, MaintenanceRecord, MaintenanceSnapshot } from './maintenance.model';
import { maintenanceDraft, repairMinutes, validateMaintenanceFilter } from './maintenance.util';

export interface MaintenanceRepository {
  list(filter: MaintenanceFilter): Promise<MaintenanceRecord[]>;
  get(id: string): Promise<MaintenanceRecord | null>;
  save(record: MaintenanceSnapshot, expectedVersion: number | null, actor: { id: string; name: string }): Promise<MaintenanceRecord>;
}
export function maintenanceFailure(error: any): MaintenanceError {
  if (error instanceof MaintenanceError) return error;
  if (error?.code === '42501' || error?.status === 401 || error?.status === 403) return new MaintenanceError('permission');
  if (['42P01', 'PGRST205', 'PGRST204', '42703'].includes(error?.code)) return new MaintenanceError('setup');
  if (['23503', '23514'].includes(error?.code)) return new MaintenanceError('validation', ['referenceChanged']);
  if (error?.code === 'PGRST116' || error?.code === '23505') return new MaintenanceError('conflict');
  return new MaintenanceError('query');
}
function decodeSnapshot(row: any): MaintenanceSnapshot {
  if (!Array.isArray(row.repairers) || !Array.isArray(row.spare_parts)) throw new MaintenanceError('query');
  return {
    id: row.id, lineId: row.line_id, lineName: row.line_name_snapshot, machineId: row.machine_id,
    machineName: row.machine_name_snapshot, productionDate: row.production_date, shiftId: row.shift_id,
    shiftName: row.shift_name_snapshot, sessionId: row.session_id, faultDescription: row.fault_description,
    faultCategory: row.fault_category, reportedAt: row.reported_at, startedAt: row.started_at,
    endedAt: row.ended_at, repairDurationMinutes: repairMinutes(row.started_at, row.ended_at),
    diagnosis: row.diagnosis, correctiveAction: row.corrective_action, status: row.status, notes: row.notes,
    repairers: structuredClone(row.repairers), spareParts: structuredClone(row.spare_parts)
  };
}
export function decodeMaintenance(row: any): MaintenanceRecord {
  if (!row || !Number.isInteger(row.version) || !Array.isArray(row.history)) throw new MaintenanceError('query');
  return { ...decodeSnapshot(row), version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
    history: row.history.map((h: any) => ({ version: h.version, changedAt: h.changedAt,
      actorId: h.actorId, actorName: h.actorName, before: h.before ? decodeSnapshot(h.before) : null,
      after: decodeSnapshot(h.after) })) };
}
export function encodeMaintenance(input: MaintenanceDraft): Record<string, unknown> {
  const d = maintenanceDraft(input);
  return { id: d.id, line_id: d.lineId, machine_id: d.machineId, production_date: d.productionDate,
    shift_id: d.shiftId, session_id: d.sessionId, fault_description: d.faultDescription,
    fault_category: d.faultCategory, reported_at: d.reportedAt, started_at: d.startedAt,
    ended_at: d.endedAt, diagnosis: d.diagnosis, corrective_action: d.correctiveAction,
    status: d.status, notes: d.notes, repairers: d.repairers, spare_parts: d.spareParts };
}
export class SupabaseMaintenanceRepository implements MaintenanceRepository {
  constructor(private readonly client: any) {}
  async list(filter: MaintenanceFilter): Promise<MaintenanceRecord[]> {
    validateMaintenanceFilter(filter);
    const rows: any[] = [], seen = new Set<string>();
    let expected: number | null = null;
    for (let page = 0; page < 100; page++) {
      let q = this.client.from('maintenance_records').select('*', { count: 'exact' });
      if (filter.from) q = q.gte('production_date', filter.from);
      if (filter.to) q = q.lte('production_date', filter.to);
      for (const [key, column] of [['lineId', 'line_id'], ['shiftId', 'shift_id'], ['sessionId', 'session_id'], ['machineId', 'machine_id'], ['status', 'status']] as const) if (filter[key]) q = q.eq(column, filter[key]);
      const result = await q.order('id', { ascending: true }).range(page * 500, page * 500 + 499);
      if (result.error) throw maintenanceFailure(result.error);
      if (!Number.isInteger(result.count) || result.count < 0) throw new MaintenanceError('query');
      const count: number = result.count;
      if (expected === null) expected = count;
      if (expected !== count || expected > 50000) throw new MaintenanceError('query');
      for (const row of result.data ?? []) {
        if (seen.has(row.id)) throw new MaintenanceError('query');
        seen.add(row.id); rows.push(row);
      }
      if (rows.length === expected) return rows.map(decodeMaintenance);
      if (!result.data?.length || rows.length > expected) throw new MaintenanceError('query');
    }
    throw new MaintenanceError('query');
  }
  async get(id: string): Promise<MaintenanceRecord | null> {
    const { data, error } = await this.client.from('maintenance_records').select('*').eq('id', id).maybeSingle();
    if (error) throw maintenanceFailure(error);
    return data ? decodeMaintenance(data) : null;
  }
  async save(record: MaintenanceSnapshot, expectedVersion: number | null, _actor: { id: string; name: string }): Promise<MaintenanceRecord> {
    const payload = encodeMaintenance(record);
    let q = this.client.from('maintenance_records');
    q = expectedVersion === null ? q.insert(payload) : q.update(payload).eq('id', record.id).eq('version', expectedVersion);
    const { data, error } = await q.select('*').single();
    if (error) {
      // An identical retried create returns its existing row. A different payload
      // never overwrites it, and stale updates never silently become creates.
      if (expectedVersion === null && error.code === '23505') {
        const existing = await this.get(record.id);
        const canonical = (d: MaintenanceDraft) => {
          const value = encodeMaintenance(d);
          for (const key of ['reported_at', 'started_at', 'ended_at']) if (typeof value[key] === 'string') value[key] = new Date(value[key] as string).toISOString();
          return JSON.stringify(value);
        };
        if (existing && canonical(existing) === canonical(record)) return existing;
      }
      throw maintenanceFailure(error);
    }
    return decodeMaintenance(data);
  }
}
export const MAINTENANCE_REPOSITORY = new InjectionToken<MaintenanceRepository>('MaintenanceRepository', {
  providedIn: 'root', factory: () => new SupabaseMaintenanceRepository(inject(SupabaseService).client)
});
