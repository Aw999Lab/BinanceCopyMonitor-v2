import { describe, expect, it } from 'vitest';
import {
  formatByPrecision,
  formatSmartPrice,
  formatSymbolPrice,
  smartPriceDecimals,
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
});
