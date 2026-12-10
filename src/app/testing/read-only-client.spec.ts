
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
