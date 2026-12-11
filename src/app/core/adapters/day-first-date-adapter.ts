import { Injectable } from '@angular/core';
import { NativeDateAdapter } from '@angular/material/core';
import { parseDayFirst } from '../utils/day-first-date.util';

/**
 * The datepicker's parser, with the day-first rule made explicit.
 *
 * NativeDateAdapter.parse reads typed text through a locale-driven parser. The app
 * pins dd/MM/yyyy in DATE_FORMATS, which is usually enough, but the rule that
 * 09/12/2026 is 9 December is load-bearing enough to live in one tested function
 * rather than in whatever the platform locale does that day (IV-04).
 *
 * Everything else - formatting, month names, the calendar itself - stays the native
 * adapter's.
 */
@Injectable()
export class DayFirstDateAdapter extends NativeDateAdapter {
  override parse(value: unknown, parseFormat?: unknown): Date | null {
    if (typeof value === 'string') {
      const text = value.trim();
      if (!text) return null;
      const parsed = parseDayFirst(text);
      // A string this app cannot read unambiguously is rejected here rather than
      // handed to a parser that might guess a different day.
      if (parsed) return parsed;
      if (/\d/.test(text)) return null;
      return super.parse(value as never, parseFormat as never) as Date | null;
    }
    return super.parse(value as never, parseFormat as never) as Date | null;
  }
}
