/**
 * Reads every row of a query in explicit pages.
 *
 * Supabase/PostgREST caps a response at a default number of rows, so a query that
 * filters by date but asks for "everything in the range" can come back truncated
 * and any total computed from it would be silently wrong. This walks the query in
 * fixed pages until a page comes back short, which is the only reliable signal that
 * the end was reached, and throws rather than returning a partial set if the row
 * count passes the safety ceiling.
 *
 * Pagination here feeds totals and reports. A page on screen is a different thing:
 * it must never be used to compute a KPI.
 */
/** Applies a page to a query builder, tolerating test doubles that have no range(). */
export function withPage<T>(query: T, from: number, to: number): T {
  const paged = query as unknown as { range?: (a: number, b: number) => T };
  return typeof paged.range === 'function' ? paged.range(from, to) : query;
}

export const ROW_PAGE_SIZE = 1000;
export const MAX_ROWS = 500_000;

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;
  while (rows.length < MAX_ROWS) {
    const { data, error } = await page(from, from + ROW_PAGE_SIZE - 1);
    if (error) throw error;
    const batch = data ?? [];
    // Only an EMPTY page means the end. A short page is not the end: PostgREST caps
    // a response at a server-side maximum, so asking for 1000 rows and receiving 400
    // says the server capped this response, not that the table has no more rows.
    // Treating a short page as the last one silently truncated the set and every
    // total computed from it.
    if (batch.length === 0) return rows;
    rows.push(...batch);
    // Advance by what actually arrived, so a capped response cannot skip rows.
    from += batch.length;
  }
  throw new Error(`Query returned more than ${MAX_ROWS} rows; refusing to compute from a partial set.`);
}
