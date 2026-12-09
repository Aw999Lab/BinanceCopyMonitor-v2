import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { defaultBridge } from '../../bridge/client';
import { createTickerStore } from '../../stores/tickerStore';
import {
  buildDemoBacktestReport,
  buildDemoDerivativesOverview,
  buildDemoFuturesSnapshot,
  buildDemoLobbyPage,
  buildDemoSquareFeed,
  buildDemoStrategyState,
} from '../../bridge/demoFixtures';
import type { BcmBridge, KlineBar, TraderFullSnapshot } from '../../bridge/types';
import { AnomalyRadarView } from '../anomaly-radar/AnomalyRadarView';
import { CopyTradingView } from '../copy-trading/CopyTradingView';
import { LeadTraderDetailView } from '../copy-trading/LeadTraderDetailView';
import { FuturesWorkspaceView } from '../futures/FuturesWorkspaceView';
import { SquareView } from '../square/SquareView';
import { AutoStrategyView } from '../strategy/AutoStrategyView';

describe('NaN / undefined / Infinity resilience (#266)', () => {
  it('renders CopyTradingView safely when sharp_ratio is undefined and roi/sparkline contain NaN', async () => {
    const lobby = buildDemoLobbyPage();
    lobby.items[0] = {
      ...lobby.items[0],
      sharp_ratio: undefined as unknown as number | null,
      roi: Number.NaN,
      pnl: Number.POSITIVE_INFINITY,
      sparkline: [
        { timestamp_ms: 1, value: Number.NaN },
        { timestamp_ms: 2, value: 12.5 },
        { timestamp_ms: 3, value: 18.2 },
      ],
    };
    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue(lobby),
      getCachedCopyLobby: vi.fn().mockResolvedValue(null),
    };

    const { container } = render(
      <CopyTradingView
        bridge={bridge}
        watched={[]}
        cachedSnapshots={{}}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(lobby.items[0].nickname)).toBeInTheDocument();
    });
    expect(container.textContent).not.toContain('NaN');
    expect(container.textContent).not.toContain('Infinity');
  });

  it('renders LeadTraderDetailView safely with undefined sharp_ratio and NaN curve/metrics', () => {
    const snap: TraderFullSnapshot = {
      portfolio_id: '5108371059752839168',
      nickname: '测试带单员',
      avatar_url: null,
      status: 'Active',
      position_show: true,
      time_range: '30D',
      current_copy_count: 10,
      max_copy_count: 100,
      total_copy_count: 50,
      close_lead_count: 2,
      aum_usdt: Number.NaN,
      copy_aum_usdt: 10000,
      margin_balance_usdt: 5000,
      copier_pnl_usdt: Number.NaN,
      profit_sharing_rate: Number.NaN,
      min_copy_usdt: Number.NaN,
      roi_30d: Number.NaN,
      pnl_30d: Number.NaN,
      win_rate_30d: Number.NaN,
      mdd_30d: Number.NaN,
      sharp_ratio: undefined as unknown as number | null,
      win_orders: 10,
      total_orders: 15,
      roi_curve: [
        { timestamp_ms: 1, value: Number.NaN },
        { timestamp_ms: 2, value: 10 },
        { timestamp_ms: 3, value: 25 },
      ],
      coin_preferences: [{ asset: 'BTC', ratio_pct: Number.NaN }],
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: Number.NaN,
          entry_price: Number.NaN,
          mark_price: 90000,
          unrealized_pnl: Number.NaN,
          roe_pct: Number.NaN,
          leverage: 10,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
      recent_orders: [],
      timeline: [],
      position_history: [],
      tags: [],
      leverage_summary: {
        static_wallet_usdt: 5000,
        dynamic_equity_usdt: 5000,
        total_notional_usdt: 0,
        total_unrealized_pnl_usdt: 0,
        nominal_leverage: Number.NaN,
        effective_leverage: Number.NaN,
      },
      fetched_at_ms: Date.now(),
    };

    const { container } = render(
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

    expect(container.textContent).not.toContain('NaN');
  });

  it('renders SquareView safely when price_change_pct and return_rate_pct are undefined or NaN', async () => {
    const feed = buildDemoSquareFeed();
    feed.posts = [
      {
        ...feed.posts[0],
        coin_tags: [
          {
            code: 'BTC',
            futures_symbol: 'BTCUSDT',
            price: '90000',
            logo_url: null,
            price_change_pct: undefined as unknown as number | null,
          },
          {
            code: 'ETH',
            futures_symbol: 'ETHUSDT',
            price: '3500',
            logo_url: null,
            price_change_pct: Number.NaN,
          },
        ],
        futures_share: {
          symbol: 'BTCUSDT',
          position_side: 'LONG',
          leverage: 10,
          entry_price: '90000',
          mark_price: '91000',
          pnl: '500',
          return_rate_pct: undefined as unknown as number | null,
        },
      },
      ...feed.posts.slice(1),
    ];
    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed: vi.fn().mockResolvedValue(feed),
    };

    const { container } = render(
      <SquareView
        bridge={bridge}
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('$BTC').length).toBeGreaterThan(0);
    });
    expect(container.textContent).not.toContain('NaN');
  });

  it('renders AnomalyRadarView safely with NaN funding and ratio metrics', async () => {
    const ov = buildDemoDerivativesOverview('BTCUSDT');
    ov.funding_rate_pct = Number.NaN;
    ov.oi_change_5m_pct = Number.NaN;
    ov.oi_change_1h_pct = Number.NaN;
    ov.top_trader_ls_ratio = Number.NaN;
    ov.top_trader_long_pct = Number.NaN;
    ov.top_trader_short_pct = Number.NaN;
    ov.taker_bs_ratio = Number.NaN;
    ov.taker_buy_pct = Number.NaN;
    ov.taker_sell_pct = Number.NaN;
    ov.funding_top_positive = [
      {
        symbol: 'BTCUSDT',
        mark_price: 90000,
        index_price: 90000,
        funding_rate_pct: Number.NaN,
        annualized_pct: Number.NaN,
        funding_interval_hours: 8,
        next_funding_time_ms: Date.now() + 3600_000,
      },
    ];

    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview: vi.fn().mockResolvedValue(ov),
    };

    const { container } = render(
      <AnomalyRadarView
        bridge={bridge}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
        elfItems={[]}
        liveLiqs={[]}
        anomalyWsStatus={null}
        rules={[]}
        ruleConfig={{
          rapid_move_1m_pct: 2,
          rapid_move_5m_pct: 4,
          volume_surge_mult: 3,
          whale_trade_usdt: 500000,
          single_liq_usdt: 100000,
          cascade_liq_60s_usdt: 500000,
          extreme_funding_pct: 0.1,
          oi_surge_5m_pct: 3,
          symbol_cooldown_secs: 300,
          phone_on_rapid_move: false,
          phone_on_liquidation_cascade: false,
          phone_on_oi_funding: false,
        }}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(bridge.getDerivativesOverview).toHaveBeenCalled();
    });
    expect(container.textContent).not.toContain('NaN');
  });

  it('guards FuturesWorkspaceView against NaN visibleCount, out-of-range precision, NaN depth/kline bars', async () => {
    const snap = buildDemoFuturesSnapshot('BTCUSDT', '15m');
    const badBar: KlineBar = {
      open_time_ms: snap.klines[snap.klines.length - 1].open_time_ms + 900_000,
      open: Number.NaN,
      high: Number.NaN,
      low: 0,
      close: Number.NaN,
      volume: Number.NaN,
      close_time_ms: snap.klines[snap.klines.length - 1].close_time_ms + 900_000,
      quote_volume: 0,
      is_closed: true,
    };
    snap.klines = [...snap.klines, badBar];
    snap.depth.asks = [{ price: Number.NaN, qty: 5, total: 5 }, ...snap.depth.asks];
    snap.depth.bids = [{ price: 0, qty: Number.NaN, total: Number.NaN }, ...snap.depth.bids];
    snap.spec.quantity_precision = 150;

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(snap),
    };

    const { container } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={{
          theme: 'Dark',
          proxy_mode: { kind: 'direct_first_auto' },
          phone_cooldown_secs: 300,
          tts_enabled: false,
          popup_enabled: false,
          feishu_enabled: false,
          wechat_pushplus_enabled: false,
          wxpusher_enabled: false,
          voice_phone_provider: 'PushPlusVoice',
          voice_phone_enabled: false,
          personal_readonly_api_enabled: false,
        }}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        interval="15m"
        onChangeInterval={vi.fn()}
        initialViewPrefs={{ visibleCount: Number.NaN }}
        tickerStore={createTickerStore()}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId=""
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={null}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(bridge.getFuturesMarketSnapshot).toHaveBeenCalled();
    });
    expect(container.textContent).not.toContain('NaN');
  });

  it('guards FuturesWorkspaceView header against Infinity tick prices without rendering NaN% or -- price', async () => {
    const snap = buildDemoFuturesSnapshot('BTCUSDT', '15m');
    const store = createTickerStore();
    store.setInitial([
      {
        symbol: 'BTCUSDT',
        last_price: 96000,
        open_price: Number.POSITIVE_INFINITY,
        high_price: Number.POSITIVE_INFINITY,
        low_price: Number.NEGATIVE_INFINITY,
        quote_volume: 1e9,
        event_time_ms: Date.now(),
      },
    ]);
    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(snap),
    };
    const { container } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={{
          theme: 'Dark',
          proxy_mode: { kind: 'direct_first_auto' },
          phone_cooldown_secs: 300,
          tts_enabled: false,
          popup_enabled: false,
          feishu_enabled: false,
          wechat_pushplus_enabled: false,
          wxpusher_enabled: false,
          voice_phone_provider: 'PushPlusVoice',
          voice_phone_enabled: false,
          personal_readonly_api_enabled: false,
        }}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        interval="15m"
        onChangeInterval={vi.fn()}
        tickerStore={store}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId=""
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={null}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(bridge.getFuturesMarketSnapshot).toHaveBeenCalled();
    });
    expect(container.textContent).not.toContain('NaN');
    expect(container.textContent).not.toContain('Infinity');
  });

  it('prevents Infinity open_price from rendering NaN% in App TickerTapeBar', async () => {
    const bridge: BcmBridge = {
      ...defaultBridge,
      getInitialTicks: vi.fn().mockResolvedValue([
        {
          symbol: 'BTCUSDT',
          last_price: 96000,
          open_price: Number.POSITIVE_INFINITY,
          high_price: 97000,
          low_price: 95000,
          quote_volume: 1_000_000_000,
          event_time_ms: Date.now(),
        },
      ]),
    };

    const { container } = render(<App bridge={bridge} />);
    await waitFor(() => {
      expect(screen.getAllByText('BTCUSDT').length).toBeGreaterThan(0);
    });
    expect(container.textContent).not.toContain('NaN%');
  });

  it('guards AutoStrategyView equity polyline against NaN and large arrays without stack overflow', async () => {
    const state = buildDemoStrategyState();
    const report = buildDemoBacktestReport('BTCUSDT', '15m', 'RegimeAdaptive');
    const bigCurve = Array.from({ length: 150000 }, (_, i) => ({
      timestamp_ms: 1_700_000_000_000 + i * 60_000,
      equity_usdt: i === 0 ? Number.NaN : 1000 + (i % 100),
      drawdown_pct: 1,
    }));
    report.equity_curve = bigCurve;

    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(state),
    };

    const { container } = render(
      <AutoStrategyView
        bridge={bridge}
        initialCache={{
          state,
          secretStatus: null,
          btSymbol: 'BTCUSDT',
          btInterval: '15m',
          btLimit: 500,
          selectedReportPreset: 'RegimeAdaptive',
          reports: [report],
          lastBacktestRisk: null,
        }}
        proxyMode={{ kind: 'direct_first_auto' }}
      />,
    );

    await waitFor(() => {
      const polyline = container.querySelector('polyline');
      expect(polyline).not.toBeNull();
      expect(polyline?.getAttribute('points')).not.toContain('NaN');
    });
  });
});
