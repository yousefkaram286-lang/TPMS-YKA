export const MAINTENANCE_STATUSES = ['OPEN', 'IN_PROGRESS', 'COMPLETED'] as const;
export type MaintenanceStatus = typeof MAINTENANCE_STATUSES[number];
export type MaintenanceRepairer =
  | { kind: 'user'; userId: string; name: string }
  | { kind: 'external'; name: string };
export interface MaintenancePart { name: string; quantity: number; unit: string; }
export interface MaintenanceDraft {
  id: string;
  lineId: string;
  machineId: string | null;
  productionDate: string;
  shiftId: string;
  sessionId: string | null;
  faultDescription: string;
  faultCategory: string;
  reportedAt: string;
  startedAt: string | null;
  endedAt: string | null;
  diagnosis: string;
  correctiveAction: string;
  status: MaintenanceStatus;
  notes: string;
  repairers: MaintenanceRepairer[];
  spareParts: MaintenancePart[];
}
export interface MaintenanceSnapshot extends MaintenanceDraft {
  lineName: string;
  machineName: string | null;
  shiftName: string;
  repairDurationMinutes: number | null;
}
export interface MaintenanceHistoryEntry {
  version: number;
  changedAt: string;
  actorId: string;
  actorName: string;
  before: MaintenanceSnapshot | null;
  after: MaintenanceSnapshot;
}
export interface MaintenanceRecord extends MaintenanceSnapshot {
  version: number;
  createdAt: string;
  updatedAt: string;
  history: MaintenanceHistoryEntry[];
}
export interface MaintenanceFilter {
  from?: string;
  to?: string;
  lineId?: string;
  shiftId?: string;
  sessionId?: string;
  machineId?: string;
  status?: MaintenanceStatus | '';
}
export interface MaintenanceReferences {
  lines: { id: string; name: string; active: boolean }[];
  machines: { id: string; name: string; lineId: string; active: boolean }[];
  shifts: { id: string; name: string; active: boolean }[];
  sessions: { id: string; date: string; lineId: string; shiftId: string }[];
  users: { id: string; displayName: string; username: string; active: boolean }[];
}
export type MaintenanceErrorKind = 'permission' | 'validation' | 'conflict' | 'setup' | 'query';
export class MaintenanceError extends Error {
  constructor(readonly kind: MaintenanceErrorKind, readonly details: string[] = []) {
    super('Maintenance ' + kind + (details.length ? ': ' + details.join(', ') : ''));
  }
}
