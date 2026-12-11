import { fetchAllRows, ROW_PAGE_SIZE, MAX_ROWS } from './fetch-all.util';

describe('fetchAllRows', () => {
  it('reads past the server page cap instead of stopping at it', async () => {
    const all = Array.from({ length: 2500 }, (_, i) => ({ id: 'r' + i }));
    const calls: Array<[number, number]> = [];
    const rows = await fetchAllRows(async (from, to) => { calls.push([from, to]); return { data: all.slice(from, to + 1), error: null }; });
    expect(rows.length).toBe(2500);
    // The fourth call asks past the last row and comes back empty: that empty page is
    // what proves the end, not a short page.
    expect(calls).toEqual([
      [0, ROW_PAGE_SIZE - 1],
      [ROW_PAGE_SIZE, 2 * ROW_PAGE_SIZE - 1],
      [2 * ROW_PAGE_SIZE, 3 * ROW_PAGE_SIZE - 1],
      [2500, 2500 + ROW_PAGE_SIZE - 1]
    ]);
  });

  it('does not treat a short page as the end when the server caps the response', async () => {
    // A server cap of 400 rows: every response is short, and the read must continue.
    const all = Array.from({ length: 2500 }, (_, i) => ({ id: 'r' + i }));
    const CAP = 400;
    const ranges: Array<[number, number]> = [];
    const rows = await fetchAllRows(async (from, to) => {
      ranges.push([from, to]);
      return { data: all.slice(from, Math.min(to + 1, from + CAP)), error: null };
    });
    expect(rows.length).toBe(2500);
    expect(rows[2499]).toEqual({ id: 'r2499' });
    // Each request advances by the rows that actually arrived, so nothing is skipped.
    expect(ranges[1][0]).toBe(400);
    expect(ranges[2][0]).toBe(800);
  });

  it('stops only on an empty page', async () => {
    let calls = 0;
    const rows = await fetchAllRows(async () => { calls++; return { data: calls === 1 ? [{ id: 'a' }] : [], error: null }; });
    expect(rows.length).toBe(1);
    expect(calls).toBe(2);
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
