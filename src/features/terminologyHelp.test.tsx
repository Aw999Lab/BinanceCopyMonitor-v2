import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type { BcmBridge, TraderFullSnapshot } from '../bridge/types';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { LeadTraderDetailView } from './copy-trading/LeadTraderDetailView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { SquareView } from './square/SquareView';
import { AutoStrategyView } from './strategy/AutoStrategyView';

function makeDetailSnapshot(): TraderFullSnapshot {
  return {
    portfolio_id: '5108371059752839168',
    nickname: '鎏渊',
    avatar_url: null,
    status: 'Active',
    position_show: false,
    time_range: '30D',
    current_copy_count: 100,
    max_copy_count: 500,
    total_copy_count: 200,
    close_lead_count: 1,
    aum_usdt: 100_000,
    copy_aum_usdt: 500_000,
    margin_balance_usdt: 50_000,
    copier_pnl_usdt: 10_000,
    profit_sharing_rate: 10,
    min_copy_usdt: 100,
    roi_30d: 45.2,
    pnl_30d: 18_500,
    mdd_30d: 5.5,
    win_rate_30d: 68.0,
    sharp_ratio: 2.3,
    win_orders: 20,
    total_orders: 30,
    tags: [],
    roi_curve: [],
    coin_preferences: [],
    leverage_summary: {
      static_wallet_usdt: 50_000,
      dynamic_equity_usdt: 52_000,
      total_notional_usdt: 150_000,
      total_unrealized_pnl_usdt: 2_000,
      nominal_leverage: 3.0,
      effective_leverage: 2.88,
    },
    positions: [
      {
        symbol: 'BTCUSDT',
        side: 'Long',
        qty: 0.5,
        entry_price: 94_000,
        mark_price: 95_000,
        unrealized_pnl: 500,
        roe_pct: 25.0,
        leverage: 20,
        leverage_inferred: true,
        is_hidden_penetrated: true,
      },
    ],
    timeline: [],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: 1796450900000,
  };
}

describe('Issue #303 plain-language HelpTips, .dashed-lbl coverage & unified naming', () => {
  it('attaches interactive HelpTip to every .dashed-lbl metric in LeadTraderDetailView', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <LeadTraderDetailView
        snapshot={makeDetailSnapshot()}
        timeRange="30D"
        onChangeTimeRange={vi.fn()}
        watchedRecord={undefined}
        onUpsertWatch={vi.fn().mockResolvedValue(undefined)}
        onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
        onBack={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    const dashedLabels = Array.from(container.querySelectorAll('.dashed-lbl'));
    expect(dashedLabels.length).toBeGreaterThanOrEqual(15);
    for (const lbl of dashedLabels) {
      const tipBtn = lbl.parentElement?.querySelector('.bn-help-tip-btn');
      expect(tipBtn).not.toBeNull();
    }

    await user.click(screen.getByRole('button', { name: '解释：跟单者盈亏' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/滑点|跟单/);

    await user.click(screen.getByRole('button', { name: '解释：资产管理规模' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/自有保证金/);
  });

  it('provides HelpTip for Futures .dashed-lbl stats, 隐藏已穿透, ~ 估算值, 保证金回报率, and personal compare statuses', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const settings = { ...baseSettings, personal_readonly_api_enabled: true };
    const snap = makeDetailSnapshot();
    const mkt = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
    const deriv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(mkt),
      getDerivativesOverview: vi.fn().mockResolvedValue(deriv),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
      comparePersonalWithTrader: vi.fn().mockResolvedValue({
        trader_portfolio_id: snap.portfolio_id,
        trader_nickname: snap.nickname,
        copy_ratio: 0.5,
        personal_margin_balance_usdt: 1000,
        trader_margin_balance_usdt: 50_000,
        personal_effective_leverage: 2,
        trader_effective_leverage: 2.88,
        matched_count: 0,
        warning_count: 1,
        rows: [
          {
            symbol: 'BTCUSDT',
            side: 'Long',
            status: 'ExtraPersonal',
            trader_qty: 0,
            trader_notional_usdt: 0,
            trader_weight_pct: 0,
            trader_entry_price: null,
            personal_qty: 0.02,
            personal_notional_usdt: 1900,
            personal_weight_pct: 40,
            personal_entry_price: 95_000,
            weight_diff_pct: 40,
            entry_slippage_pct: 0,
            summary: '带单员已平仓，请确认是否手动平仓',
          },
        ],
        computed_at_ms: Date.now(),
      }),
    };

    const { container, rerender } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[
          {
            portfolio_id: snap.portfolio_id,
            nickname: snap.nickname,
            avatar_url: null,
            tier: 'VipSubSecond',
            alerts_enabled: true,
            phone_call_enabled: false,
            added_at_ms: 1,
          },
        ]}
        traderSnapshots={{ [snap.portfolio_id]: snap }}
        benchmarkTraderId={snap.portfolio_id}
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={deriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="watched_positions"
        onChangeBottomTab={vi.fn()}
        onNavigateData={vi.fn()}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      const dashed = Array.from(container.querySelectorAll('.sym-header-stats .dashed-lbl'));
      expect(dashed.length).toBeGreaterThanOrEqual(3);
      for (const lbl of dashed) {
        const tipBtn = lbl.parentElement?.querySelector('.bn-help-tip-btn');
        expect(tipBtn).not.toBeNull();
      }
    });

    // No bare ROE abbreviation in positions table
    expect(screen.queryByText(/\(ROE\)/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '解释：隐藏已穿透' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '解释：未实现盈亏 (保证金回报率)' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/保证金/);

    // Switch to personal_compare tab and check 占比偏差 & 防漏平 HelpTips
    rerender(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[
          {
            portfolio_id: snap.portfolio_id,
            nickname: snap.nickname,
            avatar_url: null,
            tier: 'VipSubSecond',
            alerts_enabled: true,
            phone_call_enabled: false,
            added_at_ms: 1,
          },
        ]}
        traderSnapshots={{ [snap.portfolio_id]: snap }}
        benchmarkTraderId={snap.portfolio_id}
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={deriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="personal_compare"
        onChangeBottomTab={vi.fn()}
        onNavigateData={vi.fn()}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    expect(await screen.findByText('防漏平')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '解释：占比偏差' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '解释：持仓偏差状态' })).toBeInTheDocument();
  }, 15000);

  it('replaces bare PnL/AUM abbreviations, clarifies MDD sort direction, and renames aria-label in CopyTradingView', async () => {
    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue({
        total: 1,
        items: [
          {
            portfolio_id: 'p1',
            nickname: '稳健带单员',
            avatar_url: null,
            current_copy_count: 10,
            max_copy_count: 100,
            roi: 25,
            pnl: 12_000,
            aum: 150_000,
            mdd: 3.2,
            win_rate: 70,
            sharp_ratio: 2.0,
            tags: [],
            sparkline: [],
          },
        ],
      }),
    };

    render(
      <CopyTradingView
        bridge={bridge}
        watched={[]}
        cachedSnapshots={{}}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );

    expect(await screen.findByText('稳健带单员')).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: '跟单列表分类' })).toBeInTheDocument();
    expect(screen.queryByText(/\bPnL\b/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^AUM$/)).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: '最大回撤（由低到高）' })).toBeInTheDocument();
  });

  it('exposes plain-language HelpTips in AutoStrategyView for 2R, ADX/ATR/Donchian, Profit Factor & Kill Switch', async () => {
    const user = userEvent.setup();
    const state = await defaultBridge.getStrategyState();
    const report = await defaultBridge.runStrategyBacktest('BTCUSDT', '1h', 'RegimeAdaptive');
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(state),
      getSecretStatus: vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus()),
    };

    render(
      <AutoStrategyView
        bridge={bridge}
        initialCache={{
          state,
          secretStatus: null,
          reports: [report],
          selectedReportPreset: 'RegimeAdaptive',
          btSymbol: 'BTCUSDT',
          btInterval: '1h',
        }}
      />,
    );

    await waitFor(() => expect(bridge.getStrategyState).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: '解释：紧急全平熔断 (Kill Switch)' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/模拟盘|测试网/);

    await user.click(screen.getByRole('button', { name: '解释：量化指标与 2R 保本' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/ADX/);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/ATR/);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/2R/);

    expect(screen.getByRole('button', { name: '解释：盈亏比 (Profit Factor)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '解释：夏普比率' })).toBeInTheDocument();
  });

  it('unifies desktop/mobile nav names, adds phone cooldown HelpTip in footer, and cleans SquareView jargon', async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const mobileView = render(<App bridge={defaultBridge} />);
      const mobileNav = await screen.findByRole('navigation', { name: '手机端底部导航' });
      expect(within(mobileNav).getByRole('button', { name: '数据与异动' })).toBeInTheDocument();
      expect(within(mobileNav).getByRole('button', { name: '跟单交易' })).toBeInTheDocument();
      mobileView.unmount();
    } finally {
      window.matchMedia = origMatchMedia;
    }

    const desktopView = render(<App bridge={defaultBridge} />);
    expect(await screen.findByRole('button', { name: '解释：同币种电话冷却锁' })).toBeInTheDocument();
    desktopView.unmount();

    render(
      <SquareView
        bridge={defaultBridge}
        watchedCreators={[
          {
            author_id: 'a1',
            username: 'u1',
            author_name: '博主A',
            avatar_url: null,
            alerts_enabled: true,
            phone_call_enabled: false,
            last_seen_post_id: null,
            last_seen_post_ts: null,
            added_at_ms: 1,
          },
        ]}
        bookmarks={[]}
        cachedPosts={[]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );
    expect(await screen.findByText(/博主A/)).toBeInTheDocument();
    expect(screen.queryByText(/通知总线/)).not.toBeInTheDocument();
    expect(screen.queryByText(/基线校准/)).not.toBeInTheDocument();
  }, 15000);
});
