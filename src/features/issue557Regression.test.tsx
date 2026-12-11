import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  applyLocalMemePaperClose,
  applyLocalMemePaperSnipe,
  defaultBridge,
} from '../bridge/client';
import type {
  BcmBridge,
  DerivativesOverview,
  KlineBar,
  SymbolTradeSpec,
  TickerTick,
  TraderFullSnapshot,
} from '../bridge/types';
import {
  aggregateOrderBookLevels,
  computeChartScale,
  FuturesWorkspaceView,
} from './futures/FuturesWorkspaceView';

function makeBar(openTimeMs: number, price: number, spread = 0.005): KlineBar {
  return {
    open_time_ms: openTimeMs,
    close_time_ms: openTimeMs + 59_999,
    open: price,
    high: price * (1 + spread),
    low: price * (1 - spread),
    close: price * (1 + spread * 0.4),
    volume: 1000,
    quote_volume: 1000 * price,
    is_closed: true,
  };
}

function makeMicroBridge(
  symbol: string,
  spec: SymbolTradeSpec,
  asks: [string, string][],
  bids: [string, string][],
  barPrice: number,
): BcmBridge {
  const klines = Array.from({ length: 40 }, (_, i) => makeBar(1_700_000_000_000 + i * 60_000, barPrice));
  const deriv: DerivativesOverview = {
    symbol,
    period: '15m',
    mark_price: barPrice,
    index_price: barPrice,
    funding_rate_pct: 0.01,
    funding_interval_hours: 8,
    annualized_pct: 10.95,
    next_funding_time_ms: Date.now() + 3_600_000,
    current_oi_usdt: 1_000_000,
    oi_change_5m_pct: 0.1,
    oi_change_1h_pct: 0.5,
    top_trader_long_pct: 52,
    top_trader_short_pct: 48,
    top_trader_ls_ratio: 1.08,
    taker_buy_pct: 51,
    taker_sell_pct: 49,
    taker_bs_ratio: 1.04,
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
    fetched_at_ms: Date.now(),
  };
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
    getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
      symbol,
      interval: '15m',
      klines,
      depth: { symbol, asks, bids },
      recent_trades: [],
      spec,
    }),
    getDerivativesOverview: vi.fn().mockResolvedValue(deriv),
  };
}

describe('Issue #557 precision, hedge sizing, micro-price scale, and Meme preview accounting', () => {
  it('blocks single-side sizing on fully hedged traders, hides copy button when qty <= 0, and respects step_size decimals', async () => {
    const btcSpec: SymbolTradeSpec = {
      symbol: 'BTCUSDT',
      base_asset: 'BTC',
      quote_asset: 'USDT',
      tick_size: 0.1,
      step_size: 0.0001,
      min_qty: 0.0001,
      min_notional: 5,
      price_precision: 1,
      quantity_precision: 1,
    };
    const bridge = makeMicroBridge(
      'BTCUSDT',
      btcSpec,
      [['100001.0', '1']],
      [['100000.0', '1']],
      100_000,
    );
    const settings = await bridge.getSettings();
    const tickMap: Record<string, TickerTick> = {
      BTCUSDT: {
        symbol: 'BTCUSDT',
        last_price: 100_000,
        open_price: 99_000,
        high_price: 101_000,
        low_price: 98_000,
        quote_volume: 100_000_000,
        event_time_ms: Date.now(),
      },
    };
    const fullyHedgedSnap: TraderFullSnapshot = {
      portfolio_id: 'fully-hedged-557',
      nickname: '等量对冲员',
      avatar_url: null,
      status: 'Active',
      position_show: true,
      time_range: '30D',
      current_copy_count: 10,
      max_copy_count: 100,
      total_copy_count: 20,
      close_lead_count: 0,
      aum_usdt: 50_000,
      copy_aum_usdt: 50_000,
      margin_balance_usdt: 10_000,
      copier_pnl_usdt: 0,
      profit_sharing_rate: 10,
      min_copy_usdt: 100,
      roi_30d: 10,
      pnl_30d: 1_000,
      mdd_30d: 5,
      win_rate_30d: 60,
      sharp_ratio: 1.5,
      win_orders: 12,
      total_orders: 20,
      tags: [],
      roi_curve: [],
      coin_preferences: [],
      timeline: [],
      recent_orders: [],
      position_history: [],
      fetched_at_ms: Date.now(),
      leverage_summary: {
        static_wallet_usdt: 10_000,
        dynamic_equity_usdt: 10_000,
        total_notional_usdt: 200_000,
        total_unrealized_pnl_usdt: 0,
        nominal_leverage: 20,
        effective_leverage: 20,
      },
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: 1.0,
          entry_price: 99_000,
          mark_price: 100_000,
          unrealized_pnl: 1_000,
          roe_pct: 10,
          leverage: 20,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
        {
          symbol: 'BTCUSDT',
          side: 'Short',
          qty: 1.0,
          entry_price: 101_000,
          mark_price: 100_000,
          unrealized_pnl: -1_000,
          roe_pct: -10,
          leverage: 20,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
    };
    const oneLegSnap: TraderFullSnapshot = {
      ...fullyHedgedSnap,
      portfolio_id: 'one-leg-557',
      nickname: '高精度单腿',
      leverage_summary: {
        ...fullyHedgedSnap.leverage_summary,
        total_notional_usdt: 1_234,
        nominal_leverage: 0.1234,
        effective_leverage: 0.1234,
      },
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: 0.01234,
          entry_price: 99_000,
          mark_price: 100_000,
          unrealized_pnl: 12.34,
          roe_pct: 1,
          leverage: 10,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
    };

    const deriv = await bridge.getDerivativesOverview('BTCUSDT', '15m');
    const { rerender } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={tickMap}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{ 'fully-hedged-557': fullyHedgedSnap, 'one-leg-557': oneLegSnap }}
        benchmarkTraderId="fully-hedged-557"
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={deriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText(/完全对冲/).length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/完全对冲|净敞口为 0/);
    expect(screen.queryByRole('button', { name: '复制建议开仓数量' })).not.toBeInTheDocument();
    expect(screen.getByText('建议开仓数量').closest('.f-sizer-row')).toHaveTextContent('--');

    // Switch to one-leg trader with step_size=0.0001 and stale quantity_precision=1 -> must show 4 decimals
    rerender(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={tickMap}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{ 'fully-hedged-557': fullyHedgedSnap, 'one-leg-557': oneLegSnap }}
        benchmarkTraderId="one-leg-557"
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={deriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      // capital=10000, copyRatio=0.5, traderNotional=1234 -> rawNotional=617 -> rawQty=0.00617 -> step 0.0001 => 0.0061 BTC
      expect(screen.getByText('0.0061 BTC')).toBeInTheDocument();
    });
  }, 15000);

  it('scales computeChartScale cleanly for micro-price coins without 1e-6/1e-8 distortion', () => {
    const microBars1e5 = [
      makeBar(1_700_000_000_000, 0.00001, 0.0025),
      makeBar(1_700_000_060_000, 0.00001002, 0.0025),
    ];
    const scale1e5 = computeChartScale({
      width: 760,
      height: 460,
      visibleBars: microBars1e5,
      showTraderOverlay: false,
      fitTraderOverlay: false,
      traderOverlayLines: [],
      scaleAnchorPrice: 0.00001,
      showLiqOverlay: false,
      fitAllLiqBands: false,
      liquidationBands: [],
      tickSize: 1e-8,
    });
    // Actual candle range is ~5e-8; span must stay tight (~6e-8), never blown up to 1.16e-6
    expect(scale1e5.maxP - scale1e5.minP).toBeLessThan(2e-7);
    expect(scale1e5.minP).toBeGreaterThan(0);

    const sub1e8Bars = [
      makeBar(1_700_000_000_000, 5e-9, 0.005),
      makeBar(1_700_000_060_000, 5.02e-9, 0.005),
    ];
    const scaleSub1e8 = computeChartScale({
      width: 760,
      height: 460,
      visibleBars: sub1e8Bars,
      showTraderOverlay: false,
      fitTraderOverlay: false,
      traderOverlayLines: [],
      scaleAnchorPrice: 5e-9,
      showLiqOverlay: false,
      fitAllLiqBands: false,
      liquidationBands: [],
      tickSize: 1e-10,
    });
    expect(scaleSub1e8.minP).toBeGreaterThan(0);
    expect(scaleSub1e8.minP).toBeLessThan(5e-9);
    expect(scaleSub1e8.maxP).toBeGreaterThan(5e-9);

    // Sub-$1 anchor must reject >15% out-of-range trader line when fitTraderOverlay=false
    const scaleWithFarLine = computeChartScale({
      width: 760,
      height: 460,
      visibleBars: microBars1e5,
      showTraderOverlay: true,
      fitTraderOverlay: false,
      traderOverlayLines: [
        {
          portfolioId: 'micro-trader',
          nickname: '微价测试',
          isBenchmark: true,
          isTemporaryBenchmark: false,
          pos: {
            symbol: 'MICROUSDT',
            side: 'Long',
            qty: 1000,
            entry_price: 0.00005,
            mark_price: 0.00001,
            unrealized_pnl: -0.04,
            roe_pct: -400,
            leverage: 10,
            leverage_inferred: false,
            is_hidden_penetrated: false,
          },
          liqPrice: 0.000002,
          effectiveLev: 10,
        },
      ],
      scaleAnchorPrice: 0.00001,
      showLiqOverlay: false,
      fitAllLiqBands: false,
      liquidationBands: [],
      tickSize: 1e-8,
    });
    expect(scaleWithFarLine.maxP).toBeLessThan(0.000015);
  });

  it('aggregates micro-price (< 5e-9) and high-ratio order book levels without collapsing to 0', () => {
    const microBids = aggregateOrderBookLevels(
      [
        { price: 4.2e-9, qty: 100, total: 100 },
        { price: 3.1e-9, qty: 200, total: 300 },
        { price: 2.0e-9, qty: 300, total: 600 },
      ],
      1e-9,
      false,
      6,
    );
    expect(microBids.map((r) => r.price)).toEqual([4e-9, 3e-9, 2e-9]);
    expect(microBids.map((r) => r.total)).toEqual([100, 300, 600]);

    const highRatioAsks = aggregateOrderBookLevels(
      [
        { price: 100000.0001 + 1e-11, qty: 2, total: 2 },
        { price: 100000.0001, qty: 3, total: 5 },
      ],
      0.0001,
      true,
      6,
    );
    expect(highRatioAsks).toHaveLength(1);
    expect(highRatioAsks[0].price).toBeCloseTo(100000.0001, 6);
    expect(highRatioAsks[0].qty).toBe(5);
  });

  it('conserves Meme preview equity and honors 99% tax cap in browser fallback', async () => {
    const state0 = await defaultBridge.resetPaperMemePortfolio(500);
    const firstCand = state0.candidates.find((c) => c.audit.passed)!;
    const afterSnipe = await defaultBridge.paperSnipeGoldenDog(firstCand.token_address, firstCand.chain);
    const pos = afterSnipe.portfolio.open_positions[0];
    expect(pos).toBeDefined();

    const expectedEquityDelta = afterSnipe.portfolio.equity_usdt - afterSnipe.portfolio.initial_capital_usdt;
    expect(expectedEquityDelta).toBeCloseTo(pos.unrealized_pnl_usdt, 8);

    const afterClose = await defaultBridge.closePaperMemePosition(pos.id);
    expect(afterClose.portfolio.open_positions).toHaveLength(0);
    expect(afterClose.portfolio.equity_usdt - afterClose.portfolio.initial_capital_usdt).toBeCloseTo(
      afterClose.portfolio.realized_pnl_usdt,
      8,
    );

    // High-tax candidate (50% buy / 50% sell, clamped up to 99%, NOT 25%)
    const highTaxBase = structuredClone(state0);
    highTaxBase.candidates = [
      {
        ...firstCand,
        token_address: '0xHighTax50Token',
        symbol: 'TAX50',
        audit: { ...firstCand.audit, buy_tax_pct: 50, sell_tax_pct: 50, passed: true },
      },
      {
        ...firstCand,
        token_address: '0xOverTax120Token',
        symbol: 'TAX120',
        audit: { ...firstCand.audit, buy_tax_pct: 120, sell_tax_pct: 120, passed: true },
      },
    ];
    const sniped50 = applyLocalMemePaperSnipe(highTaxBase, '0xHighTax50Token', firstCand.chain);
    const pos50 = sniped50.portfolio.open_positions[0];
    expect(pos50.buy_tax_pct).toBe(50);
    expect(pos50.sell_tax_pct).toBe(50);
    expect(sniped50.portfolio.equity_usdt - sniped50.portfolio.initial_capital_usdt).toBeCloseTo(
      pos50.unrealized_pnl_usdt,
      8,
    );

    const sniped120 = applyLocalMemePaperSnipe(highTaxBase, '0xOverTax120Token', firstCand.chain);
    expect(sniped120.portfolio.open_positions[0].buy_tax_pct).toBe(99);
    expect(sniped120.portfolio.open_positions[0].sell_tax_pct).toBe(99);

    const closed50 = applyLocalMemePaperClose(sniped50, pos50.id);
    expect(closed50.portfolio.equity_usdt - closed50.portfolio.initial_capital_usdt).toBeCloseTo(
      closed50.portfolio.realized_pnl_usdt,
      8,
    );
  }, 15000);

  it('(#555) displays COIN-M notional in USD (not USDT) and preserves >10 decimal step display precision', async () => {
    const coinMSpec: SymbolTradeSpec = {
      symbol: 'BTCUSD_PERP',
      base_asset: 'BTC',
      quote_asset: 'USD',
      tick_size: 0.1,
      step_size: 1,
      min_qty: 1,
      min_notional: 100,
      price_precision: 1,
      quantity_precision: 0,
    };
    const bridge = makeMicroBridge(
      'BTCUSD_PERP',
      coinMSpec,
      [['100001.0', '10']],
      [['100000.0', '10']],
      100_000,
    );
    const settings = await bridge.getSettings();
    const tickMap: Record<string, TickerTick> = {
      BTCUSD_PERP: {
        symbol: 'BTCUSD_PERP',
        last_price: 100_000,
        open_price: 99_000,
        high_price: 101_000,
        low_price: 98_000,
        quote_volume: 100_000_000,
        event_time_ms: Date.now(),
      },
    };
    const deriv = await bridge.getDerivativesOverview('BTCUSD_PERP');
    const { rerender } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSD_PERP"
        onChangeSymbol={vi.fn()}
        tickMap={tickMap}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={deriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      const notionalRow = screen.getByText('折合名义价值').closest('.f-sizer-row');
      expect(notionalRow).toHaveTextContent(/USD/);
      expect(notionalRow).not.toHaveTextContent(/USDT/);
    });

    // Sub-1e-10 step_size (1e-11) must display full 11 decimals instead of truncating to 0.0000000000
    const microStepSpec: SymbolTradeSpec = {
      symbol: 'TINYUSDT',
      base_asset: 'TINY',
      quote_asset: 'USDT',
      tick_size: 1e-11,
      step_size: 1e-11,
      min_qty: 1e-11,
      min_notional: 5,
      price_precision: 11,
      quantity_precision: 11,
    };
    const microBridge = makeMicroBridge(
      'TINYUSDT',
      microStepSpec,
      [['1000000000001', '1']],
      [['1000000000000', '1']],
      1_000_000_000_000,
    );
    rerender(
      <FuturesWorkspaceView
        bridge={microBridge}
        settings={settings}
        activeSymbol="TINYUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{
          TINYUSDT: {
            symbol: 'TINYUSDT',
            last_price: 1_000_000_000_000,
            open_price: 1_000_000_000_000,
            high_price: 1_000_000_000_000,
            low_price: 1_000_000_000_000,
            quote_volume: 1_000_000,
            event_time_ms: Date.now(),
          },
        }}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={deriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      // capital=10000, copyRatio=0.5, 1x -> rawNotional=5000, price=1e12 -> rawQty=5e-9 -> 500 * 1e-11 = 0.00000000500
      const qtyRow = screen.getByText('建议开仓数量').closest('.f-sizer-row');
      expect(qtyRow).toHaveTextContent('0.00000000500 TINY');
    });
  }, 15000);
});
