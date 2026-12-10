import { fetchAllRows, ROW_PAGE_SIZE, MAX_ROWS } from './fetch-all.util';

describe('fetchAllRows', () => {
  it('reads past the server page cap instead of stopping at it', async () => {
    const all = Array.from({ length: 2500 }, (_, i) => ({ id: 'r' + i }));
    const calls: Array<[number, number]> = [];
    const rows = await fetchAllRows(async (from, to) => { calls.push([from, to]); return { data: all.slice(from, to + 1), error: null }; });
    expect(rows.length).toBe(2500);
    expect(calls).toEqual([[0, ROW_PAGE_SIZE - 1], [ROW_PAGE_SIZE, 2 * ROW_PAGE_SIZE - 1], [2 * ROW_PAGE_SIZE, 3 * ROW_PAGE_SIZE - 1]]);
  });

  it('stops on a short page', async () => {
    let calls = 0;
    const rows = await fetchAllRows(async () => { calls++; return { data: [{ id: 'a' }], error: null }; });
    expect(rows.length).toBe(1);
    expect(calls).toBe(1);
  });

  it('reads exactly one more page when the last page is exactly full', async () => {
    let calls = 0;
    const rows = await fetchAllRows(async (from, to) => {
      calls++;
      const size = from === 0 ? ROW_PAGE_SIZE : 0;
      return { data: Array.from({ length: size }, (_, i) => ({ id: 'r' + (from + i) })), error: null };
    });
    expect(rows.length).toBe(ROW_PAGE_SIZE);
    expect(calls).toBe(2);
  });

  it('refuses to return a partial set beyond the ceiling', async () => {
    await expectAsync(fetchAllRows(async (from, to) => ({ data: Array.from({ length: ROW_PAGE_SIZE }, (_, i) => ({ id: 'x' + from + i })), error: null })))
      .toBeRejectedWithError(new RegExp(`${MAX_ROWS} rows`));
  });

  it('surfaces an error instead of an empty list', async () => {
    await expectAsync(fetchAllRows(async () => ({ data: null, error: { message: 'boom' } })))
      .toBeRejectedWith({ message: 'boom' } as never);
  });
});
