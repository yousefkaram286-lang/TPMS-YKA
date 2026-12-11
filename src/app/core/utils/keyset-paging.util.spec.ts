import { fetchKeysetRows, keysetFilter, nextCursor, pageExhausted } from './keyset-paging.util';

describe('keyset paging', () => {
  it('asks for the rows after the cursor, in the same order the query uses', () => {
    expect(keysetFilter('date', { date: '2026-12-10', id: 'p42' }))
      .toBe('date.lt.2026-12-10,and(date.eq.2026-12-10,id.gt.p42)');
  });

  it('uses the table own date column', () => {
    expect(keysetFilter('release_date', { date: '2026-12-10', id: 'r1' }))
      .toContain('release_date.lt.2026-12-10');
  });

  it('takes the next cursor from the last row, not the first', () => {
    const rows = [{ date: '2026-12-10', id: 'a' }, { date: '2026-12-09', id: 'b' }];
    expect(nextCursor(rows, 'date', row => ({ date: String(row.date), id: String(row.id) })))
      .toEqual({ date: '2026-12-09', id: 'b' });
  });

  it('has no cursor for an empty page', () => {
    expect(nextCursor([], 'date', () => ({ date: '', id: '' }))).toBeNull();
  });

  it('treats only an empty page as the end', () => {
    expect(pageExhausted([])).toBeTrue();
    expect(pageExhausted([{ id: 'a' }])).toBeFalse();
  });
});

describe('keyset reads', () => {
  const rows = Array.from({ length: 2500 }, (_, i) => ({ id: 'r' + String(2499 - i).padStart(4, '0'), date: `2026-12-${String(1 + (i % 9)).padStart(2, '0')}` }));
  const sorted = [...rows].sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : b.date.localeCompare(a.date)));

  it('reads every row by seeking, with no repeats and nothing skipped', async () => {
    const seen: string[] = [];
    const all = await fetchKeysetRows(async after => {
      let from = 0;
      if (after) {
        from = sorted.findIndex(r => r.date === after.date && r.id === after.id) + 1;
      }
      return { data: sorted.slice(from, from + 400), error: null };  // a server cap of 400
    }, 'date', row => ({ date: row.date, id: row.id }));
    for (const row of all) seen.push(row.id);
    expect(all.length).toBe(2500);
    expect(new Set(seen).size).toBe(2500);
  });

  it('stops only on an empty page', async () => {
    let calls = 0;
    const all = await fetchKeysetRows(async () => { calls++; return { data: calls === 1 ? [{ id: 'a', date: '2026-12-10' }] : [], error: null }; },
      'date', row => ({ date: row.date, id: row.id }));
    expect(all.length).toBe(1);
    expect(calls).toBe(2);
  });

  it('surfaces an error instead of returning a partial set', async () => {
    await expectAsync(fetchKeysetRows(async () => ({ data: null, error: { message: 'row cap' } }), 'date', row => ({ date: '', id: '' })))
      .toBeRejectedWith({ message: 'row cap' } as never);
  });
});
