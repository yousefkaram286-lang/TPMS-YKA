/**
 * Presentation-only localisation for the PDF reports.
 *
 * Nothing here touches stored values: it only changes how a date, a number or a
 * unit is spelled on the page. Arabic reports use Arabic-Indic digits, Arabic
 * separators, Arabic month names and Arabic units; English reports keep Latin
 * digits, "10 Dec 2026", "30 min", "2 h", "kg" and "m³".
 */
export type PdfLang = 'en' | 'ar';

const NBSP = '\u00A0';
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ARABIC_LETTER = /[\u0600-\u06FF]/;
// A string that is only a number, a ratio, a range, a percentage or a time.
const NUMERIC_ONLY = /^[\d\s.,%:×x/–—+-]*\d[\d\s.,%:×x/–—+-]*$/;
// A number followed by one unit.
const NUMBER_UNIT = /^(-?[\d.,]*\d)(\s?)(kg|m³|m3|L|min|hrs|hr|h|m)$/;

export function toArabicDigits(text: string): string {
  return text.replace(/\d/g, d => AR_DIGITS[Number(d)]);
}

/**
 * Thousands separators for a number-like token, per report language: "1400" ->
 * "1,400", "282226.5" -> "282,226.5", "1047.50%" -> "1,047.50%". Only the integer
 * part of a plain number is grouped; anything with letters, a code, a date or a
 * range is left exactly as it is. The value itself never changes.
 */
export function groupDigits(text: string, lang: PdfLang): string {
  const match = /^(-?)(\d+)(\.\d+)?(%?)$/.exec(text.trim());
  if (!match) return text;
  const [, sign, whole, fraction = '', percent = ''] = match;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'ar' ? '٬' : ',');
  const decimal = fraction ? (lang === 'ar' ? '٫' : '.') + fraction.slice(1) : '';
  return sign + grouped + decimal + (percent ? (lang === 'ar' ? '٪' : '%') : '');
}

/** Arabic separators for a string that is already known to be a number-like token. */
function arabicNumber(text: string): string {
  return toArabicDigits(text).replace(/,/g, '٬').replace(/\./g, '٫').replace(/%/g, '٪');
}

/** "2026-12-10" → "10 Dec 2026" / "١٠ ديسمبر ٢٠٢٦". The spaces are non-breaking so a date never wraps. */
export function formatPdfDate(iso: string, lang: PdfLang, joiner: string = NBSP): string {
  const match = ISO_DATE.exec(iso ?? '');
  if (!match) return iso ?? '';
  const [, year, month, day] = match;
  const monthIndex = Number(month) - 1;
  if (monthIndex < 0 || monthIndex > 11) return iso;
  const dayNumber = String(Number(day));
  return lang === 'ar'
    ? [arabicNumber(dayNumber), AR_MONTHS[monthIndex], arabicNumber(year)].join(joiner)
    : [dayNumber, EN_MONTHS[monthIndex], year].join(joiner);
}

/** A duration: English "30 min" / "2 h", Arabic "٣٠ دقيقة" / "٢ ساعة". */
export function formatPdfDuration(value: number, unit: 'min' | 'h', lang: PdfLang): string {
  const text = groupDigits(String(Number.isInteger(value) ? value : Number(value.toFixed(2))), lang);
  if (lang === 'ar') return toArabicDigits(text) + NBSP + (unit === 'min' ? 'دقيقة' : 'ساعة');
  return text + NBSP + unit;
}

const AR_UNITS: Record<string, string> = { kg: 'كجم', 'm³': 'م³', m3: 'م³', L: 'لتر', min: 'دقيقة', h: 'ساعة', hr: 'ساعة', hrs: 'ساعة', m: 'دقيقة' };
const EN_UNITS: Record<string, string> = { m3: 'm³', hr: 'h', hrs: 'h' };

/**
 * One piece of text as it is printed. Idempotent: text that already carries
 * Arabic-Indic digits is left alone.
 *
 * Arabic: a string that contains Arabic letters has every digit converted (it
 * is a translated phrase such as "صفحة 1" or "العينة 3"); a Latin string is
 * converted only when the whole string is a number, a date, a number with a
 * unit or a bare unit, so names, codes and references keep their own digits.
 * English: only an ISO date is respelled.
 */
export function localizePdfText(text: string, lang: PdfLang): string {
  if (typeof text !== 'string' || text === '') return text;
  const trimmed = text.trim();
  if (ISO_DATE.test(trimmed)) {
    if (lang === 'en') return formatPdfDate(trimmed, lang, ' ');
    // Dense Arabic tables use the numeric day-first date Egyptian readers write
    // ("٠٩/١٢/٢٠٢٦"); the long form would wrap into three lines in a narrow column.
    const [year, month, day] = trimmed.split('-');
    return toArabicDigits(`${day}/${month}/${year}`);
  }
  if (lang === 'en') {
    const unit = NUMBER_UNIT.exec(trimmed);
    if (unit) {
      const value = groupDigits(unit[1], 'en');
      // Keep the spacing the report already used; only the unit name is respelled.
      return value + (unit[2] || ' ') + (EN_UNITS[unit[3]] ?? unit[3]);
    }
    return NUMERIC_ONLY.test(trimmed) ? groupDigits(trimmed, 'en') : text;
  }
  if (ARABIC_LETTER.test(text)) {
    // A digit run touching Latin letters or a hyphen is part of a code ("RPT-I0CPG6"), not a number.
    return text.replace(/(?<![A-Za-z0-9-])\d[\d.,]*\d(?![A-Za-z])|(?<![A-Za-z0-9-])\d(?![A-Za-z0-9])/g, token => arabicNumber(token));
  }
  const groupedOnly = NUMERIC_ONLY.test(trimmed) ? groupDigits(trimmed, 'ar') : null;
  const unit = NUMBER_UNIT.exec(trimmed);
  if (unit) return arabicNumber(groupDigits(unit[1], 'ar')) + NBSP + (AR_UNITS[unit[3]] ?? unit[3]);
  if (AR_UNITS[trimmed] && /^(kg|m³|m3|L)$/.test(trimmed)) return AR_UNITS[trimmed];
  if (groupedOnly !== null) return toArabicDigits(groupedOnly).replace(/,/g, '٬').replace(/\./g, '٫').replace(/%/g, '٪');
  return text;
}
