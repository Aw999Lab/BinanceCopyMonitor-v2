const TIME_ZH_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** Format a localized `HH:MM:SS` time string for valid positive epoch ms, else `fallback`. */
export function formatTimeZh(ms: unknown, fallback = '--'): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return fallback;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return fallback;
  return TIME_ZH_FORMATTER.format(d);
}

/** Format `HH:MM:SS` countdown until `nextFundingTimeMs`, clamping elapsed settlements to `00:00:00`. */
export function formatFundingCountdown(
  nextFundingTimeMs: unknown,
  nowMs: number = Date.now(),
  fallback = '--:--:--',
): string {
  if (typeof nextFundingTimeMs !== 'number' || !Number.isFinite(nextFundingTimeMs) || nextFundingTimeMs <= 0) {
    return fallback;
  }
  const remainingSec = Math.max(0, Math.floor((nextFundingTimeMs - nowMs) / 1000));
  const hours = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Return compact local timezone offset tag (e.g. `UTC+8`, `UTC-5`, `UTC+5:30`). */
export function formatLocalUtcOffsetLabel(date: Date = new Date()): string {
  const offsetEastMin = -date.getTimezoneOffset();
  if (!Number.isFinite(offsetEastMin)) return 'UTC';
  if (offsetEastMin === 0) return 'UTC+0';
  const sign = offsetEastMin > 0 ? '+' : '-';
  const absMin = Math.abs(offsetEastMin);
  const h = Math.floor(absMin / 60);
  const m = absMin % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${String(m).padStart(2, '0')}`;
}
