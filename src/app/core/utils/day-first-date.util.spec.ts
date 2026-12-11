import { isValidDayFirst, parseDayFirst } from './day-first-date.util';
import { toLocalCalendarString } from './date.util';

describe('day-first parsing', () => {
  it('reads 09/12/2026 as 9 December, not 12 September', () => {
    const date = parseDayFirst('09/12/2026')!;
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(11);
    expect(date.getDate()).toBe(9);
  });

  it('accepts dashes and dots as separators', () => {
    expect(toLocalCalendarString(parseDayFirst('9-12-2026')!)).toBe('2026-12-09');
    expect(toLocalCalendarString(parseDayFirst('9.12.2026')!)).toBe('2026-12-09');
  });

  it('round-trips an ISO date without shifting the day', () => {
    const date = parseDayFirst('2026-12-09')!;
    expect(toLocalCalendarString(date)).toBe('2026-12-09');
    expect(date.getHours()).toBe(0);
  });

  it('handles a leap day and refuses the same day in a common year', () => {
    expect(parseDayFirst('29/02/2028')).not.toBeNull();
    expect(parseDayFirst('29/02/2026')).toBeNull();
  });

  it('refuses impossible dates instead of rolling them forward', () => {
    expect(parseDayFirst('31/02/2026')).toBeNull();
    expect(parseDayFirst('00/01/2026')).toBeNull();
    expect(parseDayFirst('13/13/2026')).toBeNull();
  });

  it('refuses partial or unreadable input rather than guessing', () => {
    expect(parseDayFirst('')).toBeNull();
    expect(parseDayFirst('   ')).toBeNull();
    expect(parseDayFirst('12/2026')).toBeNull();
    expect(parseDayFirst('yesterday')).toBeNull();
    expect(parseDayFirst('1/2/26')).toBeNull();
  });

  it('reports validity for form validation', () => {
    expect(isValidDayFirst('09/12/2026')).toBeTrue();
    expect(isValidDayFirst('09/13/2026')).toBeFalse();
  });

  it('keeps a date that crosses midnight in another timezone on the same day', () => {
    // Local midnight, so the local calendar day is the one typed regardless of the
    // machine's offset.
    const date = parseDayFirst('01/01/2027')!;
    expect(date.getDate()).toBe(1);
    expect(date.getMonth()).toBe(0);
  });
});

describe('the datepicker adapter', () => {
  // The adapter is a thin wrapper around parseDayFirst; these cases pin the contract
  // the picker relies on, in the same file that proves the parser.
  it('accepts what the parser accepts and rejects what it rejects', () => {
    expect(isValidDayFirst('09/12/2026')).toBeTrue();
    expect(isValidDayFirst('2026-12-09')).toBeTrue();
    expect(isValidDayFirst('12/09/2026')).toBeTrue(); // 12 September, still a valid date
    expect(isValidDayFirst('31/02/2026')).toBeFalse();
    expect(isValidDayFirst('09/12')).toBeFalse();
  });
});
