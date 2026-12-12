import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { LineService } from '../../core/services/line.service';
import { MachineService } from '../../core/services/machine.service';
import { ShiftService } from '../../core/services/shift.service';
import { ProductionSessionService } from '../../core/services/production-session.service';
import { UserManagementService } from '../../core/services/user-management.service';
import { MaintenanceDraft, MaintenanceError, MaintenanceFilter, MaintenanceRecord, MaintenanceReferences, MaintenanceSnapshot } from './maintenance.model';
import { MAINTENANCE_REPOSITORY, maintenanceFailure } from './maintenance.repository';
import { maintenanceDraft, repairMinutes, validateMaintenance, validateMaintenanceFilter, validateReferences } from './maintenance.util';

@Injectable({ providedIn: 'root' })
export class MaintenanceService {
  private readonly repository = inject(MAINTENANCE_REPOSITORY);
  private readonly permission = inject(PermissionService);
  private readonly auth = inject(AuthService);
  private readonly lines = inject(LineService);
  private readonly machines = inject(MachineService);
  private readonly shifts = inject(ShiftService);
  private readonly sessions = inject(ProductionSessionService);
  private readonly users = inject(UserManagementService);
  get viewerId(): string { return this.auth.currentUser()?.id ?? 'signed-out'; }
  private readonly pending = new Map<string, { signature: string; task: Promise<MaintenanceRecord> }>();
  private assert(permission: 'maintenance:view' | 'maintenance:create' | 'maintenance:edit'): void {
    if (!this.permission.can(permission)) throw new MaintenanceError('permission');
  }
  async list(filter: MaintenanceFilter): Promise<MaintenanceRecord[]> {
    this.assert('maintenance:view'); validateMaintenanceFilter(filter);
    try { return await this.repository.list(filter); } catch (error) { throw maintenanceFailure(error); }
  }
  async get(id: string): Promise<MaintenanceRecord | null> {
    this.assert('maintenance:view');
    try { return await this.repository.get(id); } catch (error) { throw maintenanceFailure(error); }
  }
  async references(from: string, to: string): Promise<MaintenanceReferences> {
    this.assert('maintenance:view');
    const [lines, machines, shifts, sessions, users] = await Promise.all([
      firstValueFrom(this.lines.getAll()), firstValueFrom(this.machines.getAll()), firstValueFrom(this.shifts.getAll()),
      firstValueFrom(this.sessions.getAll({ startDate: from, endDate: to })),
      this.permission.can('maintenance:create') || this.permission.can('maintenance:edit') ? this.users.listUsers() : Promise.resolve([])
    ]);
    return { lines, machines, shifts, sessions, users };
  }
  async save(input: MaintenanceDraft, expectedVersion: number | null, refs: MaintenanceReferences): Promise<MaintenanceRecord> {
    this.assert(expectedVersion === null ? 'maintenance:create' : 'maintenance:edit');
    const errors = validateMaintenance(input);
    if (errors.length) throw new MaintenanceError('validation', errors);
    if (expectedVersion !== null && (!Number.isInteger(expectedVersion) || expectedVersion < 1)) throw new MaintenanceError('validation', ['version']);
    const draft = maintenanceDraft(input);
    const signature = JSON.stringify([draft, expectedVersion]);
    const pending = this.pending.get(input.id);
    if (pending) {
      if (pending.signature !== signature) throw new MaintenanceError('conflict');
      return pending.task;
    }
    const task = this.persist(draft, expectedVersion, refs);
    this.pending.set(input.id, { signature, task });
    try { return await task; } finally { this.pending.delete(input.id); }
  }
  private async persist(d: MaintenanceDraft, expectedVersion: number | null, refs: MaintenanceReferences): Promise<MaintenanceRecord> {
    try {
      const previous = expectedVersion === null ? undefined : await this.repository.get(d.id) ?? undefined;
      if (expectedVersion !== null && (!previous || previous.version !== expectedVersion)) throw new MaintenanceError('conflict');
      validateReferences(d, refs, previous);
      const snapshot: MaintenanceSnapshot = { ...d,
        lineName: previous?.lineId === d.lineId ? previous.lineName : refs.lines.find(l => l.id === d.lineId)!.name,
        shiftName: previous?.shiftId === d.shiftId ? previous.shiftName : refs.shifts.find(s => s.id === d.shiftId)!.name,
        machineName: !d.machineId ? null : previous?.machineId === d.machineId ? previous.machineName : refs.machines.find(m => m.id === d.machineId)!.name,
        repairDurationMinutes: repairMinutes(d.startedAt, d.endedAt),
        repairers: d.repairers.map(r => r.kind !== 'user' ? r : {
          ...r, name: previous?.repairers.find(old => old.kind === 'user' && old.userId === r.userId)?.name
            ?? refs.users.find(u => u.id === r.userId)?.displayName ?? refs.users.find(u => u.id === r.userId)?.username ?? r.name
        }) };
      this.assert(expectedVersion === null ? 'maintenance:create' : 'maintenance:edit');
      const user = this.auth.currentUser();
      if (!user) throw new MaintenanceError('permission');
      return await this.repository.save(snapshot, expectedVersion, { id: user.id, name: user.displayName || user.username });
    } catch (error) { throw maintenanceFailure(error); }
  }
}
