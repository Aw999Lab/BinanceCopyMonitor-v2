import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../bridge/client';
import type {
  BcmBridge,
  DerivativesOverview,
  FuturesMarketSnapshot,
  LobbyPage,
  LobbyTraderCard,
  TraderFullSnapshot,
} from '../bridge/types';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSnapshot(symbol: string, basePrice: number, precision: number): FuturesMarketSnapshot {
  const isBtc = symbol === 'BTCUSDT';
  return {
    symbol,
    interval: '15m',
    spec: {
      symbol,
      base_asset: symbol.replace(/USDT$/, ''),
      quote_asset: 'USDT',
      tick_size: isBtc ? 0.1 : 0.0001,
      step_size: isBtc ? 0.001 : 1,
      min_qty: isBtc ? 0.001 : 1,
      min_notional: isBtc ? 100 : 5,
      price_precision: precision,
      quantity_precision: isBtc ? 3 : 0,
    },
    klines: [
      {
        open_time_ms: 1796450000000,
        open: basePrice * 0.99,
        high: basePrice * 1.01,
        low: basePrice * 0.98,
        close: basePrice,
        volume: 1000,
        close_time_ms: 1796450899999,
        quote_volume: 1000 * basePrice,
        is_closed: true,
      },
    ],
    depth: {
      symbol,
      asks: [{ price: basePrice + (isBtc ? 10 : 0.001), qty: 5, total: 5 }],
      bids: [{ price: basePrice - (isBtc ? 10 : 0.001), qty: 6, total: 6 }],
      updated_at_ms: 1796450900000,
    },
    recent_trades: [
      {
        id: isBtc ? 101 : 202,
        symbol,
        price: basePrice + (isBtc ? 5 : 0.0005),
        qty: isBtc ? 1.25 : 500,
        is_buyer_maker: false,
        timestamp_ms: 1796450900000,
      },
    ],
    fetched_at_ms: 1796450900000,
  };
}

function makeDerivatives(
  symbol: string,
  markPrice: number,
  oiUsdt: number,
  bandPrice: number,
): DerivativesOverview {
  return {
    symbol,
    period: '5m',
    mark_price: markPrice,
    index_price: markPrice,
    funding_rate_pct: 0.01,
    funding_interval_hours: 8,
    annualized_pct: 10.95,
    next_funding_time_ms: 1796457600000,
    current_oi_usdt: oiUsdt,
    oi_change_5m_pct: 1.5,
    oi_change_1h_pct: 2.5,
    top_trader_long_pct: 60,
    top_trader_short_pct: 40,
    top_trader_ls_ratio: 1.5,
    taker_buy_pct: 55,
    taker_sell_pct: 45,
    taker_bs_ratio: 1.22,
    liq_long_1h_usdt: 100_000,
    liq_short_1h_usdt: 200_000,
    oi_series: [],
    top_ls_series: [],
    taker_vol_series: [],
    liquidation_bands: [
      {
        leverage_tier: 50,
        is_short_liquidation: true,
        band_low: bandPrice * 0.999,
        band_high: bandPrice * 1.001,
        center_price: bandPrice,
        intensity_usdt: 50_000_000,
        intensity_pct: 100,
        label: '50x 空单强平磁吸带',
      },
    ],
    funding_top_positive: [],
    funding_top_negative: [],
    recent_liquidations: [],
    coinglass_api_enhanced: false,
    fetched_at_ms: 1796450900000,
  };
}

function makeLobbyCard(portfolioId: string, nickname: string, roi: number): LobbyTraderCard {
  return {
    portfolio_id: portfolioId,
    nickname,
    avatar_url: null,
    current_copy_count: 10,
    max_copy_count: 200,
    roi,
    pnl: 50_000,
    aum: 200_000,
    mdd: 4.5,
    win_rate: 65,
    sharp_ratio: 2.1,
    tags: [],
    sparkline: [],
  };
}

function makeTraderSnapshot(
  portfolioId: string,
  nickname: string,
  timeRange: string,
  roi: number,
): TraderFullSnapshot {
  return {
    portfolio_id: portfolioId,
    nickname,
    avatar_url: null,
    status: 'Active',
    position_show: true,
    time_range: timeRange,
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
    roi_30d: roi,
    pnl_30d: 12_000,
    mdd_30d: 5.5,
    win_rate_30d: 66.0,
    sharp_ratio: 2.1,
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
      effective_leverage: 2.5,
    },
    positions: [],
    timeline: [],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: 1796450900000,
  };
}

describe('Issue #89 in-flight race & cross-symbol state isolation', () => {
  it('clears stale BTC derivatives, orderbook, trades, and liq bands immediately when switching to DOGEUSDT while DOGE derivatives is pending', async () => {
    const btcSnap = makeSnapshot('BTCUSDT', 95000, 1);
    const dogeSnap = makeSnapshot('DOGEUSDT', 0.35, 4);
    const btcDeriv = makeDerivatives('BTCUSDT', 95000, 5_120_000_000, 97960);
    const dogeDerivDeferred = createDeferred<DerivativesOverview>();

    const settings = await defaultBridge.getSettings();
    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockImplementation(async (sym: string) => {
        return sym === 'DOGEUSDT' ? dogeSnap : btcSnap;
      }),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockImplementation((sym: string) => {
        if (sym === 'BTCUSDT') return Promise.resolve(btcDeriv);
        return dogeDerivDeferred.promise;
      }),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    const { rerender } = render(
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
        btcDerivatives={btcDeriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateData={vi.fn()}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    expect(await screen.findByText(/97,960\.0/)).toBeInTheDocument();
    expect(screen.getByText(/\$5\.12B/)).toBeInTheDocument();

    // Switch to DOGEUSDT while DOGE derivatives is still pending
    rerender(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="DOGEUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={btcDeriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateData={vi.fn()}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('0.3510')).toBeInTheDocument();
    });

    // Old BTC derivatives / liquidation bands / OI MUST NOT leak into DOGEUSDT view!
    expect(screen.queryByText(/97,960/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\$5\.12B/)).not.toBeInTheDocument();
    expect(screen.queryByText(/95,010/)).not.toBeInTheDocument();

    // Resolve DOGE derivatives
    await act(async () => {
      dogeDerivDeferred.resolve(makeDerivatives('DOGEUSDT', 0.35, 120_000_000, 0.365));
    });
    expect(await screen.findByText(/0\.3650/)).toBeInTheDocument();
    expect(screen.getByText(/\$120\.00M/)).toBeInTheDocument();
  });

  it('clears previous symbol orderbook, klines, and derivatives if switching to an invalid/failing symbol, and rejects malformed custom symbol input', async () => {
    const user = userEvent.setup();
    const btcSnap = makeSnapshot('BTCUSDT', 95000, 1);
    const btcDeriv = makeDerivatives('BTCUSDT', 95000, 5_120_000_000, 97960);
    const onChangeSymbol = vi.fn();

    const settings = await defaultBridge.getSettings();
    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockImplementation(async (sym: string) => {
        if (sym === 'BTCUSDT') return btcSnap;
        throw new Error('Invalid symbol');
      }),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockImplementation(async (sym: string) => {
        if (sym === 'BTCUSDT') return btcDeriv;
        throw new Error('Invalid symbol');
      }),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    const { rerender } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={onChangeSymbol}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={btcDeriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateData={vi.fn()}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    expect(await screen.findByText('95,010.0')).toBeInTheDocument();

    // Malformed custom symbol input must be rejected with hint without calling onChangeSymbol
    const symInput = screen.getByLabelText('输入合约代码');
    await user.type(symInput, '中文非法{enter}');
    expect(onChangeSymbol).not.toHaveBeenCalled();
    expect(screen.getByText(/合约代码格式无效/)).toBeInTheDocument();

    // Switching to failing symbol must clear BTC orderbook and derivatives
    rerender(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BADCOIN"
        onChangeSymbol={onChangeSymbol}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={btcDeriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="alerts"
        onChangeBottomTab={vi.fn()}
        onNavigateData={vi.fn()}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/K 线与盘口拉取失败/)).toBeInTheDocument();
    });
    expect(screen.queryByText('95,010.0')).not.toBeInTheDocument();
    expect(screen.queryByText(/97,960/)).not.toBeInTheDocument();
    expect(screen.getByText(/等待 BADCOIN 实时盘口深度/)).toBeInTheDocument();
  });

  it('prevents CopyTradingView flash-back to lobby and error bleed on rapid A -> Back -> uncached B', async () => {
    const user = userEvent.setup();
    const deferredA = createDeferred<TraderFullSnapshot>();
    const deferredB = createDeferred<TraderFullSnapshot>();

    const lobbyPage: LobbyPage = {
      items: [
        makeLobbyCard('trader-a', '带单员A', 120.5),
        makeLobbyCard('trader-b', '带单员B', 88.2),
      ],
      total: 2,
    };

    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue(lobbyPage),
      getTraderSnapshot: vi.fn().mockImplementation((pid: string) => {
        if (pid === 'trader-a') return deferredA.promise;
        return deferredB.promise;
      }),
    };

    function Harness() {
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

    render(<Harness />);

    // Click A -> Back -> Click B
    await user.click(await screen.findByText('带单员A'));
    expect(screen.getByText(/正在穿透回放近 60 天成交与历史仓位记录/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /返回大厅/ }));
    await user.click(await screen.findByText('带单员B'));
    expect(screen.getByText(/正在穿透回放近 60 天成交与历史仓位记录/)).toBeInTheDocument();

    // Stale A rejects while B is still loading -> MUST NOT clear loadingDetail or leak A's error onto B!
    await act(async () => {
      deferredA.reject(new Error('Trader A network timeout'));
    });

    expect(screen.getByText(/正在穿透回放近 60 天成交与历史仓位记录/)).toBeInTheDocument();
    expect(screen.queryByText('合约跟单交易')).not.toBeInTheDocument();
    expect(screen.queryByText(/Trader A network timeout/)).not.toBeInTheDocument();

    // Resolve B -> B detail renders cleanly
    await act(async () => {
      deferredB.resolve(makeTraderSnapshot('trader-b', '带单员B', '30D', 88.2));
    });
    expect(await screen.findByText('带单员B')).toBeInTheDocument();
  });

  it('prevents flash-back to lobby when stale A resolves while uncached B is still loading', async () => {
    const user = userEvent.setup();
    const deferredA = createDeferred<TraderFullSnapshot>();
    const deferredB = createDeferred<TraderFullSnapshot>();

    const lobbyPage: LobbyPage = {
      items: [
        makeLobbyCard('trader-a', '带单员A', 120.5),
        makeLobbyCard('trader-b', '带单员B', 88.2),
      ],
      total: 2,
    };

    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue(lobbyPage),
      getTraderSnapshot: vi.fn().mockImplementation((pid: string) => {
        if (pid === 'trader-a') return deferredA.promise;
        return deferredB.promise;
      }),
    };

    function Harness() {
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

    render(<Harness />);
    await user.click(await screen.findByText('带单员A'));
    await user.click(screen.getByRole('button', { name: /返回大厅/ }));
    await user.click(await screen.findByText('带单员B'));
    expect(screen.getByText(/正在穿透回放近 60 天成交与历史仓位记录/)).toBeInTheDocument();

    // Stale A resolves first -> must NOT set loadingDetail=false and flash back to lobby, nor cache A over B!
    await act(async () => {
      deferredA.resolve(makeTraderSnapshot('trader-a', '带单员A', '30D', 120.5));
    });
    expect(screen.getByText(/正在穿透回放近 60 天成交与历史仓位记录/)).toBeInTheDocument();
    expect(screen.queryByText('合约跟单交易')).not.toBeInTheDocument();

    await act(async () => {
      deferredB.resolve(makeTraderSnapshot('trader-b', '带单员B', '30D', 88.2));
    });
    expect(await screen.findByText('带单员B')).toBeInTheDocument();
  });

  it('prevents stale 7D response from overwriting 90D detail metrics on rapid range switch and debounces lobby search', async () => {
    const user = userEvent.setup();
    const deferred7d = createDeferred<TraderFullSnapshot>();
    const deferred90d = createDeferred<TraderFullSnapshot>();
    const baseSnap = makeTraderSnapshot('5108371059752839168', '鎏渊', '30D', 33.33);

    const lobbySpy = vi.fn().mockResolvedValue({ items: [], total: 0 });
    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: lobbySpy,
      getTraderSnapshot: vi.fn().mockImplementation((_pid: string, range?: string) => {
        if (range === '7D') return deferred7d.promise;
        if (range === '90D') return deferred90d.promise;
        return Promise.resolve(baseSnap);
      }),
    };

    function Harness() {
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

    render(<Harness />);
    await waitFor(() => expect(lobbySpy).toHaveBeenCalledTimes(1));

    // Rapid typing in lobby search must debounce instead of firing per character
    const searchBox = screen.getByPlaceholderText(/搜索交易员昵称或粘贴 Portfolio ID/);
    fireEvent.change(searchBox, { target: { value: '熬' } });
    fireEvent.change(searchBox, { target: { value: '熬鹰' } });
    fireEvent.change(searchBox, { target: { value: '熬鹰资' } });
    fireEvent.change(searchBox, { target: { value: '熬鹰资本' } });
    expect(lobbySpy).toHaveBeenCalledTimes(1);

    await waitFor(
      () => {
        expect(lobbySpy).toHaveBeenCalledTimes(2);
      },
      { timeout: 1000 },
    );
    expect(lobbySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ nickname: '熬鹰资本' }),
    );

    // Enter trader detail and rapidly switch 7D -> 90D
    await user.click(screen.getByRole('button', { name: '直达: 鎏渊' }));
    expect(await screen.findByText(/\+33\.33%/)).toBeInTheDocument();

    const rangeSelect = screen.getByDisplayValue('30 天');
    await user.selectOptions(rangeSelect, '7D');
    await user.selectOptions(screen.getByDisplayValue('7 天'), '90D');

    // 90D resolves first, then stale 7D resolves later
    await act(async () => {
      deferred90d.resolve(makeTraderSnapshot('5108371059752839168', '鎏渊', '90D', 99.99));
    });
    expect(await screen.findByText(/\+99\.99%/)).toBeInTheDocument();

    await act(async () => {
      deferred7d.resolve(makeTraderSnapshot('5108371059752839168', '鎏渊', '7D', 11.11));
    });

    // Must still show 90D (+99.99%), NOT overwritten by +11.11%
    expect(screen.getByText(/\+99\.99%/)).toBeInTheDocument();
    expect(screen.queryByText(/\+11\.11%/)).not.toBeInTheDocument();
  });

  it('rejects invalid customSymbol and clears stale overview on symbol switch or failure in AnomalyRadarView', async () => {
    const user = userEvent.setup();
    const btcDeriv = makeDerivatives('BTCUSDT', 95000, 5_120_000_000, 97960);
    const getOverviewSpy = vi.fn().mockImplementation(async (sym: string) => {
      if (sym === 'BTCUSDT') return btcDeriv;
      throw new Error('Unknown symbol');
    });

    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview: getOverviewSpy,
      onDerivativesOverviewUpdated: vi.fn().mockResolvedValue(() => {}),
    };

    const ruleConfig = await defaultBridge.getAnomalyRuleConfig();

    render(
      <AnomalyRadarView
        bridge={bridge}
        elfItems={[]}
        liveLiqs={[]}
        rules={[]}
        ruleConfig={ruleConfig}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
        initialBtcOverview={btcDeriv}
      />,
    );

    expect((await screen.findAllByText('$5.12B')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/50x 空单强平磁吸带/)).toBeInTheDocument();

    // Invalid symbol (non-ASCII / too short / >20 chars) must NOT trigger request
    const customInput = screen.getByPlaceholderText('合约如 XRPUSDT');
    await user.type(customInput, '中文!@#{enter}');
    expect(getOverviewSpy).not.toHaveBeenCalledWith('中文!@#', expect.anything());
    expect(screen.getByText(/合约代码格式无效/)).toBeInTheDocument();

    // Switch to DOGEUSDT which fails -> stale BTC $5.12B & liquidation bands must be cleared
    await user.click(screen.getByRole('button', { name: 'DOGEUSDT' }));
    await waitFor(() => {
      expect(screen.getByText(/拉取 DOGEUSDT 衍生品指标失败/)).toBeInTheDocument();
    });
    expect(screen.queryByText('$5.12B')).not.toBeInTheDocument();
    expect(screen.queryByText(/50x 空单强平磁吸带/)).not.toBeInTheDocument();
  });
});
