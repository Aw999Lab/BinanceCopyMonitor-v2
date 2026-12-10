import { describe, expect, it } from 'vitest';
import {
  clampPrecision,
  formatByPrecision,
  formatCompactDollar,
  formatCompactUsd,
  formatFixed,
  formatLocaleNumber,
  formatPct,
  formatSignedPct,
  formatSmartPrice,
  formatSmartQty,
  formatSymbolPrice,
  isDisplayNegative,
  isFiniteNumber,
  smartPriceDecimals,
  toFiniteNumber,
} from './priceFormat';

describe('priceFormat', () => {
  it('formats ticker symbols using their exact Futures tick precision (#198)', () => {
    expect(formatSymbolPrice(96420.5, 'BTCUSDT')).toBe('96,420.5');
    expect(formatSymbolPrice(3620.2, 'ETHUSDT')).toBe('3,620.20');
    expect(formatSymbolPrice(0.1521, 'DOGEUSDT')).toBe('0.15210');
    expect(formatSymbolPrice(210.5, 'SOLUSDT')).toBe('210.50');
    expect(formatSymbolPrice(2.35, 'XRPUSDT')).toBe('2.3500');
    expect(formatSymbolPrice(0.0085123, '1000PEPEUSDT')).toBe('0.0085123');
  });

  it('preserves trailing zeros in formatSmartPrice and supports sub-cent coins + paired endpoints (#198)', () => {
    expect(formatSmartPrice(51398.34)).toBe('51,398.34');
    expect(formatSmartPrice(52490.3)).toBe('52,490.30');
    expect(formatSmartPrice(1425.3)).toBe('1,425.30');
    expect(formatSmartPrice(2.35)).toBe('2.3500');
    expect(formatSmartPrice(0.152)).toBe('0.15200');
    expect(formatSmartPrice(0.0085123, undefined, '1000PEPEUSDT')).toBe('0.0085123');
    expect(formatSmartPrice(0.0000123)).toBe('0.00001230');

    // Paired endpoints crossing a magnitude boundary keep identical decimal places via shared override
    const shared = smartPriceDecimals(100.1);
    expect(formatSmartPrice(99.8, shared)).toBe('99.80');
    expect(formatSmartPrice(100.2, shared)).toBe('100.20');
  });

  it('guards non-finite value or precision inputs without throwing RangeError', () => {
    expect(formatByPrecision(Number.NaN, 2)).toBe('--');
    expect(formatByPrecision(123.4, Number.NaN)).toBe('123.40');
    expect(formatByPrecision(123.4, Number.POSITIVE_INFINITY)).toBe('123.40');
    expect(formatSmartPrice(Number.POSITIVE_INFINITY)).toBe('--');
    expect(formatSmartPrice(123.4, Number.NaN)).toBe('123.40');
  });

  it('guards formatFixed, formatPct, formatSignedPct, formatLocaleNumber, formatCompactUsd against null/undefined/NaN/Infinity (#266)', () => {
    expect(isFiniteNumber(0)).toBe(true);
    expect(isFiniteNumber(Number.NaN)).toBe(false);
    expect(isFiniteNumber(undefined)).toBe(false);
    expect(isFiniteNumber(null)).toBe(false);
    expect(toFiniteNumber(Number.POSITIVE_INFINITY, 42)).toBe(42);
    expect(clampPrecision(-3, 2, 20)).toBe(0);
    expect(clampPrecision(150, 2, 20)).toBe(20);
    expect(clampPrecision(Number.NaN, 3, 20)).toBe(3);

    expect(formatFixed(undefined, 2)).toBe('--');
    expect(formatFixed(null, 2)).toBe('--');
    expect(formatFixed(Number.NaN, 2)).toBe('--');
    expect(formatFixed(Number.NEGATIVE_INFINITY, 2)).toBe('--');
    expect(formatFixed(1.2345, 99)).toBe((1.2345).toFixed(20));

    expect(formatPct(undefined, 1)).toBe('--');
    expect(formatPct(12.345, 1)).toBe('12.3%');
    expect(formatSignedPct(Number.NaN, 2)).toBe('--');
    expect(formatSignedPct(1.5, 2)).toBe('+1.50%');
    expect(formatSignedPct(-1.5, 2)).toBe('-1.50%');

    expect(formatLocaleNumber(undefined, { maximumFractionDigits: 2 })).toBe('--');
    expect(formatLocaleNumber(1234.567, { minimumFractionDigits: 2, maximumFractionDigits: 2 })).toBe('1,234.57');
    expect(formatCompactUsd(Number.NaN)).toBe('--');
    expect(formatCompactUsd(1_500_000)).toBe('1.50M');
  });

  it('normalizes negative-zero across formatters and preserves sub-cent unknown symbol precision (#292)', () => {
    expect(formatFixed(-0.0001, 2)).toBe('0.00');
    expect(formatFixed(-0.4, 0)).toBe('0');
    expect(formatPct(-0.004, 2)).toBe('0.00%');
    expect(formatSignedPct(-0.004, 2)).toBe('+0.00%');
    expect(formatSignedPct(-0.00004, 4)).toBe('+0.0000%');
    expect(
      formatLocaleNumber(-0.0001, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    ).toBe('0.00');
    expect(formatByPrecision(-0.0001, 2)).toBe('0.00');
    expect(formatCompactUsd(-0.1)).toBe('0');
    expect(formatCompactDollar(-0.1)).toBe('$0');
    expect(formatCompactDollar(-54_100_000)).toBe('-$54.10M');
    expect(isDisplayNegative(-0.004, 2)).toBe(false);
    expect(isDisplayNegative(-0.005, 2)).toBe(true);
    expect(isDisplayNegative(-0.00004, 4)).toBe(false);

    expect(formatSymbolPrice(0.0000123, 'MICROCOINUSDT')).toBe('0.00001230');
    expect(formatSymbolPrice(0.0002512, 'NEIROUSDT')).toBe('0.0002512');
    expect(formatSymbolPrice(0.00025, '1000SHIBUSDT')).toBe('0.0002500');
    expect(formatSmartQty(0.0004, 'BTCUSDT')).toBe('0.0004');
    expect(formatSmartQty(-0.0000001, 'BTCUSDT')).toBe('0.000000');
    expect(formatSmartQty(0.004, 'MICROCOINUSDT', 1)).toBe('0.0040');
    expect(formatSmartQty(125000, '1000PEPEUSDT')).toBe('125,000');
  });

  it('preserves integer-step qty precision, unlisted 3-decimal qty, and compact USD rounding carry (#429)', () => {
    expect(formatSmartQty(500, 'DOGEUSDT')).toBe('500');
    expect(formatSmartQty(50, '1000PEPEUSDT')).toBe('50');
    expect(formatSmartQty(150.125, 'BCHUSDT')).toBe('150.125');
    expect(formatSmartQty(0, 'BCHUSDT')).toBe('0.000');
    expect(formatCompactUsd(999_999)).toBe('1.00M');
    expect(formatCompactUsd(999_999_999)).toBe('1.00B');
    expect(formatCompactUsd(999.6)).toBe('1.0K');
    expect(formatCompactDollar(-999_999)).toBe('-$1.00M');
  });
});
