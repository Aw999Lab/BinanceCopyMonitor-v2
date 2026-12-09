export const DEFAULT_FUNDING_INTERVAL_HOURS = 8;

export interface FundingRateVisualMeta {
  color: string;
  label: string;
  isExtreme: boolean;
}

/**
 * Classify funding rate into trader-semantic color & concise caption:
 * - [-0.01%, +0.02%]: normal neutral range -> primary text (avoid false red/bear alarm)
 * - (+0.02%, +0.05%): elevated long crowding -> amber hint
 * - >= +0.05%: extreme long crowding -> emphasize warning
 * - < -0.01%: negative short-pays-long -> buy/bullish green
 */
export function getFundingRateVisualMeta(
  fundingRatePct?: number | null,
): FundingRateVisualMeta {
  if (typeof fundingRatePct !== 'number' || !Number.isFinite(fundingRatePct)) {
    return { color: 'var(--color-PrimaryText)', label: '', isExtreme: false };
  }
  if (fundingRatePct >= 0.05) {
    return { color: 'var(--color-EmphasizeText)', label: '极端多头拥挤', isExtreme: true };
  }
  if (fundingRatePct > 0.02) {
    return { color: 'var(--color-PrimaryYellow)', label: '多头偏拥挤', isExtreme: false };
  }
  if (fundingRatePct < -0.01) {
    return { color: 'var(--color-Buy)', label: '空头付费', isExtreme: fundingRatePct <= -0.05 };
  }
  return { color: 'var(--color-PrimaryText)', label: '常规中性', isExtreme: false };
}

export function sanitizeFundingIntervalHours(hours?: number | null): number {
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0 || hours > 24) {
    return DEFAULT_FUNDING_INTERVAL_HOURS;
  }
  return Math.floor(hours);
}

export function computeAnnualizedFundingPct(
  fundingRatePct: number,
  fundingIntervalHours?: number | null,
): number {
  if (!Number.isFinite(fundingRatePct)) return 0;
  const hours = sanitizeFundingIntervalHours(fundingIntervalHours);
  return fundingRatePct * (24 / hours) * 365;
}
