export const DEFAULT_FUNDING_INTERVAL_HOURS = 8;

export interface FundingRateVisualMeta {
  color: string;
  label: string;
  isExtreme: boolean;
}

/**
 * Classify funding rate into trader-semantic color & concise caption, normalized
 * to an 8h-equivalent settlement rate so 1h/4h high-frequency contracts use the
 * same annualized crowding thresholds:
 * - [-0.01%, +0.02%] (8h equiv): normal neutral range -> primary text
 * - (+0.02%, +0.05%) (8h equiv): elevated long crowding -> amber hint
 * - >= +0.05% (8h equiv): extreme long crowding -> emphasize warning
 * - < -0.01% (8h equiv): negative short-pays-long -> buy/bullish green
 */
export function getFundingRateVisualMeta(
  fundingRatePct?: number | null,
  fundingIntervalHours?: number | null,
): FundingRateVisualMeta {
  if (typeof fundingRatePct !== 'number' || !Number.isFinite(fundingRatePct)) {
    return { color: 'var(--color-PrimaryText)', label: '', isExtreme: false };
  }
  const hours = sanitizeFundingIntervalHours(fundingIntervalHours);
  const equiv8hRatePct = fundingRatePct * (DEFAULT_FUNDING_INTERVAL_HOURS / hours);
  if (equiv8hRatePct >= 0.05) {
    return { color: 'var(--color-EmphasizeText)', label: '极端多头拥挤', isExtreme: true };
  }
  if (equiv8hRatePct > 0.02) {
    return { color: 'var(--color-PrimaryYellow)', label: '多头偏拥挤', isExtreme: false };
  }
  if (equiv8hRatePct < -0.01) {
    return { color: 'var(--color-Buy)', label: '空头付费', isExtreme: equiv8hRatePct <= -0.05 };
  }
  return { color: 'var(--color-PrimaryText)', label: '常规中性', isExtreme: false };
}

export function sanitizeFundingIntervalHours(hours?: number | null): number {
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours < 1 || hours > 24) {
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
