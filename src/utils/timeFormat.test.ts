import { describe, expect, it } from 'vitest';
import {
  formatFundingCountdown,
  formatLocalUtcOffsetLabel,
  formatTimeZh,
} from './timeFormat';

describe('timeFormat (#602)', () => {
  it('formats valid epoch ms and guards invalid values in formatTimeZh', () => {
    expect(formatTimeZh(NaN)).toBe('--');
    expect(formatTimeZh(0)).toBe('--');
    expect(formatTimeZh(-1000)).toBe('--');
    expect(formatTimeZh(1_796_426_900_000)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('formats funding settlement countdown as HH:MM:SS and clamps past settlements', () => {
    const now = 1_700_000_000_000;
    expect(formatFundingCountdown(now + 3_723_000, now)).toBe('01:02:03');
    expect(formatFundingCountdown(now - 5_000, now)).toBe('00:00:00');
    expect(formatFundingCountdown(0, now)).toBe('--:--:--');
    expect(formatFundingCountdown(Number.NaN, now)).toBe('--:--:--');
  });

  it('formats local timezone UTC offset label cleanly', () => {
    const label = formatLocalUtcOffsetLabel();
    expect(label).toMatch(/^UTC[+-]\d+(?::\d{2})?$/);
  });
});
