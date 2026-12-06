import { describe, expect, it } from 'vitest';
import { computeSignature, normalizeError } from './file-issues.mjs';

describe('dogfood file-issues deduplication', () => {
  it('produces identical normalized error and signature when live price snapshots differ', () => {
    const errA =
      'Ticker price did not tick within 10s (single snapshot: 44,772.3:BTCUSDT 44,772.3|ETHUSDT 2,410.5)';
    const errB =
      'Ticker price did not tick within 10s (single snapshot: 44,789.3:BTCUSDT 44,789.3|ETHUSDT 2,411.0)';

    const normA = normalizeError(errA);
    const normB = normalizeError(errB);

    expect(normA).toBe(normB);
    expect(normA).not.toContain('44,772.3');
    expect(normA).not.toContain('44,789.3');
    expect(computeSignature('futures-kline', normA, 'v0.4.2')).toBe(
      computeSignature('futures-kline', normB, 'v0.4.2'),
    );
  });

  it('strips ANSI color escape sequences and dynamic PIDs/timestamps/durations', () => {
    const raw =
      '\u001b[2m  - waiting for getByText(\'项目表现\') PID=12345 at 2026-12-06T10:53:29Z after 20000ms\u001b[22m';
    const norm = normalizeError(raw);
    expect(norm).not.toContain('\u001b');
    expect(norm).toContain('PID=<n>');
    expect(norm).toContain('<ts>');
    expect(norm).toContain('<n>ms');
  });

  it('keeps distinct failure modes under distinct signatures', () => {
    const normA = normalizeError("locator.waitFor: Timeout 20000ms exceeded.");
    const normB = normalizeError('All endpoints failed: timeout');
    expect(computeSignature('copy-trading', normA, 'v0.4.2')).not.toBe(
      computeSignature('copy-trading', normB, 'v0.4.2'),
    );
  });
});
