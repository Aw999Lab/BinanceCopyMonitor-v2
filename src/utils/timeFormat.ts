/** Format a localized `HH:MM:SS` time string for valid positive epoch ms, else `fallback`. */
export function formatTimeZh(ms: unknown, fallback = '--'): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return fallback;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}
