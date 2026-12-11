import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../bridge/client';
import type {
  BcmBridge,
  FuturesMarketSnapshot,
  MemeRadarDashboardState,
  TraderFullSnapshot,
} from '../bridge/types';
import { LeadTraderDetailView } from './copy-trading/LeadTraderDetailView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { AutoStrategyView } from './strategy/AutoStrategyView';
import { MemeRadarTab } from './strategy/MemeRadarTab';

function makeBaseFuturesSnapshot(
  overrides: Partial<FuturesMarketSnapshot> = {},
): FuturesMarketSnapshot {
  return {
    symbol: 'BTCUSDT',
    interval: '1h',
    klines: [
      {
        open_time_ms: 1796420000000,
        close_time_ms: 1796423599999,
        open: 90_000,
        high: 91_000,
        low: 89_500,
        close: 90_500,
        volume: 12.345,
        quote_volume: 1_111_050,
        is_closed: true,
      },
      {
        open_time_ms: 1796423600000,
        close_time_ms: 1796427199999,
        open: 90_500,
        high: 99_500,
        low: 90_200,
        close: 99_000,
        volume: 0.045,
        quote_volume: 4_455,
        is_closed: true,
      },
    ],
    depth: {
      symbol: 'BTCUSDT',
      asks: [{ price: 99_001.1, qty: 1.5, total: 1.5 }],
      bids: [{ price: 98_999.9, qty: 2.0, total: 2.0 }],
      updated_at_ms: 1796427200000,
    },
    recent_trades: [
      {
        id: 1,
        symbol: 'BTCUSDT',
        price: 99_000,
        qty: 0.045,
        is_buyer_maker: false,
        timestamp_ms: 1796427200000,
      },
    ],
    spec: {
      symbol: 'BTCUSDT',
      base_asset: 'BTC',
      quote_asset: 'USDT',
      tick_size: 0.1,
      step_size: 0.001,
      min_qty: 0.001,
      min_notional: 50,
      price_precision: 1,
      quantity_precision: 3,
    },
    fetched_at_ms: 1796427200000,
    ...overrides,
  };
}

function makeFuturesBridge(snap: FuturesMarketSnapshot): BcmBridge {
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
    subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
    getFuturesMarketSnapshot: vi.fn().mockResolvedValue(snap),
    getFuturesWsStatus: vi.fn().mockResolvedValue({
      symbol: snap.symbol,
      connected: true,
      reconnecting: false,
      attempt: 0,
      last_event_ms: 1796427200000,
      last_error: null,
      via_proxy: false,
    }),
    onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
    onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
    onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    onFuturesMarkPriceUpdate: vi.fn().mockResolvedValue(() => {}),
    onFuturesWsStatus: vi.fn().mockResolvedValue(() => {}),
    onFuturesMarketBackfill: vi.fn().mockResolvedValue(() => {}),
    getDerivativesOverview: vi.fn().mockRejectedValue(new Error('loading/unavailable')),
    onDerivativesOverviewUpdated: vi.fn().mockResolvedValue(() => {}),
  };
}

describe('Issue #429 frontend financial precision & formatting regressions', () => {
  it('shows -- for missing mark price and 24h change instead of faking last trade or K-line span', async () => {
    const snap = makeBaseFuturesSnapshot();
    const bridge = makeFuturesBridge(snap);
    const settings = await bridge.getSettings();

    const { container } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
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

    // Wait for snapshot to load (refPrice = 99,000.0)
    await waitFor(() => {
      expect(container.querySelector('.sym-header-price')?.textContent).toContain('99,000.0');
    });

    // 1) Mark price missing -> must show '--', NOT '99,000.0'
    const markStat = Array.from(container.querySelectorAll('.sym-stat')).find(
      (el) => el.querySelector('.sym-stat-k')?.textContent?.trim() === '标记价格',
    );
    expect(markStat?.querySelector('.sym-stat-v')?.textContent?.trim()).toBe('--');

    // 2) 24h ticker missing -> must show '--' in header price sub-line, NOT +10.00% from K-line span
    const headerPriceDivs = container.querySelectorAll('.sym-header-price > div');
    expect(headerPriceDivs[1]?.textContent?.trim()).toBe('--');

    // 3) K-line volume HUD uses symbolSpec.quantity_precision (BTCUSDT = 3 -> '量 0.045', not '量 0.0')
    expect(container.textContent).toContain('量 0.045');

    // 4) Benchmark trader position with unrealized_pnl = -0.001 and roe_pct = -0.2 must not render green +0.00 USDT
    const traderSnap: TraderFullSnapshot = {
      portfolio_id: 'bench-429',
      nickname: '微亏对照员',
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
      roi_30d: 1,
      pnl_30d: 10,
      mdd_30d: 1,
      win_rate_30d: 50,
      sharp_ratio: 1,
      win_orders: 1,
      total_orders: 2,
      tags: [],
      roi_curve: [],
      coin_preferences: [],
      leverage_summary: {
        static_wallet_usdt: 10_000,
        dynamic_equity_usdt: 10_000,
        total_notional_usdt: 1_000,
        total_unrealized_pnl_usdt: -0.001,
        nominal_leverage: 1,
        effective_leverage: 1,
      },
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: 0.01,
          entry_price: 99_000,
          mark_price: 99_000,
          unrealized_pnl: -0.001,
          roe_pct: -0.2,
          leverage: 10,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
        {
          symbol: 'ETHUSDT',
          side: 'Short',
          qty: 0.1,
          entry_price: 3_500,
          mark_price: 3_500,
          unrealized_pnl: Number.NaN,
          roe_pct: Number.NaN,
          leverage: 10,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
      timeline: [],
      recent_orders: [],
      position_history: [],
      fetched_at_ms: 1796427200000,
    };
    const { container: c2 } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[
          {
            portfolio_id: 'bench-429',
            nickname: '微亏对照员',
            avatar_url: null,
            tier: 'VipSubSecond',
            alerts_enabled: true,
            phone_call_enabled: false,
            added_at_ms: 1796427200000,
          },
        ]}
        traderSnapshots={{ 'bench-429': traderSnap }}
        benchmarkTraderId="bench-429"
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={null}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="watched_positions"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );
    const benchLossCell = await waitFor(() => {
      const el = Array.from(c2.querySelectorAll('td')).find((td) =>
        td.textContent?.includes('0.00 USDT (-0.20%)'),
      );
      expect(el).toBeTruthy();
      return el!;
    });
    expect(benchLossCell.textContent).not.toContain('+0.00 USDT');
    expect(benchLossCell.style.color).toBe('var(--color-Sell)');
    const benchNanCell = Array.from(c2.querySelectorAll('td')).find((td) =>
      td.textContent?.includes('-- (--)'),
    );
    expect(benchNanCell).toBeTruthy();
    expect(benchNanCell!.style.color).toBe('var(--color-SecondaryText)');
  });

  it('preserves live exchangeInfo 3-decimal precision for unlisted <$1 symbols, formats integer-step K-line volume, and aligns orderbook row precision with tickMult', async () => {
    const user = userEvent.setup();
    const unlistedSnap = makeBaseFuturesSnapshot({
      symbol: 'ADAUSDT',
      klines: [
        {
          open_time_ms: 1796420000000,
          close_time_ms: 1796423599999,
          open: 0.450,
          high: 0.455,
          low: 0.449,
          close: 0.452,
          volume: 14_520_300,
          quote_volume: 6_563_175,
          is_closed: true,
        },
      ],
      depth: {
        symbol: 'ADAUSDT',
        asks: [{ price: 0.453, qty: 1000, total: 1000 }],
        bids: [{ price: 0.451, qty: 2000, total: 2000 }],
        updated_at_ms: 1796423600000,
      },
      recent_trades: [
        {
          id: 2,
          symbol: 'ADAUSDT',
          price: 0.452,
          qty: 500,
          is_buyer_maker: false,
          timestamp_ms: 1796423600000,
        },
      ],
      spec: {
        symbol: 'ADAUSDT',
        base_asset: 'ADA',
        quote_asset: 'USDT',
        tick_size: 0.001,
        step_size: 1,
        min_qty: 1,
        min_notional: 5,
        price_precision: 3,
        quantity_precision: 0,
      },
    });
    const bridge = makeFuturesBridge(unlistedSnap);
    const settings = await bridge.getSettings();

    const { container, rerender } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="ADAUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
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
      expect(container.querySelector('.sym-header-price')?.textContent).toContain('0.452');
    });
    // Must preserve 3 decimals (0.452), not widen live exchangeInfo to 5 decimals (0.45200)
    expect(container.querySelector('.sym-header-price')?.textContent).not.toContain('0.45200');
    // Integer-step volume formatted with thousands separator and no fake .0
    expect(container.textContent).toContain('量 14,520,300');
    expect(container.textContent).not.toContain('14520300.0');

    // Switch to ETHUSDT with tickMult = 100 (tick_size = 0.01 -> agg step 1 -> 0 decimals)
    const ethSnap = makeBaseFuturesSnapshot({
      symbol: 'ETHUSDT',
      klines: [
        {
          open_time_ms: 1796420000000,
          close_time_ms: 1796423599999,
          open: 3620.0,
          high: 3625.0,
          low: 3618.0,
          close: 3621.0,
          volume: 100.5,
          quote_volume: 363910,
          is_closed: true,
        },
      ],
      depth: {
        symbol: 'ETHUSDT',
        asks: [{ price: 3621.45, qty: 2.5, total: 2.5 }],
        bids: [{ price: 3620.35, qty: 3.0, total: 3.0 }],
        updated_at_ms: 1796423600000,
      },
      recent_trades: [],
      spec: {
        symbol: 'ETHUSDT',
        base_asset: 'ETH',
        quote_asset: 'USDT',
        tick_size: 0.01,
        step_size: 0.001,
        min_qty: 0.001,
        min_notional: 20,
        price_precision: 2,
        quantity_precision: 3,
      },
    });
    (bridge.getFuturesMarketSnapshot as ReturnType<typeof vi.fn>).mockResolvedValue(ethSnap);

    rerender(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="ETHUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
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

    const tickSelect = await screen.findByRole('combobox', { name: '盘口聚合精度' });
    await user.selectOptions(tickSelect, '100');

    await waitFor(() => {
      const obPrices = Array.from(
        container.querySelectorAll('.ob-row:not(.ob-head-row) span:first-of-type'),
      ).map((el) => el.textContent?.trim());
      expect(obPrices).toContain('3,622');
      expect(obPrices).toContain('3,620');
      expect(obPrices).not.toContain('3,622.00');
      expect(obPrices).not.toContain('3,620.00');
    });
  });

  it('prevents -0.0% in DualZoneRoiChart and green +0.00 USDT for tiny negative timeline realized PnL', async () => {
    const user = userEvent.setup();
    const snap: TraderFullSnapshot = {
      portfolio_id: 'lead-429',
      nickname: '测试带单员',
      avatar_url: null,
      status: 'Active',
      position_show: true,
      time_range: '30D',
      current_copy_count: 100,
      max_copy_count: 500,
      total_copy_count: 120,
      close_lead_count: 10,
      aum_usdt: 50000,
      copy_aum_usdt: 50000,
      margin_balance_usdt: 10000,
      copier_pnl_usdt: -0.001,
      profit_sharing_rate: 10,
      min_copy_usdt: 100,
      roi_30d: -0.2,
      pnl_30d: -0.001,
      mdd_30d: 5,
      win_rate_30d: 60,
      sharp_ratio: 1.5,
      win_orders: 12,
      total_orders: 20,
      tags: [],
      roi_curve: [
        { timestamp_ms: 1, value: -0.02 },
        { timestamp_ms: 2, value: 15.4 },
      ],
      coin_preferences: [],
      leverage_summary: {
        static_wallet_usdt: 10000,
        dynamic_equity_usdt: 10000,
        total_notional_usdt: 20000,
        total_unrealized_pnl_usdt: 0,
        nominal_leverage: 2,
        effective_leverage: 2,
      },
      positions: [],
      timeline: [
        {
          id: 'tl-1',
          symbol: 'BTCUSDT',
          side: 'Long',
          action: 'ReduceStopLoss',
          start_time_ms: 1796427100000,
          end_time_ms: 1796427200000,
          fill_count: 1,
          total_qty: 0.1,
          avg_price: 95000,
          realized_pnl: -0.001,
          qty_before: 0.2,
          qty_after: 0.1,
          avg_cost_after: 95000,
        },
      ],
      recent_orders: [],
      position_history: [],
      fetched_at_ms: 1796427200000,
    };

    const { container } = render(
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

    const roiTexts = Array.from(container.querySelectorAll('svg[viewBox="0 0 720 216"] text')).map(
      (el) => el.textContent?.trim(),
    );
    expect(roiTexts).toContain('0.0%');
    expect(roiTexts).not.toContain('-0.0%');

    await user.click(screen.getByRole('tab', { name: /操作时间线/ }));

    const realizedEl = await screen.findByText(/已锁盈亏/);
    expect(realizedEl.textContent).toContain('0.00 USDT');
    expect(realizedEl.textContent).not.toContain('+0.00 USDT');
    expect((realizedEl as HTMLElement).style.color).not.toBe('var(--color-Buy)');

    expect(container.textContent).not.toContain('+0.00 USDT');
  });

  it('avoids --% and green +0.00U (-0.2%) in AutoStrategyView and MemeRadarTab, and fixes MemeRadarTab token price formatting', async () => {
    const baseState = await defaultBridge.getStrategyState();
    const baseReport = await defaultBridge.runStrategyBacktest('BTCUSDT', '1h', 'TrendBreakout');
    const reportWithEdgeValues = {
      ...baseReport,
      total_return_pct: Number.NaN,
      win_rate_pct: Number.NaN,
      trades: [
        {
          id: 'bt-edge-1',
          symbol: 'BTCUSDT',
          side: 'Long' as const,
          entry_price: 95000,
          exit_price: 94990,
          qty: 0.01,
          leverage: 5,
          pnl_usdt: -0.001,
          pnl_pct: -0.2,
          fee_usdt: 0.02,
          close_reason: '止损',
          opened_at_ms: 1796420000000,
          closed_at_ms: 1796425000000,
        },
      ],
    };
    const strategyState = {
      ...baseState,
      portfolio: {
        ...baseState.portfolio,
        closed_trades: [
          {
            id: 'cl-edge-1',
            symbol: 'ETHUSDT',
            side: 'Short' as const,
            entry_price: 3500,
            exit_price: 3507,
            qty: 0.01,
            leverage: 5,
            pnl_usdt: -0.001,
            pnl_pct: -0.2,
            fee_usdt: 0.01,
            close_reason: '止损',
            opened_at_ms: 1796420000000,
            closed_at_ms: 1796425000000,
          },
        ],
      },
    };
    const strategyBridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(strategyState),
      getSecretStatus: vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus()),
    };

    const { container: stratContainer } = render(
      <AutoStrategyView
        bridge={strategyBridge}
        initialCache={{
          state: strategyState,
          secretStatus: null,
          reports: [reportWithEdgeValues],
          selectedReportPreset: 'TrendBreakout',
          btSymbol: 'BTCUSDT',
          btInterval: '1h',
        }}
      />,
    );

    expect(stratContainer.textContent).not.toContain('--%');
    expect(stratContainer.textContent).not.toContain('+0.00U (-0.2%)');
    const polyline = stratContainer.querySelector('svg[viewBox="0 0 320 84"] polyline');
    expect(polyline?.getAttribute('stroke')).toBe('var(--color-SecondaryText)');
    const tradeCells = screen.getAllByText(/0\.00U \(-0\.2%\)/);
    expect(tradeCells.length).toBeGreaterThanOrEqual(2);
    for (const el of tradeCells) {
      expect((el as HTMLElement).style.color).toBe('var(--color-Sell)');
    }

    const memeState: MemeRadarDashboardState = {
      config: {
        auto_scan_enabled: false,
        auto_paper_snipe: false,
        chain: 'Solana',
        initial_capital_usdt: 500,
        budget_per_snipe_usdt: 50,
        min_liquidity_usd: 15000,
        min_fdv_usd: 30000,
        max_fdv_usd: 15000000,
        min_score: 65,
        double_take_half: true,
        stop_loss_pct: 35,
        max_open_dogs: 3,
      },
      candidates: [
        {
          chain: 'solana',
          token_address: 'So11111111111111111111111111111111111111112',
          pair_address: 'Pair1',
          symbol: 'MICRODOG',
          name: 'Micro Dog',
          dex_url: 'https://dexscreener.com/solana/pair1',
          price_usd: 0.0001001,
          liquidity_usd: 50000,
          fdv_usd: 200000,
          vol_h1_usd: 30000,
          vol_h24_usd: 120000,
          price_change_m5_pct: Number.NaN,
          price_change_h1_pct: -0.02,
          buys_m5: 10,
          sells_m5: 5,
          buys_h1: 50,
          sells_h1: 20,
          pair_age_hours: 2.5,
          score: 80,
          grade: 'A',
          reasons: ['量价健康'],
          audit: {
            provider: 'RugCheck',
            is_honeypot: false,
            mintable: false,
            freezable: false,
            buy_tax_pct: Number.NaN,
            sell_tax_pct: 0,
            risk_flags: [],
            passed: true,
          },
          scanned_at_ms: 1796427200000,
        },
        {
          chain: 'solana',
          token_address: 'ZeroPriceAddr1111111111111111111111111111111',
          pair_address: 'Pair2',
          symbol: 'ZEROCOIN',
          name: 'Zero Coin',
          dex_url: 'https://dexscreener.com/solana/pair2',
          price_usd: 0,
          liquidity_usd: 20000,
          fdv_usd: 50000,
          vol_h1_usd: 1000,
          vol_h24_usd: 5000,
          price_change_m5_pct: 0,
          price_change_h1_pct: 0,
          buys_m5: 1,
          sells_m5: 1,
          buys_h1: 1,
          sells_h1: 1,
          pair_age_hours: 1.0,
          score: 65,
          grade: 'B',
          reasons: [],
          audit: {
            provider: 'RugCheck',
            is_honeypot: false,
            mintable: false,
            freezable: false,
            buy_tax_pct: 0,
            sell_tax_pct: 0,
            risk_flags: [],
            passed: true,
          },
          scanned_at_ms: 1796427200000,
        },
      ],
      portfolio: {
        initial_capital_usdt: 500,
        cash_usdt: 400,
        equity_usdt: 450,
        realized_pnl_usdt: -0.001,
        open_positions: [
          {
            id: 'pos-1',
            chain: 'solana',
            token_address: 'So11111111111111111111111111111111111111112',
            symbol: 'MICRODOG',
            name: 'Micro Dog',
            entry_price_usd: 0.0001001,
            current_price_usd: 0.0001000,
            qty: 500000,
            cost_usdt: 50,
            realized_usdt: 0,
            unrealized_pnl_usdt: -0.001,
            unrealized_pnl_pct: -0.2,
            stop_loss_price_usd: 0.000065,
            buy_tax_pct: 0,
            sell_tax_pct: 0,
            doubled_principal_out: false,
      quad_take_profit_done: false,
      peak_price_usd: 0,
            dex_url: 'https://dexscreener.com/solana/pair1',
            opened_at_ms: 1796427000000,
          },
        ],
        closed_trades: [
          {
            id: 'tr-1',
            chain: 'solana',
            symbol: 'MICRODOG',
            entry_price_usd: 0.0001001,
            exit_price_usd: 0.0000999,
            cost_usdt: 50,
            pnl_usdt: -0.001,
            pnl_pct: -0.2,
            close_reason: '止损',
            opened_at_ms: 1796426000000,
            closed_at_ms: 1796427100000,
          },
        ],
      },
      last_scan_ms: 1796427200000,
      last_error: null,
    };
    const memeBridge: BcmBridge = {
      ...defaultBridge,
      getMemeRadarState: vi.fn().mockResolvedValue(memeState),
      onMemeRadarUpdated: vi.fn().mockResolvedValue(() => {}),
    };

    const { container: memeContainer } = render(<MemeRadarTab bridge={memeBridge} />);
    await screen.findByText('ZEROCOIN');

    expect(memeContainer.textContent).toContain('现价 $0.0001001');
    expect(memeContainer.textContent).toContain('现价 --');
    expect(memeContainer.textContent).not.toMatch(/现价 \$0(?!\.)/);
    expect(memeContainer.textContent).not.toContain('--%');
    expect(memeContainer.textContent).not.toContain('+0.00U (-0.2%)');

    const memeLossEls = screen.getAllByText(/0\.00U \(-0\.2%\)/);
    expect(memeLossEls.length).toBeGreaterThanOrEqual(2);
    for (const el of memeLossEls) {
      expect((el as HTMLElement).style.color).toBe('var(--color-Sell)');
    }
  });
});
