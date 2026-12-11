/**
 * Turns one cell of a computed report into the text a PDF prints.
 *
 * The Reports screen and the PDF share these cells, so the rule lives in one place:
 * a number is formatted, a `reports.note.*` key is translated into the reader's
 * language, plain text is printed as it is, and an absent value prints as nothing
 * rather than as a zero.
 */
export function reportCellText(
  value: string | number | null | undefined,
  translate: (key: string) => string,
  formatNumber: (value: number) => string
): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') return formatNumber(value);
  return value.startsWith('reports.') ? translate(value) : value;
}
