
import { ReadOnlyFixtureClient } from './read-only-client';
import { syntheticTables } from './fixtures';
describe('isolated in-memory application data', () => {
 it('returns copies of synthetic records without contacting any service', async () => {
  const tables = syntheticTables('missing'), client = new ReadOnlyFixtureClient(tables);
  const first: any = await client.from('productions').select();
  expect(first.data.length).toBe(1);
  expect(first.data[0].id).toBe('fixture-production');
  first.data[0].produced = -1;
  const second: any = await client.from('productions').select();
  expect(second.data[0].produced).toBe(1050);
 });
 it('rejects every mutation and RPC', () => {
  const client = new ReadOnlyFixtureClient(syntheticTables('configured'));
  const query = client.from('productions');
  const calls: Record<string, () => Promise<any>> = {
   insert: () => query.insert({ id: 'x' }),
   update: () => query.update({ presses: 1 }),
   upsert: () => query.upsert({ id: 'x' }),
   delete: () => query.delete()
  };
  for (const operation of ['insert','update','upsert','delete'] as const) {
   expect(() => calls[operation]()).toThrowError(/read-only/);
  }
  expect(() => client.rpc()).toThrowError(/disabled/);
 });
 it('provides deterministic query failures without converting them into empty success', async () => {
  const result: any = await new ReadOnlyFixtureClient({},0,'material_records').from('material_records').select();
  expect(result.data).toBeNull();
  expect(result.error.code).toBe('42501');
 });
});

 describe('writable store', () => {
  const tables = () => ({
   releases: [
    { id: 'a', released_quantity: 100 },
    { id: 'b', released_quantity: 200 }
   ]
  });
  it('applies an update only to the rows the caller filtered', async () => {
   const client = new ReadOnlyFixtureClient(tables(), 0, '', true);
   await client.from('releases').update({ released_quantity: 4444 }).eq('id', 'a');
   const after: any = await client.from('releases').select();
   expect(after.data.map((r: any) => [r.id, r.released_quantity])).toEqual([['a', 4444], ['b', 200]]);
  });
  it('refuses an update or delete with no filter instead of rewriting the whole table', async () => {
   const client = new ReadOnlyFixtureClient(tables(), 0, '', true);
   const update: any = await client.from('releases').update({ released_quantity: 1 });
   const remove: any = await client.from('releases').delete();
   expect(update.error.code).toBe('FIXTURE_UNFILTERED_WRITE');
   expect(remove.error.code).toBe('FIXTURE_UNFILTERED_WRITE');
   const after: any = await client.from('releases').select();
   expect(after.data.length).toBe(2);
  });
  it('deletes only the filtered row', async () => {
   const client = new ReadOnlyFixtureClient(tables(), 0, '', true);
   await client.from('releases').delete().eq('id', 'a');
   const after: any = await client.from('releases').select();
   expect(after.data.map((r: any) => r.id)).toEqual(['b']);
  });
 });

describe('Isolated Maintenance session reads', () => {
  it('applies the selected dates and the real date/id cursor order before paging', async () => {
    const table = 'production_sessions';
    const client = new ReadOnlyFixtureClient({ [table]: [
      { id: 'a', date: '2026-12-08' }, { id: 'b', date: '2026-12-09' },
      { id: 'a', date: '2026-12-10' }, { id: 'c', date: '2026-12-10' }, { id: 'a', date: '2026-12-11' }
    ] });
    const period = () => client.from(table).select().gte('date','2026-12-09').lte('date','2026-12-10');
    const first = await period().order('date',{ascending:false}).order('id').range(0,0);
    expect(first.data).toEqual([{ id: 'a', date: '2026-12-10' }]);
    const rest = await period().or('date.lt.2026-12-10,and(date.eq.2026-12-10,id.gt.a)').order('date',{ascending:false}).order('id').range(0,9);
    expect(rest.data).toEqual([{ id: 'c', date: '2026-12-10' }, { id: 'b', date: '2026-12-09' }]);
  });
});
