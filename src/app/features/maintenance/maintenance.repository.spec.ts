import { SupabaseMaintenanceRepository, encodeMaintenance, decodeMaintenance } from './maintenance.repository';
import { MaintenanceMemoryRepository } from './testing/maintenance-memory.repository';
import { maintenanceFixture } from './testing/maintenance-fixtures';
import { MaintenanceError } from './maintenance.model';
function dbRow(id = maintenanceFixture().id) {
  const r = maintenanceFixture({ id }); return { ...encodeMaintenance(r), line_name_snapshot: r.lineName,
    machine_name_snapshot: null, shift_name_snapshot: r.shiftName, version: 1,
    created_at: r.createdAt, updated_at: r.updatedAt, history: [] };
}
describe('Maintenance atomic persistence contract', () => {
  it('creates distinct same-shift faults and preserves audit history across edits', async () => {
    const repo = new MaintenanceMemoryRepository(), a = maintenanceFixture(), actor = { id: 'tester', name: 'Synthetic tester' };
    const saved = await repo.save(a, null, actor); await repo.save({ ...a, id: 'second' }, null, actor);
    const updated = await repo.save({ ...saved, notes: 'corrected note' }, 1, actor);
    expect((await repo.list({})).length).toBe(2); expect(updated.version).toBe(2);
    expect(updated.history[0].after.notes).toBe(a.notes); expect(updated.history[1].before!.notes).toBe(a.notes);
    expect(updated.history[1].after.notes).toBe('corrected note'); expect(updated.history[1].actorId).toBe('tester');
    updated.history[0].after.notes = 'tamper'; expect((await repo.get(a.id))!.history[0].after.notes).toBe(a.notes);
  });
  it('rejects stale concurrent updates instead of losing the winning write', async () => {
    const row = maintenanceFixture(), repo = new MaintenanceMemoryRepository([row]), actor = { id: 'a', name: 'A' };
    const results = await Promise.allSettled([repo.save({ ...row, notes: 'one' }, 1, actor), repo.save({ ...row, notes: 'two' }, 1, actor)]);
    expect(results.filter(r => r.status === 'fulfilled').length).toBe(1);
    expect((await repo.get(row.id))!.version).toBe(2);
  });
  it('retries an identical create idempotently and refuses a conflicting payload', async () => {
    const row = maintenanceFixture(), repo = new MaintenanceMemoryRepository(), actor = { id: 'a', name: 'A' };
    await repo.save(row, null, actor); await repo.save(row, null, actor);
    expect((await repo.get(row.id))!.history.length).toBe(1);
    await expectAsync(repo.save({ ...row, notes: 'different request' }, null, actor)).toBeRejectedWithError(MaintenanceError);
  });
  it('does not mutate data if fixture persistence refuses the write', async () => {
    const repo = new MaintenanceMemoryRepository([], { getItem: () => null, setItem: () => { throw Error('storage refused'); } });
    await expectAsync(repo.save(maintenanceFixture(), null, { id: 'a', name: 'A' })).toBeRejected();
    expect(await repo.list({})).toEqual([]);
  });
  it('whitelists consumption fields and cannot send stock, prices, version or forged history', () => {
    const row = { ...maintenanceFixture(), price: 999, stock: 100 };
    const encoded = encodeMaintenance(row);
    for (const key of ['price', 'stock', 'history', 'version', 'created_by', 'repair_duration_minutes']) expect(encoded[key]).toBeUndefined();
    expect(decodeMaintenance(dbRow()).repairDurationMinutes).toBe(60);
  });
  it('pages with a unique key and exact count instead of silently accepting a capped result', async () => {
    const data = Array.from({ length: 501 }, (_, i) => dbRow('synthetic-' + i));
    const q: any = jasmine.createSpyObj('query', ['select', 'order', 'range', 'gte', 'lte', 'eq']);
    for (const key of ['select', 'order', 'gte', 'lte', 'eq']) q[key].and.returnValue(q);
    q.range.and.callFake((a: number, b: number) => Promise.resolve({ data: data.slice(a, b + 1), count: 501, error: null }));
    const client = { from: jasmine.createSpy().and.returnValue(q) }, repo = new SupabaseMaintenanceRepository(client);
    expect((await repo.list({ from: '2026-01-01', lineId: 'fixture-line-1' })).length).toBe(501);
    expect(q.order).toHaveBeenCalledWith('id', { ascending: true });
    expect(client.from).toHaveBeenCalledWith('maintenance_records');
    q.range.and.callFake((a: number) => Promise.resolve({ data: data.slice(a, a + 100), count: 501, error: null }));
    await expectAsync(repo.list({})).toBeRejectedWithError(MaintenanceError);
  });
  it('keeps empty responses distinct from API failures and missing schema', async () => {
    const q: any = jasmine.createSpyObj('query', ['select', 'order', 'range']); q.select.and.returnValue(q); q.order.and.returnValue(q);
    const repo = new SupabaseMaintenanceRepository({ from: () => q });
    q.range.and.resolveTo({ data: [], count: 0, error: null }); expect(await repo.list({})).toEqual([]);
    q.range.and.resolveTo({ data: null, error: { code: '42P01' } });
    await expectAsync(repo.list({})).toBeRejectedWith(jasmine.objectContaining({ kind: 'setup' }));
    q.range.and.resolveTo({ data: null, error: { code: '42501' } });
    await expectAsync(repo.list({})).toBeRejectedWith(jasmine.objectContaining({ kind: 'permission' }));
  });
  it('uses compare-and-swap on updates and reports an empty update as a conflict', async () => {
    const q: any = jasmine.createSpyObj('query', ['update', 'eq', 'select', 'single']);
    for (const key of ['update', 'eq', 'select']) q[key].and.returnValue(q);
    q.single.and.resolveTo({ data: null, error: { code: 'PGRST116' } });
    const client = { from: jasmine.createSpy().and.returnValue(q) }, repo = new SupabaseMaintenanceRepository(client);
    await expectAsync(repo.save(maintenanceFixture(), 3, { id: 'a', name: 'A' })).toBeRejectedWith(jasmine.objectContaining({ kind: 'conflict' }));
    expect(q.eq).toHaveBeenCalledWith('version', 3); expect(client.from.calls.allArgs()).toEqual([['maintenance_records']]);
  });
});
