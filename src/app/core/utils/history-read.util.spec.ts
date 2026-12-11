import { HistoryQuery, applyHistorySpec, readHistoryPage, searchExpression } from './history-read.util';
import { lastDaysWindow } from './history-paging.util';

function fakeQuery() {
  const calls: string[] = [];
  const builder: any = {
    calls,
    select: (c?: string, o?: { count?: string }) => { calls.push(`select ${c} ${o?.count ?? ''}`.trim()); return builder; },
    gte: (c: string, v: unknown) => { calls.push(`gte ${c} ${v}`); return builder; },
    lte: (c: string, v: unknown) => { calls.push(`lte ${c} ${v}`); return builder; },
    eq: (c: string, v: unknown) => { calls.push(`eq ${c} ${v}`); return builder; },
    or: (e: string) => { calls.push(`or ${e}`); return builder; },
    order: (c: string, o?: { ascending?: boolean }) => { calls.push(`order ${c} ${o?.ascending}`); return builder; },
    range: (a: number, b: number) => { calls.push(`range ${a} ${b}`); return builder; },
    then: (resolve: any) => resolve({ data: [], count: 0, error: null })
  };
  return builder as HistoryQuery & { calls: string[] };
}

describe('history read', () => {
  const window = lastDaysWindow(new Date(2026, 11, 11));

  it('applies the date window to the query, not to a page', () => {
    const q = fakeQuery();
    applyHistorySpec(q, { dateColumn: 'release_date', window, page: { page: 1, pageSize: 50 } });
    expect(q.calls).toContain('gte release_date 2026-09-13');
    expect(q.calls).toContain('lte release_date 2026-12-11');
  });

  it('sends no date filter at all for all-history, and still asks for one page', () => {
    const q = fakeQuery();
    applyHistorySpec(q, { dateColumn: 'date', window: { all: true }, page: { page: 3, pageSize: 100 } });
    expect(q.calls.some(c => c.startsWith('gte'))).toBe(false);
    expect(q.calls.some(c => c.startsWith('lte'))).toBe(false);
    expect(q.calls).toContain('range 200 299');
  });

  it('puts the search in the query and keeps the stable order', () => {
    const q = fakeQuery();
    applyHistorySpec(q, {
      dateColumn: 'date', window, page: { page: 2, pageSize: 25 },
      search: { term: 'block', columns: ['product_name', 'line_name'] }
    });
    expect(q.calls).toContain('or product_name.ilike.%block%,line_name.ilike.%block%');
    expect(q.calls).toContain('order date false');
    expect(q.calls).toContain('order id true');
    expect(q.calls).toContain('range 25 49');
  });

  it('ignores an empty filter value instead of filtering on the empty string', () => {
    const q = fakeQuery();
    applyHistorySpec(q, {
      dateColumn: 'date', window, page: { page: 1, pageSize: 50 },
      filters: [{ column: 'line_id', value: '' }, { column: 'product_id', value: 'p1' }]
    });
    expect(q.calls).toContain('eq product_id p1');
    expect(q.calls.some(c => c.startsWith('eq line_id'))).toBe(false);
  });

  it('strips characters that would break the or-expression', () => {
    expect(searchExpression({ term: 'a,b(c)', columns: ['name'] })).toBe('name.ilike.%a b c%');
    expect(searchExpression({ term: '   ', columns: ['name'] })).toBe('');
  });

  it('returns the database count so the screen never counts rows itself', async () => {
    const q = fakeQuery();
    const result = await readHistoryPage(q, { dateColumn: 'date', window, page: { page: 2, pageSize: 50 } });
    expect(result.total).toBe(0);
    expect(result.error).toBeUndefined();
  });

  it('reports a failed read as a failure, not as an empty page', async () => {
    const failing = {
      select: () => failing, gte: () => failing, lte: () => failing, eq: () => failing,
      or: () => failing, order: () => failing, range: () => failing,
      then: (resolve: any) => resolve({ data: null, count: null, error: { message: 'row cap reached' } })
    } as unknown as HistoryQuery;
    const result = await readHistoryPage(failing, { dateColumn: 'date', window, page: { page: 1, pageSize: 50 } });
    expect(result.rows).toEqual([]);
    expect(result.total).toBeNull();
    expect(result.error).toContain('row cap reached');
  });
});
