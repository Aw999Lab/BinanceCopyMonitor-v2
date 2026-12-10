import { describe, expect, it } from 'vitest';
import {
  formatSquareCommentTime,
  formatSquareTime,
  normalizeCommentTimeLabelZh,
} from './formatSquareTime';

describe('formatSquareTime', () => {
  const nowMs = 1_796_760_000_000; // 2026-12-08

  it('formats seconds and milliseconds inputs identically in Simplified Chinese', () => {
    expect(formatSquareTime(Math.floor((nowMs - 20_000) / 1000), nowMs)).toBe('20秒前');
    expect(formatSquareTime(nowMs - 20_000, nowMs)).toBe('20秒前');
    expect(formatSquareTime(nowMs - 15 * 60_000, nowMs)).toBe('15分钟前');
    expect(formatSquareTime(nowMs - 3 * 3_600_000, nowMs)).toBe('3小时前');
    expect(formatSquareTime(0, nowMs)).toBe('--');
    expect(formatSquareTime(Number.NaN, nowMs)).toBe('--');
  });

  it('formats timestamps older than 24h as M-DD HH:mm', () => {
    const oldMs = nowMs - 2 * 86_400_000;
    const d = new Date(oldMs);
    const expected = `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    expect(formatSquareTime(oldMs, nowMs)).toBe(expected);
  });

  it('includes year for cross-year timestamps and returns 刚刚 for future timestamps (#480)', () => {
    const prevYearMs = new Date(2025, 11, 5, 14, 30).getTime();
    expect(formatSquareTime(prevYearMs, nowMs)).toBe('2025-12-05 14:30');
    expect(formatSquareTime(nowMs + 15_000, nowMs)).toBe('刚刚');
  });
});

describe('normalizeCommentTimeLabelZh', () => {
  it('translates Binance Square English relative time labels into Simplified Chinese', () => {
    expect(normalizeCommentTimeLabelZh('1 hrs ago')).toBe('1小时前');
    expect(normalizeCommentTimeLabelZh('13 hrs ago')).toBe('13小时前');
    expect(normalizeCommentTimeLabelZh('29 mins ago')).toBe('29分钟前');
    expect(normalizeCommentTimeLabelZh('1 min ago')).toBe('1分钟前');
    expect(normalizeCommentTimeLabelZh('12 secs ago')).toBe('12秒前');
    expect(normalizeCommentTimeLabelZh('2 days ago')).toBe('2天前');
    expect(normalizeCommentTimeLabelZh('a minute ago')).toBe('1分钟前');
    expect(normalizeCommentTimeLabelZh('an hour ago')).toBe('1小时前');
    expect(normalizeCommentTimeLabelZh('a day ago')).toBe('1天前');
    expect(normalizeCommentTimeLabelZh('Just now')).toBe('刚刚');
    expect(normalizeCommentTimeLabelZh('Yesterday')).toBe('昨天');
    expect(normalizeCommentTimeLabelZh('Dec 5')).toBe('12-05');
    expect(normalizeCommentTimeLabelZh('Dec 5, 2025')).toBe('2025-12-05');
    expect(normalizeCommentTimeLabelZh('2025-12-05')).toBe('2025-12-05');
    expect(normalizeCommentTimeLabelZh('2025/01/09')).toBe('2025-1-09');
  });

  it('preserves already-localized Chinese labels and empty placeholders', () => {
    expect(normalizeCommentTimeLabelZh('15分钟前')).toBe('15分钟前');
    expect(normalizeCommentTimeLabelZh('--')).toBe('--');
    expect(normalizeCommentTimeLabelZh('  ')).toBe('--');
  });
});

describe('formatSquareCommentTime', () => {
  const nowMs = 1_796_760_000_000;

  it('prefers numeric comment_timestamp_ms over English comment_time_label', () => {
    expect(formatSquareCommentTime(nowMs - 3_600_000, '1 hrs ago', nowMs)).toBe('1小时前');
    expect(formatSquareCommentTime(nowMs - 31 * 60_000, '31 mins ago', nowMs)).toBe('31分钟前');
  });

  it('falls back to Chinese-normalized comment_time_label when timestamp is missing', () => {
    expect(formatSquareCommentTime(0, '1 hrs ago', nowMs)).toBe('1小时前');
    expect(formatSquareCommentTime(-1, '5 mins ago', nowMs)).toBe('5分钟前');
  });
});
