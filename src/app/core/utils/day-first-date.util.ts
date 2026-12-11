/**
 * Day-first date parsing that does not depend on the browser or the adapter.
 *
 * The plant writes 09/12/2026 and means 9 December. `NativeDateAdapter.parse` with
 * the pinned dd/MM/yyyy format is usually right, but it is a locale-driven parser:
 * the same string can be read month-first by another path, and a value that is
 * ambiguous silently becomes a different day. Everything that turns typed text into
 * a date goes through this function instead, so there is one rule and it is testable
 * without a browser.
 */

const DAY_FIRST = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/;
const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;

function build(year: number, month: number, day: number): Date | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // A LOCAL midnight. Constructing from components never shifts the day, which
  // `new Date('2026-12-09')` does: that parses at UTC midnight and renders as the
  // previous local day for a negative offset.
  const date = new Date(year, month - 1, day);
  // Rejects 31/02 and 29/02 in a non-leap year instead of rolling into March.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

/**
 * Parses day-first input (09/12/2026, 9-12-2026, 9.12.2026) and ISO (2026-12-09).
 * Returns null for anything it cannot read unambiguously - an empty box, a partial
 * date, or a date that does not exist. It never guesses.
 */
export function parseDayFirst(value: string | null | undefined): Date | null {
  const text = (value ?? '').trim();
  if (!text) return null;
  const iso = ISO.exec(text);
  if (iso) return build(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dayFirst = DAY_FIRST.exec(text);
  if (dayFirst) return build(Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1]));
  return null;
}

/** True when the text is a date this app would accept, for form validation. */
export function isValidDayFirst(value: string | null | undefined): boolean {
  return parseDayFirst(value) !== null;
}
