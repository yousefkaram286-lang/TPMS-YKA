/**
 * A closed date range (YYYY-MM-DD) a period query can be limited to.
 *
 * It lives in its own file so the five period services can accept a range without
 * importing DashboardService, which imports them.
 */
export interface DashboardRange {
  startDate: string;
  endDate: string;
}
