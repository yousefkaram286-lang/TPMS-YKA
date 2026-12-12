import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { MaintenanceService } from './maintenance.service';
import { MAINTENANCE_REPOSITORY } from './maintenance.repository';
import { MaintenanceMemoryRepository } from './testing/maintenance-memory.repository';
import { maintenanceFixture, maintenanceReferences } from './testing/maintenance-fixtures';
import { AuthService } from '../../core/services/auth.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { permissionsForRole, Permission, UserRole } from '../../core/permissions/permission.model';
import { LineService } from '../../core/services/line.service';
import { MachineService } from '../../core/services/machine.service';
import { ShiftService } from '../../core/services/shift.service';
import { ProductionSessionService } from '../../core/services/production-session.service';
import { UserManagementService } from '../../core/services/user-management.service';
describe('Maintenance permissions and save workflow', () => {
  let role: UserRole | null, repo: MaintenanceMemoryRepository, service: MaintenanceService;
  let users: jasmine.Spy;
  const refs = maintenanceReferences();
  beforeEach(() => {
    role = 'Admin'; repo = new MaintenanceMemoryRepository(); users = jasmine.createSpy().and.resolveTo(refs.users);
    TestBed.configureTestingModule({ providers: [
      { provide: MAINTENANCE_REPOSITORY, useValue: repo },
      { provide: PermissionService, useValue: { can: (p: Permission) => permissionsForRole(role).includes(p) } },
      { provide: AuthService, useValue: { currentUser: () => role ? { id: 'fixture-admin', username: 'test', displayName: 'Synthetic tester' } : null } },
      { provide: LineService, useValue: { getAll: () => of(refs.lines) } },
      { provide: MachineService, useValue: { getAll: () => of(refs.machines) } },
      { provide: ShiftService, useValue: { getAll: () => of(refs.shifts) } },
      { provide: ProductionSessionService, useValue: { getAll: () => of(refs.sessions) } },
      { provide: UserManagementService, useValue: { listUsers: users } }
    ] }); service = TestBed.inject(MaintenanceService);
  });
  it('lets Admin create/update with multiple repairers and parts without rewriting snapshots', async () => {
    const draft = maintenanceFixture(); const saved = await service.save(draft, null, refs);
    expect(saved.repairers.length).toBe(2); expect(saved.spareParts.length).toBe(1);
    const changedRefs = structuredClone(refs); changedRefs.lines[0].name = 'Renamed current line';
    const updated = await service.save({ ...saved, notes: 'corrected' }, 1, changedRefs);
    expect(updated.lineName).toBe(saved.lineName); expect(updated.history[0].after.notes).toBe(draft.notes);
  });
  it('blocks User create/update at the service boundary before any repository write', async () => {
    role = 'User'; const write = spyOn(repo, 'save').and.callThrough();
    await expectAsync(service.save(maintenanceFixture(), null, refs)).toBeRejectedWith(jasmine.objectContaining({ kind: 'permission' }));
    await expectAsync(service.save(maintenanceFixture(), 1, refs)).toBeRejectedWith(jasmine.objectContaining({ kind: 'permission' }));
    expect(write).not.toHaveBeenCalled(); expect(await service.list({})).toEqual([]);
  });
  it('does not widen profile access when a User reads Maintenance', async () => {
    role = 'User'; const day = maintenanceFixture().productionDate; const loaded = await service.references(day, day);
    expect(users).not.toHaveBeenCalled(); expect(loaded.users).toEqual([]);
  });
  it('denies signed-out reads before any data request', async () => {
    role = null; const read = spyOn(repo, 'list').and.callThrough();
    await expectAsync(service.list({})).toBeRejectedWith(jasmine.objectContaining({ kind: 'permission' })); expect(read).not.toHaveBeenCalled();
  });
  it('coalesces duplicate submit calls and permits independent same-session faults', async () => {
    const write = spyOn(repo, 'save').and.callThrough(), draft = maintenanceFixture();
    await Promise.all([service.save(draft, null, refs), service.save(draft, null, refs)]);
    expect(write.calls.count()).toBe(1);
    await service.save({ ...draft, id: 'another-fault' }, null, refs); expect((await service.list({})).length).toBe(2);
  });
  it('rejects a different concurrent edit rather than silently returning another payload', async () => {
    const draft = maintenanceFixture();
    const first = service.save(draft, null, refs);
    await expectAsync(service.save({ ...draft, notes: 'different' }, null, refs)).toBeRejectedWith(jasmine.objectContaining({ kind: 'conflict' }));
    await first; expect((await service.get(draft.id))!.notes).toBe(draft.notes);
  });
  it('rechecks authorization after asynchronous lookups before writing',async()=>{
    const current=await service.save(maintenanceFixture(),null,refs);
    let release!:(value:any)=>void;spyOn(repo,'get').and.callFake(()=>new Promise(resolve=>release=resolve));
    const write=spyOn(repo,'save').and.callThrough();
    const pending=service.save({...current,notes:'changed'},1,refs);role='User';release(current);
    await expectAsync(pending).toBeRejectedWith(jasmine.objectContaining({kind:'permission'}));expect(write).not.toHaveBeenCalled();
  });
  it('preserves failed-read errors and allows a later successful retry', async () => {
    const read = spyOn(repo, 'list').and.rejectWith(Error('synthetic API failure'));
    await expectAsync(service.list({})).toBeRejectedWith(jasmine.objectContaining({ kind: 'query' }));
    read.and.callThrough(); expect(await service.list({})).toEqual([]);
  });
});
