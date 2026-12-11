/**
 * One page of a history screen, read from the database.
 *
 * A history screen shows a page, not a set: the rows on screen are the answer to
 * "what is on page 3", and no total, KPI or report figure is ever computed from
 * them. That rule is why this module deals in page numbers and offsets only, and
 * why "all history" means the same page read with no date window rather than one
 * unbounded query.
 *
 * Ordering is always the same key - the date column, then id - because offset
 * paging on a non-unique sort key repeats rows across pages and drops others.
 */

export const HISTORY_PAGE_SIZES = [25, 50, 100] as const;
export const HISTORY_PAGE_SIZE_DEFAULT = 50;
/** The default window: today and the 89 days before it, in local dates. */
export const HISTORY_WINDOW_DAYS = 90;

export interface HistoryWindow {
  /** YYYY-MM-DD, inclusive. Absent when the window is "all history". */
  from?: string;
  to?: string;
  /** True when the user asked for the whole history; the read is still paged. */
  all: boolean;
}

export interface HistoryPage {
  page: number;
  pageSize: number;
}

/** YYYY-MM-DD in the local calendar, which is what the app stores. */
export function localDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** The default window: the last `days` local dates, ending today. */
export function lastDaysWindow(today: Date, days = HISTORY_WINDOW_DAYS): HistoryWindow {
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1));
  return { from: localDateString(from), to: localDateString(today), all: false };
}

export function allHistoryWindow(): HistoryWindow {
  return { all: true };
}

/** PostgREST wants an inclusive offset range. */
export function pageRange(page: HistoryPage): { from: number; to: number } {
  const index = Math.max(0, Math.floor(page.page) - 1);
  const size = page.pageSize;
  const from = index * size;
  return { from, to: from + size - 1 };
}

export function pageCount(totalRows: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(totalRows / pageSize));
}

/** Keeps a page number inside the pages that exist, so an empty read cannot strand the screen. */
export function clampPage(page: number, totalRows: number, pageSize: number): number {
  const last = pageCount(totalRows, pageSize);
  return Math.min(Math.max(1, Math.floor(page)), last);
}

/**
 * Whether the read may be presented as complete. A read that failed, or one that
 * stopped at a ceiling, is not a list: the screen must say so instead of showing
 * what it happens to have.
 */
export interface PagedReadResult<T> {
  rows: T[];
  total: number | null;
  page: number;
  pageSize: number;
  /** Set when the read did not complete; the screen shows this instead of an empty list. */
  error?: string;
}

export function failedPage<T>(page: HistoryPage, message: string): PagedReadResult<T> {
  return { rows: [], total: null, page: page.page, pageSize: page.pageSize, error: message };
}

export function describePage(result: PagedReadResult<unknown>): string {
  if (result.error) return result.error;
  if (result.total === null) return '';
  if (result.total === 0) return '';
  const { from, to } = pageRange({ page: result.page, pageSize: result.pageSize });
  return `${from + 1}-${Math.min(to + 1, result.total)} of ${result.total}`;
}
