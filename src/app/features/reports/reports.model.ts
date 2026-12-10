// ============================================================
// TPMS — Reports Center models
// A report is data, not a picture: columns, rows, KPIs and an
// explicit list of what could not be computed.
// ============================================================

export type ReportKind =
  | 'production'
  | 'materials'
  | 'quality'
  | 'downtime'
  | 'lines'
  | 'output'
  | 'costs'
  | 'efficiency';

export const REPORT_KINDS: readonly ReportKind[] = [
  'production',
  'materials',
  'quality',
  'downtime',
  'lines',
  'output',
  'costs',
  'efficiency',
];

export interface ReportFilters {
  /** Inclusive first day, YYYY-MM-DD. */
  from: string;
  /** Inclusive last day, YYYY-MM-DD. */
  to: string;
  /** Empty string means every line. */
  lineId: string;
  /** Empty string means every product. */
  productId: string;
}

export interface ReportColumn {
  key: string;
  /** Translation key for the header. */
  labelKey: string;
  numeric?: boolean;
}

export interface ReportRow {
  /** The group this row stands for (date, material, product, line, reason). */
  label: string;
  /** Cell values keyed by column key; a string when the value is not a number. */
  cells: Record<string, number | string>;
}

export interface ReportKpi {
  labelKey: string;
  value: string;
}

export interface ReportResult {
  kind: ReportKind;
  kpis: ReportKpi[];
  columns: ReportColumn[];
  rows: ReportRow[];
  /** True when there is nothing to show for this filter, which is not an error. */
  empty: boolean;
  /**
   * Things the report could not compute, e.g. a material with no unit cost.
   * Shown to the reader instead of a fake zero.
   */
  missing: string[];
}

export function emptyResult(kind: ReportKind): ReportResult {
  return { kind, kpis: [], columns: [], rows: [], empty: true, missing: [] };
}
