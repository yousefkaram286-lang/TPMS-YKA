/**
 * Reads one page of a history screen from the database.
 *
 * Everything that decides which rows exist - the date window, the search text,
 * the line and product filters - is applied to the query, so page 2 of a search
 * is page 2 of that search and not a slice of whatever happened to be loaded.
 * The count comes from the database with the same filters, which is why the
 * screen can say "51-100 of 3,204" without ever reading 3,204 rows.
 *
 * The rows this returns are for the screen only. No total, KPI or report figure
 * may be computed from them; those read their own aggregates.
 */
import { HistoryPage, HistoryWindow, PagedReadResult, failedPage, pageRange } from './history-paging.util';

export interface HistorySearch {
  term: string;
  /** Columns the term is matched against, with ilike. */
  columns: string[];
}

export interface HistoryFilter {
  column: string;
  value: string;
}

export interface HistoryReadSpec {
  /** The date column the window applies to, e.g. date, test_date, release_date. */
  dateColumn: string;
  window: HistoryWindow;
  page: HistoryPage;
  search?: HistorySearch;
  filters?: HistoryFilter[];
}

/** The subset of the Supabase query builder this module uses, so a spec can stand in for it. */
export interface HistoryQuery {
  select(columns?: string, options?: { count?: string }): HistoryQuery;
  gte(column: string, value: unknown): HistoryQuery;
  lte(column: string, value: unknown): HistoryQuery;
  eq(column: string, value: unknown): HistoryQuery;
  or(expression: string): HistoryQuery;
  order(column: string, options?: { ascending?: boolean }): HistoryQuery;
  range(from: number, to: number): HistoryQuery;
  then?: unknown;
}

/** Escapes the characters that would otherwise break a PostgREST or-expression. */
export function escapeLikeTerm(term: string): string {
  return term.replace(/[,()%*\\]/g, ' ').trim();
}

export function searchExpression(search: HistorySearch): string {
  const term = escapeLikeTerm(search.term);
  if (!term) return '';
  return search.columns.map(column => `${column}.ilike.%${term}%`).join(',');
}

/** Applies the window, the filters, the search and the stable order, then one page. */
export function applyHistorySpec(query: HistoryQuery, spec: HistoryReadSpec): HistoryQuery {
  let q = query.select('*', { count: 'exact' });
  if (!spec.window.all && spec.window.from && spec.window.to) {
    q = q.gte(spec.dateColumn, spec.window.from).lte(spec.dateColumn, spec.window.to);
  }
  for (const filter of spec.filters ?? []) {
    if (filter.value) q = q.eq(filter.column, filter.value);
  }
  if (spec.search && spec.search.term.trim()) {
    const expression = searchExpression(spec.search);
    if (expression) q = q.or(expression);
  }
  const { from, to } = pageRange(spec.page);
  // Date first, id second: a non-unique sort key repeats rows across pages.
  return q.order(spec.dateColumn, { ascending: false }).order('id', { ascending: true }).range(from, to);
}

export async function readHistoryPage<T>(
  query: HistoryQuery,
  spec: HistoryReadSpec
): Promise<PagedReadResult<T>> {
  let response: { data: T[] | null; count?: number | null; error: unknown };
  try {
    response = await (applyHistorySpec(query, spec) as unknown as PromiseLike<{ data: T[] | null; count?: number | null; error: unknown }>);
  } catch (error) {
    return failedPage<T>(spec.page, describeError(error));
  }
  if (response.error) return failedPage<T>(spec.page, describeError(response.error));
  const rows = response.data ?? [];
  const total = typeof response.count === 'number' ? response.count : null;
  // A page that came back full while the count says there are more is fine; a
  // missing count is not, because the screen must not claim a complete list.
  return { rows, total, page: spec.page.page, pageSize: spec.page.pageSize };
}

function describeError(error: unknown): string {
  const message = (error as { message?: string })?.message;
  return message ? `The history could not be read: ${message}` : 'The history could not be read.';
}
