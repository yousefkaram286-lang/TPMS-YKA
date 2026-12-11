import { formatPdfDate, formatPdfDuration, groupDigits, localizePdfText } from './pdf-locale.util';

const NBSP = '\u00A0';

describe('pdf-locale.util', () => {
  it('spells dates day-first in each report language', () => {
    expect(formatPdfDate('2026-12-10', 'en')).toBe(`10${NBSP}Dec${NBSP}2026`);
    expect(formatPdfDate('2026-09-03', 'en')).toBe(`3${NBSP}Sep${NBSP}2026`);
    expect(formatPdfDate('2026-12-10', 'ar')).toBe(`١٠${NBSP}ديسمبر${NBSP}٢٠٢٦`);
  });

  it('leaves a value that is not an ISO date alone', () => {
    expect(formatPdfDate('', 'ar')).toBe('');
    expect(formatPdfDate('not a date', 'en')).toBe('not a date');
    expect(formatPdfDate('2026-13-01', 'en')).toBe('2026-13-01');
  });

  it('spells durations with the language unit', () => {
    expect(formatPdfDuration(30, 'min', 'en')).toBe(`30${NBSP}min`);
    expect(formatPdfDuration(2, 'h', 'en')).toBe(`2${NBSP}h`);
    expect(formatPdfDuration(30, 'min', 'ar')).toBe(`٣٠${NBSP}دقيقة`);
    expect(formatPdfDuration(2.5, 'h', 'ar')).toBe(`٢٫٥${NBSP}ساعة`);
    expect(formatPdfDuration(0, 'min', 'ar')).toBe(`٠${NBSP}دقيقة`);
  });

  it('groups thousands in both languages without changing the value', () => {
    expect(groupDigits('1400', 'en')).toBe('1,400');
    expect(groupDigits('282226.5', 'en')).toBe('282,226.5');
    expect(groupDigits('1047.50%', 'en')).toBe('1,047.50%');
    expect(groupDigits('-1234', 'en')).toBe('-1,234');
    expect(groupDigits('999', 'en')).toBe('999');
    expect(groupDigits('1400', 'ar')).toBe('1٬400');
    expect(groupDigits('RPT-I0CPG6', 'en')).toBe('RPT-I0CPG6');
    expect(localizePdfText('1400', 'en')).toBe('1,400');
    expect(localizePdfText('1400', 'ar')).toBe('١٬٤٠٠');
    expect(localizePdfText('0', 'en')).toBe('0');
  });

  it('converts whole-number strings, percentages and units in Arabic', () => {
    expect(localizePdfText('1,050', 'ar')).toBe('١٬٠٥٠');
    expect(localizePdfText('66.7%', 'ar')).toBe('٦٦٫٧٪');
    expect(localizePdfText('3,250 kg', 'ar')).toBe(`٣٬٢٥٠${NBSP}كجم`);
    expect(localizePdfText('2.00 m³', 'ar')).toBe(`٢٫٠٠${NBSP}م³`);
    expect(localizePdfText('kg', 'ar')).toBe('كجم');
    expect(localizePdfText('L', 'ar')).toBe('لتر');
    expect(localizePdfText('2026-12-09', 'ar')).toBe('٠٩/١٢/٢٠٢٦');
  });

  it('converts the digits inside a translated Arabic phrase', () => {
    expect(localizePdfText('صفحة 12', 'ar')).toBe('صفحة ١٢');
    expect(localizePdfText('العينة 3', 'ar')).toBe('العينة ٣');
  });

  it('keeps names, codes and references with their own digits', () => {
    expect(localizePdfText('Fixture Line 1', 'ar')).toBe('Fixture Line 1');
    expect(localizePdfText('RPT-HS6FRP', 'ar')).toBe('RPT-HS6FRP');
    expect(localizePdfText('المرجع: RPT-I0CPG6', 'ar')).toBe('المرجع: RPT-I0CPG6');
    expect(localizePdfText('Block 20', 'ar')).toBe('Block 20');
  });

  it('never turns a dash for "not entered" into a number', () => {
    expect(localizePdfText('—', 'ar')).toBe('—');
    expect(localizePdfText('—', 'en')).toBe('—');
  });

  it('keeps zero as zero', () => {
    expect(localizePdfText('0', 'ar')).toBe('٠');
    expect(localizePdfText('0', 'en')).toBe('0');
  });

  it('is idempotent', () => {
    const once = localizePdfText('1,050', 'ar');
    expect(localizePdfText(once, 'ar')).toBe(once);
    const date = localizePdfText('2026-12-09', 'en');
    expect(localizePdfText(date, 'en')).toBe(date);
  });

  it('English keeps Latin digits, respells only dates and unit names', () => {
    expect(localizePdfText('1,050', 'en')).toBe('1,050');
    expect(localizePdfText('2026-12-09', 'en')).toBe('9 Dec 2026');
    expect(localizePdfText('2 hrs', 'en')).toBe('2 h');
    expect(localizePdfText('3,250 kg', 'en')).toBe('3,250 kg');
  });
});

describe('Arabic thousands separator', () => {
  it('groups Arabic-Indic digits with U+066C, never with a Latin comma and never ungrouped', () => {
    const out = localizePdfText('3250', 'ar');
    expect(out).toBe('٣٬٢٥٠');
    expect([...out].map(ch => ch.codePointAt(0))).toEqual([0x0663, 0x066C, 0x0662, 0x0665, 0x0660]);
    expect(out.includes(',')).toBeFalse();
  });

  it('groups a five-digit cost the same way in a table cell', () => {
    expect(localizePdfText('1625', 'ar')).toBe('١٬٦٢٥');
    expect(localizePdfText('2025', 'ar')).toBe('٢٬٠٢٥');
  });

  it('keeps the Arabic decimal separator for a fraction and the percent sign', () => {
    expect(localizePdfText('282226.5', 'ar')).toBe('٢٨٢٬٢٢٦٫٥');
    expect(localizePdfText('1047.50%', 'ar')).toBe('١٬٠٤٧٫٥٠٪');
  });
});
