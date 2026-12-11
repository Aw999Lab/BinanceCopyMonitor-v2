import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../bridge/client';
import type {
  AnomalyRuleConfig,
  BcmBridge,
  DerivativesOverview,
  TickerTick,
  TraderFullSnapshot,
} from '../bridge/types';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { LeadTraderDetailView } from './copy-trading/LeadTraderDetailView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';

const DEFAULT_RULE_CONFIG: AnomalyRuleConfig = {
  rapid_move_1m_pct: 2.2,
  rapid_move_5m_pct: 4.0,
  volume_surge_mult: 3.5,
  whale_trade_usdt: 500_000,
  single_liq_usdt: 200_000,
  cascade_liq_60s_usdt: 1_000_000,
  extreme_funding_pct: 0.05,
  oi_surge_5m_pct: 3.0,
  symbol_cooldown_secs: 300,
  phone_on_rapid_move: false,
  phone_on_liquidation_cascade: false,
  phone_on_oi_funding: false,
};

function makeTestBridge(overrides: Partial<BcmBridge> = {}): BcmBridge {
  return {
    ...defaultBridge,
    getSettings: vi.fn().mockResolvedValue({
      theme: 'Dark',
      proxy_mode: { kind: 'direct_first_auto' },
      phone_cooldown_secs: 300,
      tts_enabled: false,
      popup_enabled: true,
      feishu_enabled: false,
      wechat_pushplus_enabled: false,
      wxpusher_enabled: false,
      voice_phone_provider: 'PushPlusVoice',
      voice_phone_enabled: false,
      personal_readonly_api_enabled: false,
    }),
    getEndpointHealth: vi.fn().mockResolvedValue([]),
    probeEndpoints: vi.fn().mockResolvedValue([]),
    getInitialTicks: vi.fn().mockResolvedValue([]),
    onTickerBatch: vi.fn().mockResolvedValue(() => {}),
    subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
    getFuturesWsStatus: vi.fn().mockResolvedValue({
      symbol: 'BTCUSDT',
      connected: true,
      reconnecting: false,
      attempt: 0,
      last_event_ms: 1796425200000,
      last_error: null,
      via_proxy: false,
    }),
    getAnomalyWsStatus: vi.fn().mockResolvedValue({
      connected: true,
      reconnecting: false,
      attempt: 0,
      last_event_ms: 1796425200000,
      last_error: null,
      via_proxy: false,
    }),
    listAlerts: vi.fn().mockResolvedValue([]),
    listPriceAlertRules: vi.fn().mockResolvedValue([]),
    listElfAnomalies: vi.fn().mockResolvedValue([]),
    getAnomalyRuleConfig: vi.fn().mockResolvedValue(DEFAULT_RULE_CONFIG),
    getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
      symbol: 'BTCUSDT',
      candles: [],
      bids: [],
      asks: [],
      trades: [],
      mark_price: 100_000,
      last_event_ms: 1796425200000,
    }),
    getDerivativesOverview: vi.fn().mockResolvedValue(null),
    getTraderSnapshot: vi.fn().mockResolvedValue(null),
    ...overrides,
  };
}

function makeDerivativesOverview(
  overrides: Partial<DerivativesOverview> = {},
): DerivativesOverview {
  return {
    symbol: 'BTCUSDT',
    period: '5m',
    mark_price: 100_000,
    index_price: 100_000,
    funding_rate_pct: 0.02,
    funding_interval_hours: 1,
    annualized_pct: 175.2,
    next_funding_time_ms: 1796428800000,
    current_oi_usdt: 1_000_000_000,
    oi_change_5m_pct: 0.2,
    oi_change_1h_pct: 1.5,
    top_trader_long_pct: 55,
    top_trader_short_pct: 45,
    top_trader_ls_ratio: 1.22,
    taker_buy_pct: 52,
    taker_sell_pct: 48,
    taker_bs_ratio: 1.08,
    liq_long_1h_usdt: 0,
    liq_short_1h_usdt: 0,
    oi_series: [],
    top_ls_series: [],
    taker_vol_series: [],
    liquidation_bands: [],
    funding_top_positive: [],
    funding_top_negative: [],
    recent_liquidations: [],
    coinglass_api_enhanced: false,
    fetched_at_ms: 1796425200000,
    ...overrides,
  };
}

function makeTraderSnap(overrides: Partial<TraderFullSnapshot> = {}): TraderFullSnapshot {
  return {
    portfolio_id: 'trader_430',
    nickname: '精度测试员',
    avatar_url: null,
    status: 'Active',
    position_show: true,
    time_range: '30D',
    current_copy_count: 10,
    max_copy_count: 100,
    total_copy_count: 20,
    close_lead_count: 0,
    aum_usdt: 10_000,
    copy_aum_usdt: 10_000,
    margin_balance_usdt: 10_000,
    copier_pnl_usdt: 0,
    profit_sharing_rate: 10,
    min_copy_usdt: 100,
    roi_30d: 12,
    pnl_30d: 1_200,
    mdd_30d: 5,
    win_rate_30d: 60,
    sharp_ratio: 1,
    win_orders: 12,
    total_orders: 20,
    tags: [],
    roi_curve: [],
    coin_preferences: [],
    leverage_summary: {
      static_wallet_usdt: 10_000,
      dynamic_equity_usdt: 10_000,
      total_notional_usdt: 0,
      total_unrealized_pnl_usdt: 0,
      nominal_leverage: 0,
      effective_leverage: 0,
    },
    positions: [],
    timeline: [],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: Date.now(),
    ...overrides,
  };
}

const BTC_TICK_MAP: Record<string, TickerTick> = {
  BTCUSDT: {
    symbol: 'BTCUSDT',
    last_price: 100_000,
    open_price: 99_000,
    high_price: 101_000,
    low_price: 98_000,
    quote_volume: 1_000_000_000,
    event_time_ms: 1796425200000,
  },
};

describe('Issue #430 precision & consistency regressions', () => {
  it('classifies 1h +0.02% funding rate as extreme crowding and shows + sign on annualized rate in AnomalyRadarView', async () => {
    const overview = makeDerivativesOverview({
      funding_rate_pct: 0.02,
      funding_interval_hours: 1,
      funding_top_positive: [
        {
          symbol: 'ACEUSDT',
          mark_price: 2.5,
          index_price: 2.5,
          funding_rate_pct: 0.02,
          annualized_pct: 175.2,
          funding_interval_hours: 1,
          next_funding_time_ms: 1796428800000,
        },
      ],
    });
    const bridge = makeTestBridge({
      getDerivativesOverview: vi.fn().mockResolvedValue(overview),
    });

    render(
      <AnomalyRadarView
        bridge={bridge}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
        elfItems={[]}
        liveLiqs={[]}
        rules={[]}
        ruleConfig={DEFAULT_RULE_CONFIG}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
        initialBtcOverview={overview}
        initialBtcOverviewUpdatedAtMs={1796425200000}
      />,
    );

    await waitFor(() => expect(screen.getByText(/极端多头拥挤/)).toBeInTheDocument());
    expect(screen.getByText(/折合年化 \+175\.2%/)).toBeInTheDocument();
  });

  it('handles bilateral hedge positions, zero-margin flat trader, and <=1 USDT equity cliff in FuturesWorkspaceView', async () => {
    const hedgeSnap = makeTraderSnap({
      portfolio_id: 'hedge_trader',
      nickname: '双向测试员',
      margin_balance_usdt: 10_000,
      leverage_summary: {
        static_wallet_usdt: 10_000,
        dynamic_equity_usdt: 10_000,
        total_notional_usdt: 150_000,
        total_unrealized_pnl_usdt: 0,
        nominal_leverage: 15,
        effective_leverage: 15,
      },
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: 1.0,
          entry_price: 98_000,
          mark_price: 100_000,
          unrealized_pnl: 2_000,
          roe_pct: 20,
          leverage: 10,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
        {
          symbol: 'BTCUSDT',
          side: 'Short',
          qty: 0.5,
          entry_price: 102_000,
          mark_price: 100_000,
          unrealized_pnl: 1_000,
          roe_pct: 20,
          leverage: 10,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
    });

    const deriv1h = makeDerivativesOverview({
      funding_rate_pct: 0.02,
      funding_interval_hours: 1,
    });

    const bridge = makeTestBridge({
      getDerivativesOverview: vi.fn().mockResolvedValue(deriv1h),
    });
    const settings = await bridge.getSettings();

    const { rerender } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={BTC_TICK_MAP}
        alertHistory={[]}
        watchedTraders={[
          {
            portfolio_id: 'hedge_trader',
            nickname: '双向测试员',
            avatar_url: null,
            tier: 'VipSubSecond',
            alerts_enabled: true,
            phone_call_enabled: false,
            added_at_ms: 1796425200000,
          },
        ]}
        traderSnapshots={{ hedge_trader: hedgeSnap }}
        benchmarkTraderId="hedge_trader"
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={deriv1h}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    // 1) 1h +0.02% top-bar funding rate should show extreme crowding title
    expect(screen.getByTitle('极端多头拥挤')).toBeInTheDocument();

    // 2) Hedge positions (1.0 Long + 0.5 Short = 150,000 gross / 10,000 margin = 15.00x) + both entry diffs + bilateral notice
    expect(screen.getByText('15.00x')).toBeInTheDocument();
    expect(screen.getAllByText(/双向持仓/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/距带单均价 \(多 98,000\.0\)/)).toBeInTheDocument();
    expect(screen.getByText(/距带单均价 \(空 102,000\.0\)/)).toBeInTheDocument();

    // 3) Zero-margin flat trader must warn & output 0 qty instead of falling back to 1.00x
    const zeroFlatSnap = makeTraderSnap({
      portfolio_id: 'zero_flat',
      nickname: '零净值空仓',
      margin_balance_usdt: 0,
      positions: [],
    });
    rerender(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={BTC_TICK_MAP}
        alertHistory={[]}
        watchedTraders={[
          {
            portfolio_id: 'zero_flat',
            nickname: '零净值空仓',
            avatar_url: null,
            tier: 'VipSubSecond',
            alerts_enabled: true,
            phone_call_enabled: false,
            added_at_ms: 1796425200000,
          },
        ]}
        traderSnapshots={{ zero_flat: zeroFlatSnap }}
        benchmarkTraderId="zero_flat"
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={deriv1h}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );
    expect(screen.getByText(/对标带单员当前空仓（有效杠杆 0\.00x），暂不建议跟随开仓/)).toBeInTheDocument();
    expect(screen.queryByText('0.000 BTC')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '复制建议开仓数量' })).not.toBeInTheDocument();

    // 4) <= 0.01 USDT equity while holding BTCUSDT must NOT show 100,000x; must show ∞ conservative 1.00x protection
    const cliffSnap = makeTraderSnap({
      portfolio_id: 'cliff_trader',
      nickname: '纯浮盈高危',
      margin_balance_usdt: 0.01,
      leverage_summary: {
        static_wallet_usdt: 0,
        dynamic_equity_usdt: 0.01,
        total_notional_usdt: 1_000,
        total_unrealized_pnl_usdt: 100,
        nominal_leverage: null,
        effective_leverage: null,
      },
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: 0.01,
          entry_price: 90_000,
          mark_price: 100_000,
          unrealized_pnl: 100,
          roe_pct: 139.6,
          leverage: null,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
    });
    rerender(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={BTC_TICK_MAP}
        alertHistory={[]}
        watchedTraders={[
          {
            portfolio_id: 'cliff_trader',
            nickname: '纯浮盈高危',
            avatar_url: null,
            tier: 'VipSubSecond',
            alerts_enabled: true,
            phone_call_enabled: false,
            added_at_ms: 1796425200000,
          },
        ]}
        traderSnapshots={{ cliff_trader: cliffSnap }}
        benchmarkTraderId="cliff_trader"
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={deriv1h}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="watched_positions"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );
    expect(screen.queryByText(/100,000\.00x/)).not.toBeInTheDocument();
    expect(screen.getByText(/按 1\.00x 保守估算/)).toBeInTheDocument();
    expect(screen.getAllByText(/全仓 \(按10x估回报率\)/).length).toBeGreaterThan(0);
    expect(screen.getByText(/\+139\.60%/)).toBeInTheDocument();
  });

  it('displays 2-decimal ROE% and explicit 10x cross-margin ROE hint in LeadTraderDetailView when leverage is null', () => {
    const snap = makeTraderSnap({
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: 0.5,
          entry_price: 90_000,
          mark_price: 100_000,
          unrealized_pnl: 5_000,
          roe_pct: 139.6,
          leverage: null,
          leverage_inferred: false,
          is_hidden_penetrated: true,
        },
      ],
    });

    render(
      <LeadTraderDetailView
        snapshot={snap}
        timeRange="30D"
        onChangeTimeRange={vi.fn()}
        watchedRecord={undefined}
        onUpsertWatch={vi.fn().mockResolvedValue(undefined)}
        onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
        onBack={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    expect(screen.getByText(/全仓 \(按10x估回报率\)/)).toBeInTheDocument();
    expect(screen.getByText(/\+139\.60%/)).toBeInTheDocument();
  });
});
