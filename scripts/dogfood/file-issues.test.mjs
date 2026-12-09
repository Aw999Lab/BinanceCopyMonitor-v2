import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { computeSignature, compareSemverTags, isHarnessEnvError, normalizeError, runCli, summarizeErrorZh } from './file-issues.mjs';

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

  it('skips filing product bugs when launch-smoke fails due to missing playwright-core dependency', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-file-issues-'));
    const reportPath = path.join(tmpDir, 'report.json');
    try {
      fs.writeFileSync(
        reportPath,
        JSON.stringify({
          runId: '20261206-125433',
          version: 'v0.4.6',
          status: 'failed',
          launchFailure:
            "LAUNCH SMOKE FAILED: CDP endpoint 127.0.0.1:9333 unreachable or #root empty after 30s. Details: Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'playwright-core' imported from scripts/dogfood/lib/cdp.mjs",
          consoleErrors: [],
          pageErrors: [],
          scenarios: [],
        }),
        'utf8',
      );
      const logs = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((msg) => logs.push(String(msg)));
      try {
        runCli(['--report', reportPath, '--dry-run']);
      } finally {
        spy.mockRestore();
      }
      const parsed = JSON.parse(logs.at(-1));
      expect(parsed.actions).toHaveLength(1);
      expect(parsed.actions[0].action).toBe('skipped-harness-env-error');
      expect(isHarnessEnvError('panicked at there is no reactor running')).toBe(false);
      expect(isHarnessEnvError('CDP endpoint 127.0.0.1:9333 unreachable or #root empty after 30s')).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('always produces Chinese issue title summaries without leaking raw English Playwright errors', () => {
    const samples = [
      'locator.waitFor: Timeout <n>ms exceeded.',
      'page.evaluate: Target page, context or browser has been closed',
      'Sandbox process exited during/after scenarios',
      'CDP endpoint <num>.<num>:9333 unreachable or #root empty after 30s',
      'Unexpected unknown english stack error without keywords',
    ];
    for (const raw of samples) {
      const zh = summarizeErrorZh(raw);
      expect(zh).toMatch(/[\u4e00-\u9fa5]/);
      expect(zh).not.toMatch(/[A-Za-z]{4,}/);
    }
  });

  it('skips filing stale-version issues when report.version lags behind latestReleaseTag', () => {
    expect(compareSemverTags('v0.5.15', 'v0.5.16')).toBe(-1);
    expect(compareSemverTags('v0.5.16', 'v0.5.16')).toBe(0);
    expect(compareSemverTags('v0.5.17', 'v0.5.16')).toBe(1);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-file-issues-stale-'));
    const reportPath = path.join(tmpDir, 'report.json');
    try {
      fs.writeFileSync(
        reportPath,
        JSON.stringify({
          runId: '20261209-011846',
          version: 'v0.5.15',
          status: 'failed',
          scenarios: [
            { name: 'square', status: 'failed', error: 'locator.click: Timeout 8000ms exceeded.' },
          ],
        }),
        'utf8',
      );
      const logs = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((msg) => logs.push(String(msg)));
      try {
        runCli(['--report', reportPath, '--latest-tag', 'v0.5.16', '--dry-run']);
      } finally {
        spy.mockRestore();
      }
      const parsed = JSON.parse(logs.at(-1));
      expect(parsed.actions).toHaveLength(1);
      expect(parsed.actions[0].action).toBe('skipped-stale-release-version');
      expect(parsed.actions[0].latestReleaseTag).toBe('v0.5.16');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
