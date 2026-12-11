import { KEYSET_MAX_ROWS, KeysetCursor, fetchKeysetRows, keysetFilter, nextCursor, pageExhausted, snapshotBound } from './keyset-paging.util';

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

  // The population that existed when the read started. created_at is deliberately NOT in
  // the same order as the operational date: r7 is a correction entered later against an
  // older date, so its created_at is the newest in the population while its date sorts
  // last. A bound taken from the first page would exclude it.
  const population: Row[] = [
    { id: 'r1', date: '2026-12-10', created_at: '2026-12-10T06:00:00.000Z', quantity: 10 },
    { id: 'r2', date: '2026-12-10', created_at: '2026-12-10T06:05:00.000Z', quantity: 20 },
    { id: 'r3', date: '2026-12-09', created_at: '2026-12-09T06:00:00.000Z', quantity: 30 },
    { id: 'r4', date: '2026-12-08', created_at: '2026-12-09T06:05:00.000Z', quantity: 40 },
    { id: 'r7', date: '2026-12-07', created_at: '2026-12-11T08:00:00.000Z', quantity: 70 }
  ];
  // Written DURING the read: newer than the bound, and behind the cursor.
  const writtenDuringRead: Row = { id: 'r6', date: '2026-12-06', created_at: '2026-12-11T09:00:00.000Z', quantity: 999 };

  const pageOf = (live: Row[], size: number) =>
    async (after: { date: string; id: string } | null, watermark: string | null) => {
      let list = live.filter(row => watermark === null || row.created_at <= watermark);
      if (after) list = list.filter(row => row.date < after.date || (row.date === after.date && row.id > after.id));
      list = [...list].sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : b.date.localeCompare(a.date)));
      return { data: list.slice(0, size), error: null };
    };

  const readWithWriteDuringPaging = async (useBound: boolean) => {
    const live = [...population];
    const startedWith = live.map(row => row.id);
    // The service asks the database for the newest created_at BEFORE the first page.
    const watermark = useBound ? snapshotBound(live, 'created_at') : null;
    let written = false;
    const page = async (after: { date: string; id: string } | null, bound: string | null) => {
      const result = await pageOf(live, 2)(after, bound);
      if (!written) { written = true; live.push(writtenDuringRead); }
      return result;
    };
    const rows = await fetchKeysetRows<Row>(page, 'date', row => ({ date: row.date, id: row.id }), watermark);
    return { rows, startedWith };
  };

  it('keeps a correction whose created_at is newer than the first page but older than the read', async () => {
    // The auditor's case: r7 exists when the read starts, so it must be returned even
    // though its created_at is newer than anything on page 1.
    const { rows, startedWith } = await readWithWriteDuringPaging(true);
    expect(rows.map(row => row.id)).toEqual(startedWith);
    expect(rows.map(row => row.id)).toContain('r7');
    expect(rows.reduce((sum, row) => sum + row.quantity, 0)).toBe(170);
  });

  it('excludes a row written during the read, even when it sorts behind the cursor', async () => {
    const { rows } = await readWithWriteDuringPaging(true);
    expect(rows.some(row => row.id === 'r6')).toBeFalse();
  });

  it('positive control: without a bound the same read returns the row written during it', async () => {
    // Proves the check above can fail.
    const { rows } = await readWithWriteDuringPaging(false);
    expect(rows.some(row => row.id === 'r6')).toBeTrue();
    expect(rows.reduce((sum, row) => sum + row.quantity, 0)).toBe(1169);
  });

  it('the old first-page bound loses r7 and the population bound keeps it', async () => {
    // The contrast, so this class of bug cannot come back silently: with the bound taken
    // from page 1 (the previous implementation), the correction r7 is outside the read.
    const firstPageBound = snapshotBound(population.slice(0, 2), 'created_at');
    const withFirstPageBound = await fetchKeysetRows<Row>(
      pageOf(population, 2), 'date', row => ({ date: row.date, id: row.id }), firstPageBound);
    expect(withFirstPageBound.map(row => row.id)).not.toContain('r7');

    const withPopulationBound = await fetchKeysetRows<Row>(
      pageOf(population, 2), 'date', row => ({ date: row.date, id: row.id }), snapshotBound(population, 'created_at'));
    expect(withPopulationBound.map(row => row.id)).toContain('r7');
  });

  it('takes the bound from the population, not from the first page', () => {
    expect(snapshotBound(population, 'created_at')).toBe('2026-12-11T08:00:00.000Z');
    // The first page's maximum is the value that used to be used, and it is lower.
    expect(snapshotBound(population.slice(0, 2), 'created_at')).toBe('2026-12-10T06:05:00.000Z');
    expect(snapshotBound([], 'created_at')).toBeNull();
  });
});

describe('keyset ceiling', () => {
  it('returns a population of exactly KEYSET_MAX_ROWS as complete', async () => {
    // The boundary is exact: a complete read at the limit is not a partial set.
    let served = 0;
    const rows = await fetchKeysetRows(async () => {
      const start = served;
      served += 1000;
      const batch = start < KEYSET_MAX_ROWS
        ? Array.from({ length: Math.min(1000, KEYSET_MAX_ROWS - start) }, (_, i) => ({ id: 'x' + (start + i), date: '2026-12-10' }))
        : [];
      return { data: batch, error: null };
    }, 'date', row => ({ date: String(row.date), id: String(row.id) }));
    expect(rows.length).toBe(KEYSET_MAX_ROWS);
  });

  it('refuses a population that goes past the limit', async () => {
    let pages = 0;
    await expectAsync(fetchKeysetRows(async () => {
      const start = pages++ * 1000;
      return { data: Array.from({ length: 1000 }, (_, i) => ({ id: 'x' + (start + i), date: '2026-12-10' })), error: null };
    }, 'date', row => ({ date: String(row.date), id: String(row.id) })))
      .toBeRejectedWithError(/refusing to compute from a partial set/);
  });
});
