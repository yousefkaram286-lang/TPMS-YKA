import { toNullableNumber } from './number-input.util';

describe('toNullableNumber', () => {
  it('treats an empty control as "not entered", not as zero', () => {
    expect(toNullableNumber('')).toBeNull();
    expect(toNullableNumber('   ')).toBeNull();
    expect(toNullableNumber(null)).toBeNull();
    expect(toNullableNumber(undefined)).toBeNull();
  });

  it('keeps a real zero a zero', () => {
    expect(toNullableNumber(0)).toBe(0);
    expect(toNullableNumber('0')).toBe(0);
  });

  it('reads numbers and numeric strings', () => {
    expect(toNullableNumber(12.5)).toBe(12.5);
    expect(toNullableNumber('12.5')).toBe(12.5);
    expect(toNullableNumber('0042')).toBe(42);
  });

  it('rejects text that is not a number', () => {
    expect(toNullableNumber('abc')).toBeNull();
    expect(toNullableNumber(NaN)).toBeNull();
    expect(toNullableNumber(Infinity)).toBeNull();
    expect(toNullableNumber({})).toBeNull();
  });

  it('keeps negative values so the min validator can reject them', () => {
    expect(toNullableNumber(-5)).toBe(-5);
  });
});
