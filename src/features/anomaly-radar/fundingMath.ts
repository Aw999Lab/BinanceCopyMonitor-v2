export const DEFAULT_FUNDING_INTERVAL_HOURS = 8;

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
