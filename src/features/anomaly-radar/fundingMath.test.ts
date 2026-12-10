import { describe, expect, it } from 'vitest';
import {
  computeAnnualizedFundingPct,
  getFundingRateVisualMeta,
  sanitizeFundingIntervalHours,
} from './fundingMath';

describe('fundingMath', () => {
  it('classifies normal neutral funding rates without false warning red (#205)', () => {
    for (const rate of [0.0007, 0.0043, 0.0063, 0.0088, 0.01, -0.005, -0.01]) {
      const meta = getFundingRateVisualMeta(rate);
      expect(meta.color).toBe('var(--color-PrimaryText)');
      expect(meta.label).toBe('常规中性');
      expect(meta.isExtreme).toBe(false);
    }
  });

  it('highlights elevated and extreme positive crowding separately from negative short-pays-long (#205)', () => {
    expect(getFundingRateVisualMeta(0.025)).toEqual({
      color: 'var(--color-PrimaryYellow)',
      label: '多头偏拥挤',
      isExtreme: false,
    });
    expect(getFundingRateVisualMeta(0.0842)).toEqual({
      color: 'var(--color-EmphasizeText)',
      label: '极端多头拥挤',
      isExtreme: true,
    });
    expect(getFundingRateVisualMeta(-0.0185)).toEqual({
      color: 'var(--color-Buy)',
      label: '空头付费',
      isExtreme: false,
    });
    expect(getFundingRateVisualMeta(null)).toEqual({
      color: 'var(--color-PrimaryText)',
      label: '',
      isExtreme: false,
    });
  });

  it('computes annualized funding rate using sanitized settlement interval', () => {
    expect(computeAnnualizedFundingPct(0.01, 8)).toBeCloseTo(10.95, 2);
    expect(computeAnnualizedFundingPct(0.01, 4)).toBeCloseTo(21.9, 2);
  });

  it('normalizes funding rate thresholds by settlement interval (1h/4h/8h) and guards fractional <1h hours (#430)', () => {
    // 1h settlement at +0.02% equals +175.2% annualized (equiv 8h +0.16%) -> extreme crowding
    expect(getFundingRateVisualMeta(0.02, 1)).toEqual({
      color: 'var(--color-EmphasizeText)',
      label: '极端多头拥挤',
      isExtreme: true,
    });
    // 4h settlement at +0.015% (equiv 8h +0.03%) -> elevated crowding
    expect(getFundingRateVisualMeta(0.015, 4)).toEqual({
      color: 'var(--color-PrimaryYellow)',
      label: '多头偏拥挤',
      isExtreme: false,
    });
    // 1h settlement at -0.005% (equiv 8h -0.04%) -> short-pays-long
    expect(getFundingRateVisualMeta(-0.005, 1)).toEqual({
      color: 'var(--color-Buy)',
      label: '空头付费',
      isExtreme: false,
    });
    // 1h settlement at -0.01% (equiv 8h -0.08%) -> extreme negative
    expect(getFundingRateVisualMeta(-0.01, 1)).toEqual({
      color: 'var(--color-Buy)',
      label: '空头付费',
      isExtreme: true,
    });
    // Sub-1h invalid interval must not floor to 0 and divide by zero
    expect(sanitizeFundingIntervalHours(0.5)).toBe(8);
    expect(Number.isFinite(computeAnnualizedFundingPct(0.01, 0.5))).toBe(true);
    expect(computeAnnualizedFundingPct(0.01, 0.5)).toBeCloseTo(10.95, 2);
  });
});
