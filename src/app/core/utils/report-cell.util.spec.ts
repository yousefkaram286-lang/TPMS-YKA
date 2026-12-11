import { reportCellText } from './report-cell.util';

describe('report cell text', () => {
  const translate = (key: string) => `T(${key})`;
  const formatNumber = (value: number) => value.toFixed(2);

  it('formats a number instead of printing it raw', () => {
    expect(reportCellText(1234.5, translate, formatNumber)).toBe('1234.50');
  });

  it('translates a note key so the PDF says why a figure is missing', () => {
    expect(reportCellText('reports.note.missingPrice', translate, formatNumber)).toBe('T(reports.note.missingPrice)');
  });

  it('prints plain text unchanged', () => {
    expect(reportCellText('Cement', translate, formatNumber)).toBe('Cement');
  });

  it('prints nothing for an absent value, never a zero', () => {
    expect(reportCellText(undefined, translate, formatNumber)).toBe('');
    expect(reportCellText(null, translate, formatNumber)).toBe('');
  });

  it('keeps a genuine zero as a zero', () => {
    expect(reportCellText(0, translate, formatNumber)).toBe('0.00');
  });
});
