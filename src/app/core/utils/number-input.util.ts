/**
 * Reads a numeric form control without turning "not entered" into a zero.
 *
 * An empty control ('' or whitespace), null, undefined, NaN and non-numeric
 * text all mean the operator did not enter a quantity, which is not the same
 * as entering zero. Everything else becomes a finite number, so a real 0 stays
 * 0.
 */
export function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
