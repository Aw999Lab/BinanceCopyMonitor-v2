import { describe, expect, it, vi } from 'vitest';
import { run as runAiStrategyScenario } from './scenarios/07-ai-strategy.mjs';

function createFakePage({
  overflowPx = 0,
  alertText = '',
  rowCount = 5,
} = {}) {
  let subTab = 'quant';
  const compareBtn = {
    waitFor: vi.fn(async () => {}),
    click: vi.fn(async () => {}),
  };
  const memeBtn = {
    waitFor: vi.fn(async () => {}),
    isVisible: vi.fn(async () => true),
    click: vi.fn(async () => {
      subTab = 'meme';
    }),
  };
  const quantBtn = {
    click: vi.fn(async () => {
      subTab = 'quant';
    }),
  };
  const makeBtn = (opts = {}) => ({
    waitFor: vi.fn(async () => {}),
    isVisible: vi.fn(async () => true),
    isDisabled: vi.fn(async () => Boolean(opts.disabled)),
    click: vi.fn(async () => {}),
    first() { return this; },
  });

  return {
    getByLabel: vi.fn(() => ({
      waitFor: vi.fn(async () => {}),
      isVisible: vi.fn(async () => true),
      inputValue: vi.fn(async () => 'RegimeAdaptive'),
      selectOption: vi.fn(async () => {}),
    })),
    getByRole: vi.fn((role, opts) => {
      const name = opts?.name;
      if (name === 'AI 策略') return makeBtn();
      if (name instanceof RegExp && name.test('拉取币安实盘 K 线并对比 6 套策略')) return compareBtn;
      if (name instanceof RegExp && name.test('链上 P 小将 · 枯坐抓金狗')) {
        if (role !== 'tab') {
          return {
            waitFor: vi.fn(async () => { throw new Error(`Expected role="tab" for 链上 P 小将, got role="${role}"`); }),
            isVisible: vi.fn(async () => false),
            click: vi.fn(async () => { throw new Error(`Expected role="tab" for 链上 P 小将, got role="${role}"`); }),
          };
        }
        return memeBtn;
      }
      if (name instanceof RegExp && name.test('合约量化 & 事件驱动')) {
        if (role !== 'tab') {
          return {
            click: vi.fn(async () => { throw new Error(`Expected role="tab" for 合约量化, got role="${role}"`); }),
          };
        }
        return quantBtn;
      }
      if (name === '高危禁止冲') return makeBtn({ disabled: true });
      return makeBtn();
    }),
    getByText: vi.fn(() => ({
      waitFor: vi.fn(async () => {}),
      first: () => ({ waitFor: vi.fn(async () => {}) }),
    })),
    locator: vi.fn((sel) => {
      if (sel === '.as-container') {
        return { waitFor: vi.fn(async () => {}) };
      }
      if (sel === '.as-container svg') {
        return { count: vi.fn(async () => 1) };
      }
      if (sel === '.as-container [role="alert"]') {
        return {
          first: () => ({
            isVisible: vi.fn(async () => Boolean(alertText)),
            innerText: vi.fn(async () => alertText),
          }),
        };
      }
      if (sel === '.as-container [role="status"]') {
        return {
          first: () => ({
            waitFor: vi.fn(async () => {}),
            isVisible: vi.fn(async () => true),
          }),
        };
      }
      if (sel === '.as-container table tbody tr') {
        return { count: vi.fn(async () => (subTab === 'quant' ? rowCount : 0)) };
      }
      return { waitFor: vi.fn(async () => {}), count: vi.fn(async () => 0) };
    }),
    evaluate: vi.fn(async () => overflowPx),
    waitForFunction: vi.fn(async (predicate) => {
      // Simulate real DOM check: static "主执行策略预设" alone must NOT satisfy the predicate,
      // while a rendered backtest table (>= 6 thead th, >= 4 tbody tr) or [role="alert"] must.
      const prevDoc = globalThis.document;
      try {
        const makeContainer = (thCount, trCount, hasAlert) => ({
          textContent: '主执行策略预设',
          querySelectorAll: (sel) => {
            if (sel === 'table thead th') return Array.from({ length: thCount });
            if (sel === 'table tbody tr') return Array.from({ length: trCount });
            if (sel === 'button') return [];
            return [];
          },
          querySelector: (sel) => (sel === '[role="alert"]' && hasAlert ? {} : null),
        });
        let mockContainer = makeContainer(0, 0, false);
        globalThis.document = { querySelector: () => mockContainer };
        const result = predicate();
        if (predicate.toString().includes('扫链审计中')) {
          expect(result).toBe(true);
          return;
        }
        expect(result).toBe(false);

        mockContainer = makeContainer(8, rowCount, Boolean(alertText));
        expect(predicate()).toBe(Boolean(rowCount >= 4 || alertText));
      } finally {
        globalThis.document = prevDoc;
      }
    }),
  };
}

describe('07-ai-strategy dogfood scenario', () => {
  it('verifies AI Strategy backtest comparison, RiskGuard view, and Meme sub-tab switch', async () => {
    const page = createFakePage({ rowCount: 5 });
    const ctx = { screenshot: vi.fn(async () => '07-ai-strategy.png') };
    const result = await runAiStrategyScenario(page, ctx);
    expect(result.backtestRows).toBe(5);
    expect(result.overflowPx).toBe(0);
    expect(result.memeVerified).toBe(true);
    expect(ctx.screenshot).toHaveBeenCalledWith('07-ai-strategy');
  });

  it('fails when MemeRadar sub-tab button is missing instead of silently skipping (#376)', async () => {
    const page = createFakePage({ rowCount: 5 });
    const origGetByRole = page.getByRole;
    page.getByRole = vi.fn((role, opts) => {
      if (opts?.name instanceof RegExp && opts.name.test('链上 P 小将')) {
        return {
          waitFor: vi.fn(async () => { throw new Error('MemeRadar tab missing'); }),
          isVisible: vi.fn(async () => false),
          click: vi.fn(async () => {}),
        };
      }
      return origGetByRole(role, opts);
    });
    await expect(
      runAiStrategyScenario(page, { screenshot: vi.fn() }),
    ).rejects.toThrow(/MemeRadar/i);
  });

  it('fails when horizontal overflow exceeds threshold or an error alert is shown', async () => {
    const overflowPage = createFakePage({ overflowPx: 24 });
    await expect(
      runAiStrategyScenario(overflowPage, { screenshot: vi.fn() }),
    ).rejects.toThrow(/horizontal overflow/);

    const alertPage = createFakePage({ alertText: '回测接口失败' });
    await expect(
      runAiStrategyScenario(alertPage, { screenshot: vi.fn() }),
    ).rejects.toThrow(/回测接口失败/);
  });

  it('surfaces restore-save banner timeout instead of silently swallowing it when main test succeeded (#591)', async () => {
    const page = createFakePage({ rowCount: 5 });
    let savedBannerCount = 0;
    const origGetByText = page.getByText;
    page.getByText = vi.fn((text, opts) => {
      if (text instanceof RegExp && text.source.includes('已保存风控与策略配置')) {
        savedBannerCount += 1;
        if (savedBannerCount === 2) {
          return {
            first: () => ({
              waitFor: vi.fn(async () => {
                throw new Error('restore banner timeout');
              }),
            }),
          };
        }
      }
      return origGetByText(text, opts);
    });
    await expect(
      runAiStrategyScenario(page, { screenshot: vi.fn() }),
    ).rejects.toThrow(/恢复默认策略|restore banner timeout/);
  });
});
