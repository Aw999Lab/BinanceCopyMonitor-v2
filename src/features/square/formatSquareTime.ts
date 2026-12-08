const RELATIVE_TIME_UNIT_MAP: Record<string, string> = {
  s: '秒前',
  sec: '秒前',
  secs: '秒前',
  second: '秒前',
  seconds: '秒前',
  m: '分钟前',
  min: '分钟前',
  mins: '分钟前',
  minute: '分钟前',
  minutes: '分钟前',
  h: '小时前',
  hr: '小时前',
  hrs: '小时前',
  hour: '小时前',
  hours: '小时前',
  d: '天前',
  day: '天前',
  days: '天前',
  w: '周前',
  wk: '周前',
  wks: '周前',
  week: '周前',
  weeks: '周前',
  mo: '个月前',
  mos: '个月前',
  month: '个月前',
  months: '个月前',
  y: '年前',
  yr: '年前',
  yrs: '年前',
  year: '年前',
  years: '年前',
};

const EN_MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/** Formats an epoch timestamp (seconds or milliseconds) into Simplified Chinese relative/date text. */
export function formatSquareTime(ts: number, nowMs: number = Date.now()): string {
  if (!Number.isFinite(ts) || ts <= 0) return '--';
  const normalizedSec = ts > 1_000_000_000_000 ? Math.floor(ts / 1000) : Math.floor(ts);
  const diffSec = Math.max(0, Math.floor(nowMs / 1000) - normalizedSec);
  if (diffSec < 60) return `${Math.max(1, diffSec)}秒前`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}小时前`;
  const d = new Date(normalizedSec * 1000);
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Normalizes English relative/short time labels from Binance Square into Simplified Chinese. */
export function normalizeCommentTimeLabelZh(label: string): string {
  const trimmed = label.trim();
  if (!trimmed || trimmed === '--') return '--';
  if (/^just\s*now$/i.test(trimmed)) return '刚刚';
  if (/^yesterday$/i.test(trimmed)) return '昨天';

  const agoMatch = trimmed.match(/^(\d+)\s*([a-z]+)\s+ago$/i);
  if (agoMatch) {
    const unitZh = RELATIVE_TIME_UNIT_MAP[agoMatch[2].toLowerCase()];
    if (unitZh) {
      return `${agoMatch[1]}${unitZh}`;
    }
  }

  const monthDayMatch = trimmed.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+(\d{1,2})$/i);
  if (monthDayMatch) {
    const month = EN_MONTH_MAP[monthDayMatch[1].toLowerCase()];
    if (month) {
      return `${month}-${monthDayMatch[2].padStart(2, '0')}`;
    }
  }

  return trimmed;
}

/** Formats a Square comment timestamp consistently in Simplified Chinese. */
export function formatSquareCommentTime(
  commentTimestampMs: number,
  commentTimeLabel: string,
  nowMs: number = Date.now(),
): string {
  if (Number.isFinite(commentTimestampMs) && commentTimestampMs > 0) {
    return formatSquareTime(commentTimestampMs, nowMs);
  }
  return normalizeCommentTimeLabelZh(commentTimeLabel);
}
