import {
  HISTORY_PAGE_SIZE_DEFAULT, allHistoryWindow, clampPage, describePage, failedPage,
  lastDaysWindow, localDateString, pageCount, pageRange
} from './history-paging.util';

describe('history paging', () => {
  it('defaults to the last 90 local dates ending today', () => {
    const today = new Date(2026, 11, 11);
    const window = lastDaysWindow(today);
    expect(window.all).toBe(false);
    expect(window.to).toBe('2026-12-11');
    expect(window.from).toBe('2026-09-13');
  });

  it('crosses a month and a year boundary in local dates', () => {
    expect(localDateString(new Date(2027, 0, 1))).toBe('2027-01-01');
    expect(lastDaysWindow(new Date(2027, 0, 5)).from).toBe('2026-10-08');
  });

  it('turns a page number into an inclusive offset range', () => {
    expect(pageRange({ page: 1, pageSize: HISTORY_PAGE_SIZE_DEFAULT })).toEqual({ from: 0, to: 49 });
    expect(pageRange({ page: 3, pageSize: 25 })).toEqual({ from: 50, to: 74 });
    expect(pageRange({ page: 0, pageSize: 50 })).toEqual({ from: 0, to: 49 });
  });

  it('counts pages and never reports zero pages', () => {
    expect(pageCount(0, 50)).toBe(1);
    expect(pageCount(1, 50)).toBe(1);
    expect(pageCount(51, 50)).toBe(2);
    expect(pageCount(125000, 100)).toBe(1250);
  });

  it('keeps the page inside the pages that exist', () => {
    expect(clampPage(9, 120, 50)).toBe(3);
    expect(clampPage(0, 120, 50)).toBe(1);
    expect(clampPage(2, 0, 50)).toBe(1);
  });

  it('describes the visible range without inventing a total it does not have', () => {
    expect(describePage({ rows: [], total: 120, page: 2, pageSize: 50 })).toBe('51-100 of 120');
    expect(describePage({ rows: [], total: 120, page: 3, pageSize: 50 })).toBe('101-120 of 120');
    expect(describePage({ rows: [], total: null, page: 1, pageSize: 50 })).toBe('');
  });

  it('reports a failed read as a failure, never as an empty list', () => {
    const failed = failedPage({ page: 2, pageSize: 50 }, 'The history could not be read.');
    expect(failed.rows).toEqual([]);
    expect(failed.total).toBeNull();
    expect(failed.error).toBe('The history could not be read.');
    expect(describePage(failed)).toBe('The history could not be read.');
  });

  it('treats all-history as a window, not as an unbounded read', () => {
    const all = allHistoryWindow();
    expect(all.all).toBe(true);
    expect(all.from).toBeUndefined();
    expect(pageRange({ page: 2, pageSize: 50 }).from).toBe(50);
  });
});
