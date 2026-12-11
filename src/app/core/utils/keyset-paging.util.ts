/**
 * Keyset ("seek") paging for the period tables.
 *
 * Offset paging asks the database to skip N rows. That costs more the further you
 * read, and - worse - a row inserted ahead of the current offset shifts the window,
 * so a multi-page read can skip a row without any error. Keyset paging asks for the
 * rows after the last one it saw, ordered by a unique key, so an insert can neither
 * duplicate a row nor hide one.
 *
 * The order is the one every period query already uses: the date column descending,
 * then id ascending. The two together are unique, which is what makes the cursor
 * exact.
 */

export interface KeysetCursor {
  /** The value of the date column on the last row of the previous page. */
  date: string;
  /** The id of that row, which breaks ties inside one date. */
  id: string;
}

export interface KeysetPage {
  /** Date column the report orders by, e.g. date, test_date, release_date. */
  dateColumn: string;
  /** Rows per request. */
  size: number;
  /** Null on the first page, then the last row of the page before. */
  after?: KeysetCursor | null;
  /**
   * Upper bound on createdAt, fixed from the first page: rows created after the read
   * started are left out, so a multi-page read is a snapshot of one moment rather than
   * a moving target. See fetchKeysetRows.
   */
  watermark?: string | null;
}

/** The PostgREST filter that selects the rows after a cursor, in the query's order. */
export function keysetFilter(dateColumn: string, after: KeysetCursor): string {
  // date < last        (earlier dates come later in a descending order)
  // or date = last and id > lastId   (inside the same date, continue by id)
  return `${dateColumn}.lt.${after.date},and(${dateColumn}.eq.${after.date},id.gt.${after.id})`;
}

/** True when a page came back empty, which is the only signal that the read is done. */
export function pageExhausted(rows: unknown[]): boolean {
  return rows.length === 0;
}

/** The cursor for the next page, taken from the last row of the page just read. */
export function nextCursor<T extends Record<string, unknown>>(
  rows: T[],
  dateColumn: string,
  map: (row: T) => { date: string; id: string }
): KeysetCursor | null {
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  if (last[dateColumn] === undefined) return null;
  return map(last);
}

/**
 * The insertion time that fixes the population of a multi-page read.
 *
 * The cursor alone decides which rows a page asks for, so a row written DURING the
 * read still enters a later page if it sorts behind the cursor - a backdated entry, or
 * any row whose operational date is older than the page being read. Keyset paging
 * cannot exclude that row, because the row is legitimately after the cursor: the read
 * would silently return a population that never existed at one moment, with totals to
 * match.
 *
 * The bound must be the newest created_at that existed when the read STARTED - a fact
 * about the whole population, not about the first page. Deriving it from page 1 is
 * wrong: a correction entered today against an older operational date has a created_at
 * newer than anything on page 1, so page 1's maximum would exclude a row that existed
 * before the read began. The caller asks the database for the current maximum before the
 * first page (newestCreatedAt) and passes it in, and every page then asks for
 * created_at <= bound.
 */
export function snapshotBound(rows: Record<string, unknown>[], createdAtColumn: string): string | null {
  let bound: string | null = null;
  for (const row of rows) {
    const value = row[createdAtColumn];
    if (value == null) continue;
    const text = String(value);
    if (bound === null || text > bound) bound = text;
  }
  return bound;
}

/** The safety ceiling: past this the read throws instead of returning a partial set. */
export const KEYSET_MAX_ROWS = 500_000;

/**
 * Reads every row of a period by seeking, one page at a time.
 *
 * `page` receives the cursor (null on the first call) and returns the rows after it.
 * The loop ends only on an empty page - a short page is a server cap, not the end -
 * and throws rather than returning a partial set if the ceiling is passed.
 */
export async function fetchKeysetRows<T extends Record<string, unknown>>(
  page: (after: KeysetCursor | null, watermark: string | null) => PromiseLike<{ data: T[] | null; error: unknown }>,
  dateColumn: string,
  map: (row: T) => { date: string; id: string },
  watermark: string | null = null
): Promise<T[]> {
  const rows: T[] = [];
  let cursor: KeysetCursor | null = null;
  while (true) {
    const { data, error } = await page(cursor, watermark);
    if (error) throw error;
    const batch = data ?? [];
    if (pageExhausted(batch)) return rows;
    rows.push(...batch);
    // The ceiling is exact: a population of exactly KEYSET_MAX_ROWS is complete and is
    // returned. The read throws only when a page carries it past the limit, because past
    // that point it cannot be known to be complete.
    if (rows.length > KEYSET_MAX_ROWS) {
      throw new Error(`Query returned more than ${KEYSET_MAX_ROWS} rows; refusing to compute from a partial set.`);
    }
    const next = nextCursor(batch, dateColumn, map);
    if (!next) return rows;
    cursor = next;
  }
}
