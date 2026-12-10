import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../bridge/client';
import type {
  BcmBridge,
  LobbyPage,
  TraderFullSnapshot,
} from '../bridge/types';
import { HelpTip } from '../design-system/HelpTip';
import '../design-system/tokens.css';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { LeadTraderDetailView } from './copy-trading/LeadTraderDetailView';
import { formatLobbyAum } from './copy-trading/traderDisplay';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { defaultSymbolTradeSpec } from './futures/copySizing';
import { createTickerStore } from '../stores/tickerStore';

function makeSnapshot(overrides: Partial<TraderFullSnapshot> = {}): TraderFullSnapshot {
  return {
    portfolio_id: '3200001',
    nickname: '鎏渊',
    avatar_url: null,
    status: 'Active',
    time_range: '30D',
    position_show: false,
    roi_30d: 148.5,
    pnl_30d: 339_005.19,
    win_rate_30d: 72.5,
    mdd_30d: 11.2,
    sharp_ratio: 2.15,
    margin_balance_usdt: 543_800,
    aum_usdt: 550_000,
    copy_aum_usdt: 11_504_373.73,
    copier_pnl_usdt: 1_234_567.89,
    profit_sharing_rate: 10,
    min_copy_usdt: 100,
    total_copy_count: 900,
    close_lead_count: 2,
    current_copy_count: 180,
    max_copy_count: 200,
    win_orders: 12,
    total_orders: 15,
    tags: [],
    roi_curve: [
      { timestamp_ms: 1796000000000, value: 10 },
      { timestamp_ms: 1796100000000, value: 45 },
    ],
    coin_preferences: [{ asset: 'CL', ratio_pct: 100 }],
    positions: [
      {
        symbol: 'CLUSDT',
        side: 'Long',
        qty: 1000,
        entry_price: 84.78,
        mark_price: 81.66,
        unrealized_pnl: -3120,
        roe_pct: -12.4,
        leverage: 24,
        leverage_inferred: true,
        is_hidden_penetrated: true,
      },
      {
        symbol: 'ZECUSDT',
        side: 'Short',
        qty: 500,
        entry_price: 1090.41,
        mark_price: 756.16,
        unrealized_pnl: 167125,
        roe_pct: 82.5,
        leverage: 15,
        leverage_inferred: true,
        is_hidden_penetrated: true,
      },
    ],
    position_history: [],
    recent_orders: [],
    timeline: [
      {
        id: 'tl-short-open',
        symbol: 'SNDKUSDT',
        side: 'Short',
        action: 'OpenEntry',
        start_time_ms: 1796800000000,
        end_time_ms: 1796800010000,
        fill_count: 6,
        total_qty: 4777.53,
        avg_price: 91.0,
        qty_before: 0,
        qty_after: 4777.53,
        avg_cost_after: 91.0,
        realized_pnl: 0,
      },
      {
        id: 'tl-short-add',
        symbol: 'SNDKUSDT',
        side: 'Short',
        action: 'AddPosition',
        start_time_ms: 1796801000000,
        end_time_ms: 1796801010000,
        fill_count: 2,
        total_qty: 1000,
        avg_price: 93.0,
        qty_before: 4777.53,
        qty_after: 5777.53,
        avg_cost_after: 91.35,
        realized_pnl: 0,
      },
      {
        id: 'tl-long-open',
        symbol: 'CLUSDT',
        side: 'Long',
        action: 'OpenEntry',
        start_time_ms: 1796802000000,
        end_time_ms: 1796802010000,
        fill_count: 1,
        total_qty: 100,
        avg_price: 84.78,
        qty_before: 0,
        qty_after: 100,
        avg_cost_after: 84.78,
        realized_pnl: 0,
      },
      {
        id: 'tl-short-close',
        symbol: 'SNDKUSDT',
        side: 'Short',
        action: 'FullClose',
        start_time_ms: 1796803000000,
        end_time_ms: 1796803010000,
        fill_count: 2,
        total_qty: 5777.53,
        avg_price: 89.0,
        qty_before: 5777.53,
        qty_after: 0,
        avg_cost_after: 0,
        realized_pnl: 12000,
      },
    ],
    leverage_summary: {
      static_wallet_usdt: 500_000,
      dynamic_equity_usdt: 543_800,
      total_notional_usdt: 815_700,
      total_unrealized_pnl_usdt: 43_800,
      nominal_leverage: 1.63,
      effective_leverage: 1.5,
    },
    fetched_at_ms: Date.now(),
    ...overrides,
  };
}

describe('Bundle regression tests (#320, #331, #342)', () => {
  it('(#320) distinguishes Long/Short entry-price advantage, shows copy ratio ticks, places sizer HelpTip left, and closes HelpTip on symbol switch', async () => {
    const user = userEvent.setup();
    const snap = makeSnapshot();
    const tickerStore = createTickerStore();
    tickerStore.setInitial([
      {
        symbol: 'CLUSDT',
        last_price: 81.66,
        open_price: 84.0,
        high_price: 85.0,
        low_price: 81.0,
        quote_volume: 10_000_000,
        event_time_ms: Date.now(),
      },
      {
        symbol: 'ZECUSDT',
        last_price: 756.16,
        open_price: 800.0,
        high_price: 810.0,
        low_price: 750.0,
        quote_volume: 15_000_000,
        event_time_ms: Date.now(),
      },
    ]);

    const settings = await defaultBridge.getSettings();
    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockImplementation(async (sym: string, iv = '15m') => {
        const s = sym.toUpperCase();
        const price = s === 'ZECUSDT' ? 756.16 : 81.66;
        return {
          symbol: s,
          interval: iv,
          mark_price: price,
          spec: defaultSymbolTradeSpec(s),
          klines: [
            {
              open_time_ms: Date.now() - 60_000,
              open: price,
              high: price,
              low: price,
              close: price,
              volume: 100,
              close_time_ms: Date.now(),
            },
          ],
          depth: { bids: [[price - 0.1, 10]], asks: [[price + 0.1, 10]], last_update_id: 1 },
          recent_trades: [],
        };
      }),
    };

    function Harness() {
      const [sym, setSym] = useState('CLUSDT');
      return (
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol={sym}
          onChangeSymbol={setSym}
          alertHistory={[]}
          watchedTraders={[
            {
              portfolio_id: snap.portfolio_id,
              nickname: snap.nickname,
              avatar_url: '',
              tier: 'StandardSilent',
              alerts_enabled: true,
              phone_call_enabled: false,
              added_at_ms: 1796000000000,
            },
          ]}
          traderSnapshots={{ [snap.portfolio_id]: snap }}
          benchmarkTraderId={snap.portfolio_id}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={null}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="watched_positions"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
          tickerStore={tickerStore}
        />
      );
    }

    const origInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    try {
      const { container } = render(<Harness />);

      // 1) Long position below entry price (81.66 < 84.78) is favorable -> green Buy color + 优于均价
      expect(await screen.findByText(/距带单均价 \(多 84\.78\)/)).toBeInTheDocument();
      const longDiffEl = screen.getByText(/优于均价 -3\.68%/);
      expect(longDiffEl).toBeInTheDocument();
      expect(longDiffEl.style.color).toBe('var(--color-Buy)');

      // 2) Copy ratio ticks 25%, 50%, 75%, 100%, 125% are explicitly labelled
      const ticksEl = container.querySelector('.diamond-slider-ticks');
      expect(ticksEl).not.toBeNull();
      expect(ticksEl?.textContent).toContain('25%');
      expect(ticksEl?.textContent).toContain('50%');
      expect(ticksEl?.textContent).toContain('75%');
      expect(ticksEl?.textContent).toContain('100%');
      expect(ticksEl?.textContent).toContain('125%');

      // 3) Clicking 本币等效杠杆 ? opens tooltip without covering sizer rows below, and switching symbol closes it
      const levBtn = screen.getByRole('button', { name: '解释：本币等效杠杆' });
      levBtn.getBoundingClientRect = () =>
        ({
          top: 380,
          bottom: 394,
          left: 1200,
          right: 1214,
          width: 14,
          height: 14,
          x: 1200,
          y: 380,
          toJSON: () => {},
        }) as DOMRect;
      await user.click(levBtn);
      const pop = screen.getByRole('tooltip');
      expect(pop).toHaveTextContent('本币等效杠杆');
      expect(Number.parseFloat(pop.style.left)).toBeLessThan(1200 - 200);

      // Search ZECUSDT and press Enter -> HelpTip auto-closes AND Short below entry (756.16 < 1090.41) shows 追空 in Sell color
      const searchInput = screen.getByRole('combobox', { name: '输入合约代码' });
      await user.clear(searchInput);
      await user.type(searchInput, 'ZECUSDT{Enter}');

      await waitFor(() => {
        expect(screen.getByText('ZECUSDT 等比跟单仓位计算器')).toBeInTheDocument();
      });
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      expect(await screen.findByText(/距带单均价 \(空 1,090\.410\)/)).toBeInTheDocument();
      const shortDiffEl = screen.getByText(/追空 -30\.65%/);
      expect(shortDiffEl).toBeInTheDocument();
      expect(shortDiffEl.style.color).toBe('var(--color-Sell)');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth });
    }
  }, 15000);

  it('(#320) HelpTip placement="left" falls back above trigger on narrow viewports so lower rows stay uncovered', async () => {
    const user = userEvent.setup();
    const origInnerWidth = window.innerWidth;
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
    try {
      render(<HelpTip label="本币等效杠杆" text="说明文本" placement="left" />);
      const btn = screen.getByRole('button', { name: '解释：本币等效杠杆' });
      btn.getBoundingClientRect = () =>
        ({
          top: 420,
          bottom: 434,
          left: 160,
          right: 174,
          width: 14,
          height: 14,
          x: 160,
          y: 420,
          toJSON: () => {},
        }) as DOMRect;
      await user.click(btn);
      const pop = screen.getByRole('tooltip');
      expect(pop.style.bottom).toBe(`${844 - 420 + 6}px`);
      expect(pop.style.top).toBe('');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
    }
  });

  it('(#331) avoids 0.0万U distortion for small-AUM traders and renders spinner + skeleton with unified back copy while loading detail', async () => {
    const user = userEvent.setup();
    let resolveDetail!: (snap: TraderFullSnapshot) => void;
    const detailPromise = new Promise<TraderFullSnapshot>((resolve) => {
      resolveDetail = resolve;
    });

    const lobbyPage: LobbyPage = {
      items: [
        {
          portfolio_id: '3310001',
          nickname: '长盛资本',
          avatar_url: null,
          roi: 2105.34,
          pnl: 10527,
          mdd: 45.2,
          aum: 328.66,
          win_rate: 62.0,
          sharp_ratio: 1.42,
          current_copy_count: 6,
          max_copy_count: 200,
          tags: [],
          sparkline: [],
        },
        {
          portfolio_id: '3310002',
          nickname: '大资金账户',
          avatar_url: null,
          roi: 88.5,
          pnl: 120000,
          mdd: 12.0,
          aum: 15000,
          win_rate: 71.0,
          sharp_ratio: 2.1,
          current_copy_count: 50,
          max_copy_count: 200,
          tags: [],
          sparkline: [],
        },
      ],
      total: 2,
    };

    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue(lobbyPage),
      getTraderSnapshot: vi.fn().mockReturnValue(detailPromise),
    };

    expect(formatLobbyAum(0.4)).toBe('<1 U');
    expect(formatLobbyAum(0)).toBe('0 U');
    expect(formatLobbyAum(328.66)).toBe('329 U');
    expect(formatLobbyAum(9999)).toBe('9,999 U');
    expect(formatLobbyAum(15000)).toBe('1.5万U');
    expect(formatLobbyAum(Number.NaN)).toBe('--');

    function CopyHarness() {
      const [cached, setCached] = useState<Record<string, TraderFullSnapshot>>({});
      return (
        <CopyTradingView
          bridge={bridge}
          watched={[]}
          cachedSnapshots={cached}
          onRefreshWatched={vi.fn()}
          onCacheSnapshot={(snap) =>
            setCached((prev) => ({ ...prev, [snap.portfolio_id]: snap }))
          }
          onSelectTraderForFutures={vi.fn()}
        />
      );
    }

    const { container } = render(<CopyHarness />);

    expect(await screen.findByText('329 U')).toBeInTheDocument();
    expect(screen.getByText('1.5万U')).toBeInTheDocument();
    expect(screen.queryByText('0.0万U')).not.toBeInTheDocument();

    await user.click(screen.getByText('长盛资本'));
    expect(screen.getByRole('button', { name: '← 返回带单列表' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '← 返回大厅' })).not.toBeInTheDocument();
    expect(container.querySelector('.bn-btn-spinner')).not.toBeNull();
    expect(container.querySelectorAll('.ct-skeleton-line').length).toBeGreaterThanOrEqual(6);

    resolveDetail(makeSnapshot({ portfolio_id: '3310001', nickname: '长盛资本' }));
    expect(await screen.findByText('项目表现')).toBeInTheDocument();
  });

  it('(#331, #342) adds USDT unit to 项目表现 盈亏, uses Sell red for short open/add timeline badges, and marks position direction', async () => {
    const user = userEvent.setup();
    const snap = makeSnapshot();
    render(
      <LeadTraderDetailView
        snapshot={snap}
        timeRange="30D"
        onChangeTimeRange={vi.fn()}
        watchedRecord={undefined}
        onUpsertWatch={vi.fn()}
        onRemoveWatch={vi.fn()}
        onBack={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    // #331 / #342: 项目表现 盈亏 includes USDT suffix matching 跟单者盈亏
    expect(screen.getByText('+339,005.19 USDT')).toBeInTheDocument();

    // #342: 操作时间线 short badges use Sell red + DepthSellBg, long uses Buy green, and positions carry side prefix
    await user.click(screen.getByRole('tab', { name: /操作时间线/ }));
    const shortOpenBadge = await screen.findByText(/首次建空 \(合并6笔成交\)/);
    expect(shortOpenBadge.style.color).toBe('var(--color-Sell)');
    expect(shortOpenBadge.style.background).toBe('var(--color-DepthSellBg)');

    const shortAddBadge = screen.getByText(/回调加空 \(合并2笔成交\)/);
    expect(shortAddBadge.style.color).toBe('var(--color-Sell)');
    expect(shortAddBadge.style.background).toBe('var(--color-DepthSellBg)');

    const longOpenBadge = screen.getByText(/^首次建多$/);
    expect(longOpenBadge.style.color).toBe('var(--color-Buy)');
    expect(longOpenBadge.style.background).toBe('var(--color-DepthBuyBg)');

    expect(screen.getByText(/持仓 0\.00 → 空 4,777\.53/)).toBeInTheDocument();
    expect(screen.getByText(/动作后仓位 空 4,777\.53/)).toBeInTheDocument();
    expect(screen.getByText(/动作后仓位 多 100\.00/)).toBeInTheDocument();
    expect(screen.getByText(/^动作后仓位 0\.00$/)).toBeInTheDocument();
  });
});
