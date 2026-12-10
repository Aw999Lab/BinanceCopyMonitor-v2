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
