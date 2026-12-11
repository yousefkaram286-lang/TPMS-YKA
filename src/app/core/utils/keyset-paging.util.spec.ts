import { KeysetCursor, fetchKeysetRows, keysetFilter, nextCursor, pageExhausted, snapshotBound } from './keyset-paging.util';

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

  it('the paged read agrees with the single-shot aggregate it stands in for', async () => {
    // The completeness contract: paging must not change the answer. One query would
    // return all 2500 rows and the database would sum them; the paged read has to
    // produce the same count and the same total.
    const quantityOf = (row: any) => Number(row.id.slice(1)) % 7;
    const singleShot = sorted.reduce((sum, row) => sum + quantityOf(row), 0);
    const paged = await fetchKeysetRows(async after => {
      let from = 0;
      if (after) from = sorted.findIndex(r => r.date === after.date && r.id === after.id) + 1;
      return { data: sorted.slice(from, from + 400), error: null };
    }, 'date', row => ({ date: row.date, id: row.id }));
    expect(paged.length).toBe(sorted.length);
    expect(paged.reduce((sum, row) => sum + quantityOf(row), 0)).toBe(singleShot);
    expect(new Set(paged.map(row => row.id)).size).toBe(sorted.length);
  });

  it('refuses to return a partial set at the row ceiling', async () => {
    // Past KEYSET_MAX_ROWS the read throws instead of handing back what it has: a
    // capped read must never be printed as a complete period.
    let pages = 0;
    await expectAsync(fetchKeysetRows(async () => {
      const start = pages++ * 1000;
      return { data: Array.from({ length: 1000 }, (_, i) => ({ id: 'x' + (start + i), date: '2026-12-10' })), error: null };
    }, 'date', row => ({ date: String(row.date), id: String(row.id) })))
      .toBeRejectedWithError(/refusing to compute from a partial set/);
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

describe('keyset reads while rows are being written', () => {
  interface Row extends Record<string, unknown> { id: string; date: string; created_at: string; quantity: number }

  // The population that existed when the read started.
  const population: Row[] = [
    { id: 'r1', date: '2026-12-10', created_at: '2026-12-10T06:00:00.000Z', quantity: 10 },
    { id: 'r2', date: '2026-12-10', created_at: '2026-12-10T06:05:00.000Z', quantity: 20 },
    { id: 'r3', date: '2026-12-09', created_at: '2026-12-09T06:00:00.000Z', quantity: 30 },
    { id: 'r4', date: '2026-12-09', created_at: '2026-12-09T06:05:00.000Z', quantity: 40 },
    { id: 'r5', date: '2026-12-08', created_at: '2026-12-08T06:00:00.000Z', quantity: 50 }
  ];
  // A backdated entry: its operational date sorts BEHIND the cursor, so the page that
  // has not been read yet is exactly where it would land.
  const backdated: Row = { id: 'r6', date: '2026-12-07', created_at: '2026-12-11T09:00:00.000Z', quantity: 999 };

  /** A PostgREST-shaped page: the seek filter, the optional snapshot bound, a server cap. */
  const pageOf = (live: Row[], size: number) =>
    async (after: KeysetCursor | null, watermark: string | null) => {
      let list = live.filter(row => watermark === null || row.created_at <= watermark);
      if (after) list = list.filter(row => row.date < after.date || (row.date === after.date && row.id > after.id));
      list = [...list].sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : b.date.localeCompare(a.date)));
      return { data: list.slice(0, size), error: null };
    };

  const readWithWriteDuringPaging = async (createdAtColumn?: string) => {
    const live = [...population];
    const startedWith = live.map(row => row.id);
    let written = false;
    const page = async (after: KeysetCursor | null, watermark: string | null) => {
      const result = await pageOf(live, 2)(after, watermark);
      if (!written) { written = true; live.push(backdated); }  // the write lands after page 1
      return result;
    };
    const rows = await fetchKeysetRows<Row>(page, 'date', row => ({ date: row.date, id: row.id }), createdAtColumn);
    return { rows, startedWith };
  };

  it('positive control: without a snapshot bound a row written behind the cursor is returned', async () => {
    // This is the loss the cursor cannot prevent: the row is legitimately after the
    // cursor, so the read returns a population that never existed at any one moment.
    const { rows } = await readWithWriteDuringPaging();
    expect(rows.map(row => row.id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6']);
    expect(rows.reduce((sum, row) => sum + row.quantity, 0)).toBe(1149);
  });

  it('with the snapshot bound the same read returns exactly the population it started on', async () => {
    const { rows, startedWith } = await readWithWriteDuringPaging('created_at');
    expect(rows.map(row => row.id)).toEqual(startedWith);
    expect(rows.reduce((sum, row) => sum + row.quantity, 0)).toBe(150);
    expect(rows.some(row => row.id === 'r6')).toBeFalse();
  });

  it('takes the bound from the first page, not from the clock', () => {
    expect(snapshotBound(population.slice(0, 2), 'created_at')).toBe('2026-12-10T06:05:00.000Z');
    expect(snapshotBound([], 'created_at')).toBeNull();
    expect(snapshotBound([{ id: 'x', date: '2026-12-10' }], 'created_at')).toBeNull();
  });
});
