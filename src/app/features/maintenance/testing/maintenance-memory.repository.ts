import { MaintenanceError, MaintenanceFilter, MaintenanceRecord, MaintenanceSnapshot } from '../maintenance.model';
import { MaintenanceRepository } from '../maintenance.repository';
import { auditEntry, filterMaintenance, maintenanceDraft, snapshotOf, validateMaintenance, validateMaintenanceFilter } from '../maintenance.util';

/** Synthetic-only adapter. Never instantiated by normal application providers. */
export class MaintenanceMemoryRepository implements MaintenanceRepository {
  private rows: MaintenanceRecord[];
  constructor(initial: MaintenanceRecord[] = [], private storage?: Pick<Storage, 'getItem' | 'setItem'>) {
    const saved = storage?.getItem('tpms_maintenance_fixture_v1');
    this.rows = saved ? JSON.parse(saved) : structuredClone(initial);
  }
  async list(filter: MaintenanceFilter): Promise<MaintenanceRecord[]> {
    validateMaintenanceFilter(filter);
    return structuredClone(filterMaintenance(this.rows, filter));
  }
  async get(id: string): Promise<MaintenanceRecord | null> {
    return structuredClone(this.rows.find(r => r.id === id) ?? null);
  }
  async save(input: MaintenanceSnapshot, expectedVersion: number | null, actor: { id: string; name: string }): Promise<MaintenanceRecord> {
    const errors = validateMaintenance(input);
    if (errors.length) throw new MaintenanceError('validation', errors);
    const before = this.rows.find(r => r.id === input.id) ?? null;
    if (before && expectedVersion === null && JSON.stringify(maintenanceDraft(before)) === JSON.stringify(maintenanceDraft(input))) return structuredClone(before);
    if ((before?.version ?? null) !== expectedVersion) throw new MaintenanceError('conflict');
    const at = new Date().toISOString(), snap = snapshotOf(input);
    const after: MaintenanceRecord = { ...snap, version: (before?.version ?? 0) + 1,
      createdAt: before?.createdAt ?? at, updatedAt: at,
      history: [...(before?.history ?? []), auditEntry(before, snap, actor, at)] };
    const next = this.rows.filter(r => r.id !== after.id).concat([after]);
    // Persist first: a refused storage write must not look like a successful save.
    this.storage?.setItem('tpms_maintenance_fixture_v1', JSON.stringify(next));
    this.rows = next;
    return structuredClone(after);
  }
}
