import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { classifyGlobalRuntimeFailure, computeSignature, compareSemverTags, isHarnessEnvError, normalizeError, runCli, summarizeErrorZh } from './file-issues.mjs';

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

  it('invokes gh issue create/comment with UTF-8 --body-file instead of inline --body', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-file-issues-bodyfile-'));
    const reportPath = path.join(tmpDir, 'report.json');
    const calls = [];
    const fakeGh = (args) => {
      if (args[0] === 'release' && args[1] === 'list') {
        return JSON.stringify([{ tagName: 'v0.5.16' }]);
      }
      if (args[0] === 'issue' && args[1] === 'list') {
        return '[]';
      }
      const bodyFileIdx = args.indexOf('--body-file');
      const capturedContent =
        bodyFileIdx >= 0 && args[bodyFileIdx + 1] ? fs.readFileSync(args[bodyFileIdx + 1], 'utf8') : null;
      calls.push({ args: [...args], capturedContent, bodyFilePath: args[bodyFileIdx + 1] || null });
      return 'https://github.com/Aw999Lab/bcm-terminal/issues/999';
    };

    try {
      fs.writeFileSync(
        reportPath,
        JSON.stringify({
          runId: '20261209-010000',
          version: 'v0.5.16',
          status: 'failed',
          consoleErrors: [],
          pageErrors: [],
          scenarios: [
            {
              name: 'square',
              status: 'failed',
              error: 'locator.waitFor: Timeout 8000ms exceeded.',
              consoleErrors: [],
            },
          ],
        }),
        'utf8',
      );
      const logs = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((msg) => logs.push(String(msg)));
      try {
        runCli(['--report', reportPath], { ghRunner: fakeGh });
      } finally {
        spy.mockRestore();
      }
      expect(calls).toHaveLength(1);
      expect(calls[0].args).toContain('--body-file');
      expect(calls[0].args).not.toContain('--body');
      expect(calls[0].capturedContent).toContain('<!-- dogfood-sig:');
      expect(fs.existsSync(calls[0].bodyFilePath)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('invokes gh issue comment with UTF-8 --body-file when matching open issue exists', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-file-issues-comment-'));
    const reportPath = path.join(tmpDir, 'report.json');
    const calls = [];
    const fakeGh = (args) => {
      if (args[0] === 'release' && args[1] === 'list') {
        return JSON.stringify([{ tagName: 'v0.5.16' }]);
      }
      if (args[0] === 'issue' && args[1] === 'list') {
        return JSON.stringify([{ number: 777, title: 'existing', comments: [] }]);
      }
      const bodyFileIdx = args.indexOf('--body-file');
      const capturedContent =
        bodyFileIdx >= 0 && args[bodyFileIdx + 1] ? fs.readFileSync(args[bodyFileIdx + 1], 'utf8') : null;
      calls.push({ args: [...args], capturedContent, bodyFilePath: args[bodyFileIdx + 1] || null });
      return 'https://github.com/Aw999Lab/bcm-terminal/issues/777#issuecomment-1';
    };

    try {
      fs.writeFileSync(
        reportPath,
        JSON.stringify({
          runId: '20261209-010001',
          version: 'v0.5.16',
          status: 'failed',
          consoleErrors: [],
          pageErrors: [],
          scenarios: [
            {
              name: 'square',
              status: 'failed',
              error: 'locator.waitFor: Timeout 8000ms exceeded.',
              consoleErrors: [],
            },
          ],
        }),
        'utf8',
      );
      const logs = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((msg) => logs.push(String(msg)));
      try {
        runCli(['--report', reportPath], { ghRunner: fakeGh });
      } finally {
        spy.mockRestore();
      }
      expect(calls).toHaveLength(1);
      expect(calls[0].args.slice(0, 3)).toEqual(['issue', 'comment', '777']);
      expect(calls[0].args).toContain('--body-file');
      expect(calls[0].args).not.toContain('--body');
      expect(calls[0].capturedContent).toContain('持续试用复现');
      expect(fs.existsSync(calls[0].bodyFilePath)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('converges same-cause failures across versions, strips integers/quoted nicknames, blocks short English leakage, and falls back to git tag (#316)', () => {
    // 1. Cross-version signature convergence
    const normA = normalizeError("locator.click: Timeout 8000ms waiting for getByText('带单员甲') with 12 cards (HTTP 502)");
    const normB = normalizeError("locator.click: Timeout 9200ms waiting for getByText('带单员乙') with 18 cards (HTTP 503)");
    expect(normA).toBe(normB);
    expect(normA).not.toContain('带单员甲');
    expect(normA).not.toContain('502');
    expect(computeSignature('copy-trading', normA, 'v0.5.15')).toBe(
      computeSignature('copy-trading', normB, 'v0.5.16'),
    );

    // 2. Short English words (<=4 chars like CDP, API, fail) must not pass into Chinese title
    expect(summarizeErrorZh('接口 fail 异常')).toBe('自动化巡检场景执行失败（详见正文）');
    expect(summarizeErrorZh('页面 API 返回错误')).toBe('自动化巡检场景执行失败（详见正文）');

    // 3. Cross-version comment on existing open issue + git tag fallback when gh release list fails
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-file-issues-xver-'));
    const reportPath = path.join(tmpDir, 'report.json');
    const calls = [];
    const fakeGh = (args) => {
      if (args[0] === 'release' && args[1] === 'list') {
        throw new Error('gh network rate limit');
      }
      if (args[0] === 'issue' && args[1] === 'list') {
        return JSON.stringify([{ number: 888, title: '[自动巡检] 币安广场异常 (v0.5.15)', comments: [] }]);
      }
      const bodyFileIdx = args.indexOf('--body-file');
      const capturedContent =
        bodyFileIdx >= 0 && args[bodyFileIdx + 1] ? fs.readFileSync(args[bodyFileIdx + 1], 'utf8') : null;
      calls.push({ args: [...args], capturedContent });
      return 'https://github.com/Aw999Lab/bcm-terminal/issues/888#issuecomment-1';
    };
    const fakeGitTag = () => 'v0.5.15';

    try {
      fs.writeFileSync(
        reportPath,
        JSON.stringify({
          runId: '20261209-020000',
          version: 'v0.5.16',
          status: 'failed',
          scenarios: [
            { name: 'square', status: 'failed', error: 'locator.waitFor: Timeout 8000ms exceeded.', consoleErrors: [] },
          ],
        }),
        'utf8',
      );
      const logs = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((msg) => logs.push(String(msg)));
      try {
        runCli(['--report', reportPath], { ghRunner: fakeGh, gitTagRunner: fakeGitTag });
      } finally {
        spy.mockRestore();
      }
      expect(calls).toHaveLength(1);
      expect(calls[0].args.slice(0, 3)).toEqual(['issue', 'comment', '888']);
      expect(calls[0].capturedContent).toContain('v0.5.16');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('writes --body-file inside an isolated 0o700 temp directory with 0o600 permissions and removes the temp dir afterward (#414)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-file-issues-perms-'));
    const reportPath = path.join(tmpDir, 'report.json');
    let observed = null;
    const fakeGh = (args) => {
      if (args[0] === 'release' && args[1] === 'list') {
        return JSON.stringify([{ tagName: 'v0.5.16' }]);
      }
      if (args[0] === 'issue' && args[1] === 'list') {
        return '[]';
      }
      const idx = args.indexOf('--body-file');
      const bodyFilePath = args[idx + 1];
      const bodyDir = path.dirname(bodyFilePath);
      observed = {
        bodyFilePath,
        bodyDir,
        dirMode: fs.statSync(bodyDir).mode & 0o777,
        fileMode: fs.statSync(bodyFilePath).mode & 0o777,
      };
      return 'https://github.com/Aw999Lab/bcm-terminal/issues/999';
    };

    try {
      fs.writeFileSync(
        reportPath,
        JSON.stringify({
          runId: '20261211-010000',
          version: 'v0.5.16',
          status: 'failed',
          scenarios: [
            { name: 'square', status: 'failed', error: 'locator.waitFor: Timeout 8000ms exceeded.', consoleErrors: [] },
          ],
        }),
        'utf8',
      );
      const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        runCli(['--report', reportPath], { ghRunner: fakeGh });
      } finally {
        spy.mockRestore();
      }

      expect(observed).not.toBeNull();
      expect(path.resolve(observed.bodyDir)).not.toBe(path.resolve(os.tmpdir()));
      expect(path.basename(observed.bodyDir)).toMatch(/^bcm-gh-body-/);
      if (process.platform !== 'win32') {
        expect(observed.dirMode).toBe(0o700);
        expect(observed.fileMode).toBe(0o600);
      }
      expect(fs.existsSync(observed.bodyFilePath)).toBe(false);
      expect(fs.existsSync(observed.bodyDir)).toBe(false);

      // Also verify finally cleanup when ghRunner throws
      let failedBodyDir = null;
      const throwingGh = (args) => {
        if (args[0] === 'release' && args[1] === 'list') return JSON.stringify([{ tagName: 'v0.5.16' }]);
        if (args[0] === 'issue' && args[1] === 'list') return '[]';
        const idx = args.indexOf('--body-file');
        failedBodyDir = path.dirname(args[idx + 1]);
        throw new Error('simulated gh failure');
      };
      const spyErr = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        expect(() => runCli(['--report', reportPath], { ghRunner: throwingGh })).toThrow('simulated gh failure');
      } finally {
        spyErr.mockRestore();
      }
      expect(failedBodyDir).toBeTruthy();
      expect(fs.existsSync(failedBodyDir)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('coalesces cross-scenario browser/window close and app-alive-after-scenarios crashes into one global-runtime issue (#469)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-file-issues-global-'));
    const reportPath = path.join(tmpDir, 'report.json');
    const report2Path = path.join(tmpDir, 'report2.json');
    const createdIssues = [];
    const commentedIssues = [];

    try {
      // Round 1: futures-kline hits Target closed AND app-alive-after-scenarios hits Sandbox process exited
      fs.writeFileSync(
        reportPath,
        JSON.stringify({
          runId: '20261211-020001',
          version: 'v0.5.26',
          status: 'failed',
          scenarios: [
            {
              name: 'futures-kline',
              status: 'failed',
              error: 'page.waitForFunction: Target page, context or browser has been closed',
              consoleErrors: [],
            },
            {
              name: 'app-alive-after-scenarios',
              status: 'failed',
              error: 'Sandbox process exited during/after scenarios',
              consoleErrors: [],
            },
          ],
        }),
        'utf8',
      );

      const fakeGhRound1 = (args) => {
        if (args[0] === 'release' && args[1] === 'list') {
          return JSON.stringify([{ tagName: 'v0.5.26' }]);
        }
        if (args[0] === 'issue' && args[1] === 'list') {
          return '[]';
        }
        const idx = args.indexOf('--body-file');
        const body = idx >= 0 ? fs.readFileSync(args[idx + 1], 'utf8') : '';
        createdIssues.push({ args: [...args], body });
        return 'https://github.com/Aw999Lab/bcm-terminal/issues/901';
      };

      const logs1 = [];
      const spy1 = vi.spyOn(console, 'log').mockImplementation((m) => logs1.push(String(m)));
      try {
        runCli(['--report', reportPath], { ghRunner: fakeGhRound1 });
      } finally {
        spy1.mockRestore();
      }

      // Must coalesce into 1 created issue (not 2 separate issues for futures-kline + app-alive-after-scenarios)
      expect(createdIssues).toHaveLength(1);
      const sigMatch = /<!-- dogfood-sig:([a-f0-9]+) -->/.exec(createdIssues[0].body);
      expect(sigMatch).not.toBeNull();
      const round1Sig = sigMatch[1];
      expect(createdIssues[0].body).toContain('global-runtime');
      expect(createdIssues[0].body).toContain('futures-kline');
      expect(createdIssues[0].body).toContain('app-alive-after-scenarios');

      // Round 2: another scenario (square) crashes with browser closed -> must produce identical signature and comment on #901
      fs.writeFileSync(
        report2Path,
        JSON.stringify({
          runId: '20261211-021501',
          version: 'v0.5.27',
          status: 'failed',
          scenarios: [
            {
              name: 'square',
              status: 'failed',
              error: 'locator.click: Target page, context or browser has been closed',
              consoleErrors: [],
            },
          ],
        }),
        'utf8',
      );

      const fakeGhRound2 = (args) => {
        if (args[0] === 'release' && args[1] === 'list') {
          return JSON.stringify([{ tagName: 'v0.5.27' }]);
        }
        if (args[0] === 'issue' && args[1] === 'list') {
          if (args.includes(`dogfood-sig:${round1Sig}`)) {
            return JSON.stringify([{ number: 901, title: 'existing global crash', comments: [] }]);
          }
          return '[]';
        }
        const idx = args.indexOf('--body-file');
        const body = idx >= 0 ? fs.readFileSync(args[idx + 1], 'utf8') : '';
        commentedIssues.push({ args: [...args], body });
        return 'https://github.com/Aw999Lab/bcm-terminal/issues/901#issuecomment-1';
      };

      const logs2 = [];
      const spy2 = vi.spyOn(console, 'log').mockImplementation((m) => logs2.push(String(m)));
      try {
        runCli(['--report', report2Path], { ghRunner: fakeGhRound2 });
      } finally {
        spy2.mockRestore();
      }

      expect(commentedIssues).toHaveLength(1);
      expect(commentedIssues[0].args.slice(0, 3)).toEqual(['issue', 'comment', '901']);
      expect(commentedIssues[0].body).toContain(`dogfood-sig:${round1Sig}`);

      // Round 3: distinct backend panic locations must NOT be falsely collapsed together in fallback dedup
      const panic2ReportPath = path.join(tmpDir, 'report-panic2.json');
      fs.writeFileSync(
        panic2ReportPath,
        JSON.stringify({
          runId: '20261211-021600',
          version: 'v0.5.27',
          status: 'failed',
          scenarios: [
            {
              name: 'strategy',
              status: 'failed',
              error: "thread 'tokio-runtime-worker' panicked at crates/bcm-strategy/src/onchain.rs:88:12",
              consoleErrors: [],
            },
          ],
        }),
        'utf8',
      );
      const panicCreated = [];
      const fakeGhPanicFallback = (args) => {
        if (args[0] === 'release' && args[1] === 'list') {
          return JSON.stringify([{ tagName: 'v0.5.27' }]);
        }
        if (args[0] === 'issue' && args[1] === 'list') {
          if (args.includes('--search')) return '[]';
          return JSON.stringify([
            {
              number: 950,
              title: '[自动巡检] 全局运行时异常 (v0.5.27)',
              body: "#### 失败详情\n```text\nthread 'main' panicked at crates/bcm-app/src/commands.rs:120:5\n\n[同轮关联崩溃]\n- (futures) timeout\n```",
              comments: [],
            },
          ]);
        }
        const idx = args.indexOf('--body-file');
        const body = idx >= 0 ? fs.readFileSync(args[idx + 1], 'utf8') : '';
        panicCreated.push({ args: [...args], body });
        return 'https://github.com/Aw999Lab/bcm-terminal/issues/951';
      };
      const spy3 = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        runCli(['--report', panic2ReportPath], { ghRunner: fakeGhPanicFallback });
      } finally {
        spy3.mockRestore();
      }
      expect(panicCreated).toHaveLength(1);
      expect(panicCreated[0].args.slice(0, 2)).toEqual(['issue', 'create']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('classifies cdp-connect attachment errors under global cdp-unreachable with Chinese summary (#539)', () => {
    const info = classifyGlobalRuntimeFailure(
      {
        name: 'cdp-connect',
        error: 'Failed to attach to WebView2 main page over CDP (http://127.0.0.1:9333) within 15000ms',
      },
      'failed to attach to webview2 main page over cdp (<str>) within <n>ms',
    );
    expect(info).not.toBeNull();
    expect(info.kind).toBe('cdp-unreachable');
    expect(summarizeErrorZh('failed to attach to webview2 main page over cdp')).toBe('调试端口不可达或界面未渲染');
  });
});
