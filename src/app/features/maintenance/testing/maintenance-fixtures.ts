import { MaintenanceRecord, MaintenanceReferences, MaintenanceSnapshot } from '../maintenance.model';
import { auditEntry, repairMinutes } from '../maintenance.util';
import { getDefaultOperationalDate } from '../../../core/utils/date.util';
export function maintenanceFixture(overrides: Partial<MaintenanceSnapshot> = {}): MaintenanceRecord {
  const date = getDefaultOperationalDate();
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const snapshot: MaintenanceSnapshot = {
    id: '00000000-0000-4000-8000-000000000001', lineId: 'fixture-line-1', lineName: 'Fixture Line 1',
    machineId: null, machineName: null, productionDate: day, shiftId: 'fixture-shift', shiftName: 'Fixture Day',
    sessionId: 'fixture-session', faultDescription: 'Synthetic belt fault', faultCategory: 'Mechanical',
    reportedAt: day + 'T07:50:00.000Z', startedAt: day + 'T08:00:00.000Z', endedAt: day + 'T09:00:00.000Z',
    repairDurationMinutes: 60, diagnosis: 'Synthetic worn belt', correctiveAction: 'Synthetic belt replaced',
    status: 'COMPLETED', notes: 'Synthetic data only',
    repairers: [{ kind: 'user', userId: 'fixture-admin', name: 'Synthetic Administrator' }, { kind: 'external', name: 'Synthetic Technician' }],
    spareParts: [{ name: 'Synthetic belt', quantity: 1, unit: 'piece' }], ...overrides
  };
  snapshot.repairDurationMinutes = repairMinutes(snapshot.startedAt, snapshot.endedAt);
  return { ...snapshot, version: 1, createdAt: snapshot.reportedAt, updatedAt: snapshot.reportedAt,
    history: [auditEntry(null, snapshot, { id: 'fixture-admin', name: 'Synthetic Administrator' }, snapshot.reportedAt)] };
}
export function maintenanceFixtures(): MaintenanceRecord[] {
  const first = maintenanceFixture(), day = first.productionDate;
  return [first, maintenanceFixture({ id: '00000000-0000-4000-8000-000000000002',
    faultDescription: 'Synthetic sensor fault', faultCategory: 'Electrical',
    startedAt: day + 'T08:30:00.000Z', endedAt: day + 'T09:30:00.000Z', spareParts: [{ name: 'Synthetic sensor', quantity: 2, unit: 'piece' }] }),
    maintenanceFixture({ id: '00000000-0000-4000-8000-000000000003', lineId: 'fixture-line-2', lineName: 'Fixture Line 2',
      sessionId: null, faultDescription: 'Synthetic open request', status: 'OPEN', startedAt: null, endedAt: null, repairers: [], spareParts: [] })];
}
export function maintenanceReferences(): MaintenanceReferences {
  const r = maintenanceFixture();
  return { lines: [{ id: r.lineId, name: r.lineName, active: true }, { id: 'fixture-line-2', name: 'Fixture Line 2', active: true }],
    shifts: [{ id: r.shiftId, name: r.shiftName, active: true }], machines: [{ id: 'fixture-machine', name: 'Synthetic press', lineId: r.lineId, active: true }],
    sessions: [{ id: 'fixture-session', date: r.productionDate, lineId: r.lineId, shiftId: r.shiftId }],
    users: [{ id: 'fixture-admin', displayName: 'Synthetic Administrator', username: 'fixture-admin', active: true }] };
}
