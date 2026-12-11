import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../bridge/client';
import {
  AlertEvent,
  BacktestReport,
  BcmBridge,
  DerivativesOverview,
  ElfAnomalyItem,
  FuturesMarketSnapshot,
  LobbyPage,
  LobbyTraderCard,
  PositionComparisonReport,
  PriceAlertRule,
  SquareCommentsPage,
  SquarePost,
  StoredAlertRecord,
  StrategyDashboardState,
  TestChannelResult,
  TraderFullSnapshot,
} from '../bridge/types';
import { App } from '../App';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { NotificationAndNetDrawer } from './settings/NotificationAndNetDrawer';
import { SquareView, type SquareViewContext } from './square/SquareView';
import { AutoStrategyView } from './strategy/AutoStrategyView';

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

    const liqCb = screen.getByLabelText('8档清算磁吸带 (本地估算)') as HTMLInputElement;
    if (!liqCb.checked) fireEvent.click(liqCb);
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
    expect(screen.queryByText(/等待 BADCOIN 实时盘口深度/)).not.toBeInTheDocument();
    expect(screen.getByText(/BADCOIN 盘口深度加载失败/)).toBeInTheDocument();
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

    await user.click(screen.getByRole('button', { name: '← 返回带单列表' }));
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
    await user.click(screen.getByRole('button', { name: '← 返回带单列表' }));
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
    const searchBox = screen.getByPlaceholderText(/搜索交易员昵称或粘贴带单主页链接或 ID/);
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

describe('Issue #267 async lifecycle, seq cleanup, cache persistence & re-entrancy locks', () => {
  it('persists live WS-updated klines to cache when switching Futures symbol or timeframe', async () => {
    const btcSnap = makeSnapshot('BTCUSDT', 95000, 1);
    const ethSnap = makeSnapshot('ETHUSDT', 3200, 2);
    let onKlineCb: ((u: { symbol: string; interval: string; bar: FuturesMarketSnapshot['klines'][0] }) => void) | undefined;
    const onCacheMarket = vi.fn();
    const settings = await defaultBridge.getSettings();

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockImplementation(async (sym: string, tf: string) => {
        const base = sym === 'ETHUSDT' ? ethSnap : btcSnap;
        return { ...base, interval: tf as FuturesMarketSnapshot['interval'] };
      }),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockImplementation(async (sym: string) =>
        makeDerivatives(sym, sym === 'ETHUSDT' ? 3200 : 95000, 1_000_000_000, sym === 'ETHUSDT' ? 3300 : 97000),
      ),
      onFuturesKlineUpdate: vi.fn().mockImplementation(async (cb) => {
        onKlineCb = cb;
        return () => {};
      }),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    const { rerender } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        interval="15m"
        onChangeInterval={vi.fn()}
        onCacheMarket={onCacheMarket}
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
        onNavigateData={vi.fn()}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    expect(await screen.findByText(/95,010\.0/)).toBeInTheDocument();

    // Push a live WS bar update on BTCUSDT:15m after snapshot fetch
    const liveBar = {
      ...btcSnap.klines[0],
      close: 95888.8,
      high: 96000,
    };
    await act(async () => {
      onKlineCb?.({ symbol: 'BTCUSDT', interval: '15m', bar: liveBar });
    });

    onCacheMarket.mockClear();

    // Switch symbol to ETHUSDT: cleanup must persist the WS-updated BTCUSDT:15m bar!
    rerender(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="ETHUSDT"
        onChangeSymbol={vi.fn()}
        interval="15m"
        onChangeInterval={vi.fn()}
        onCacheMarket={onCacheMarket}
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
        onNavigateData={vi.fn()}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(onCacheMarket).toHaveBeenCalledWith(
        'BTCUSDT:15m',
        expect.objectContaining({
          snap: expect.objectContaining({
            symbol: 'BTCUSDT',
            interval: '15m',
            klines: [expect.objectContaining({ close: 95888.8 })],
          }),
        }),
      );
    });
  });

  it('debounces rapid copyRatio clicks for personal comparison and ignores stale responses after unmount', async () => {
    const baseSettings = await defaultBridge.getSettings();
    const settings = { ...baseSettings, personal_readonly_api_enabled: true };
    const traderSnap = makeTraderSnapshot('p1', '领航员', '30D', 42.5);
    const deferredCompare = createDeferred<Awaited<ReturnType<BcmBridge['comparePersonalWithTrader']>>>();
    const compareSpy = vi.fn().mockImplementation(() => deferredCompare.promise);

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(makeSnapshot('BTCUSDT', 95000, 1)),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockResolvedValue(makeDerivatives('BTCUSDT', 95000, 5e9, 97000)),
      comparePersonalWithTrader: compareSpy,
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    const { unmount } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[
          {
            portfolio_id: 'p1',
            nickname: '领航员',
            avatar_url: null,
            tier: 'VipSubSecond',
            alerts_enabled: true,
            phone_call_enabled: false,
            added_at_ms: 1,
          },
        ]}
        traderSnapshots={{ p1: traderSnap }}
        benchmarkTraderId="p1"
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={null}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="personal_compare"
        onChangeBottomTab={vi.fn()}
        onNavigateData={vi.fn()}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    // Rapidly click copyRatio stops 25% -> 75% -> 100% -> 125% within debounce window
    fireEvent.click(screen.getByRole('button', { name: '跟单比例 25%' }));
    fireEvent.click(screen.getByRole('button', { name: '跟单比例 75%' }));
    fireEvent.click(screen.getByRole('button', { name: '跟单比例 100%' }));
    fireEvent.click(screen.getByRole('button', { name: '跟单比例 125%' }));

    await waitFor(
      () => {
        expect(compareSpy).toHaveBeenCalledTimes(1);
      },
      { timeout: 1000 },
    );
    expect(compareSpy).toHaveBeenCalledWith('p1', 1.25, '30D');

    // Unmount while compare request is still in flight; resolving later must not throw or leak state
    unmount();
    await act(async () => {
      deferredCompare.resolve({
        trader_portfolio_id: 'p1',
        trader_nickname: '领航员',
        copy_ratio: 1.25,
        personal_margin_balance_usdt: 1000,
        trader_margin_balance_usdt: 50000,
        personal_effective_leverage: 2,
        trader_effective_leverage: 2.5,
        matched_count: 1,
        warning_count: 0,
        rows: [],
        computed_at_ms: Date.now(),
      });
    });
  }, 15000);

  it('cancels in-flight Square comments on closePostDetail & unmount and enforces re-entrancy locks with error handling', async () => {
    const user = userEvent.setup();
    const post: SquarePost = {
      id: 'post-1',
      card_type: 'NORMAL',
      author_id: 'author-1',
      username: 'alpha_trader',
      author_name: 'Alpha博主',
      author_avatar: null,
      author_verified: true,
      author_verification_type: 1,
      title: '测试长文标题',
      body: '测试正文内容',
      images: [],
      coin_tags: [
        {
          code: 'BTC',
          futures_symbol: 'BTCUSDT',
          price: null,
          price_change_pct: null,
          logo_url: null,
        },
      ],
      hashtags: [],
      futures_share: null,
      quote_post: null,
      like_count: 10,
      comment_count: 3,
      quote_count: 1,
      share_count: 0,
      view_count: 100,
      published_at_sec: 1796450000,
      is_long_article: false,
      web_link: 'https://www.binance.com/zh-CN/square/post/post-1',
    };
    const deferredComments = createDeferred<SquareCommentsPage>();
    const deferredWatch = createDeferred<never[]>();
    const toggleBookmarkSpy = vi.fn().mockRejectedValue(new Error('sqlite write busy'));
    const upsertCreatorSpy = vi.fn().mockImplementation(() => deferredWatch.promise);
    const contextSpy = vi.fn();

    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed: vi.fn().mockResolvedValue({
        tab: 'Discover',
        page_index: 1,
        has_more: false,
        posts: [post],
      }),
      getSquareComments: vi.fn().mockImplementation(() => deferredComments.promise),
      toggleSquareBookmark: toggleBookmarkSpy,
      upsertWatchedSquareCreator: upsertCreatorSpy,
    };

    const { unmount } = render(
      <SquareView
        bridge={bridge}
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[]}
        liveNewPosts={[]}
        onContextChange={contextSpy}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    expect(await screen.findByText('测试长文标题')).toBeInTheDocument();

    // Double-click '+ 监控博主' rapidly -> only 1 IPC call while in flight
    const watchBtn = screen.getByRole('button', { name: /\+ 监控博主/ });
    await user.click(watchBtn);
    expect(watchBtn).toBeDisabled();
    await user.click(watchBtn);
    expect(upsertCreatorSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      deferredWatch.resolve([]);
    });

    // Bookmark failure is caught cleanly and shows Chinese error banner (no unhandled rejection)
    await user.click(screen.getByRole('button', { name: '加入书签收藏' }));
    expect(await screen.findByText(/sqlite write busy|操作失败/)).toBeInTheDocument();

    // Open post detail, then immediately click '← 返回广场' before comments resolve
    await user.click(screen.getByText('测试长文标题'));
    expect(await screen.findByRole('button', { name: /返回广场/ })).toBeInTheDocument();
    contextSpy.mockClear();
    await user.click(screen.getByRole('button', { name: /返回广场/ }));

    // Resolve stale comments AFTER closing detail -> must NOT pollute squareContextRef with stale comments
    await act(async () => {
      deferredComments.resolve({
        post_id: 'post-1',
        page_index: 1,
        has_more: false,
        comments: [
          {
            comment_id: 'c1',
            post_id: 'post-1',
            square_uid: 'u-c1',
            nickname: '路人甲',
            username: 'passerby',
            avatar_url: null,
            verified_type: 0,
            comment: '迟到的脏评论',
            like_count: 0,
            reply_count: 0,
            is_author: false,
            is_pinned: false,
            is_ai_reply: false,
            comment_time_label: '刚刚',
            comment_timestamp_ms: 1796450100000,
            parent_comment_id: null,
            parent_display_name: null,
          },
        ],
      });
    });

    const lastCtx = contextSpy.mock.calls.at(-1)?.[0] as SquareViewContext | undefined;
    expect(lastCtx?.detailPost).toBeNull();
    expect(lastCtx?.comments).toEqual([]);
    unmount();
  }, 15000);

  it('ignores in-flight AnomalyRadarView overview callback after unmount', async () => {
    const deferredOverview = createDeferred<DerivativesOverview>();
    const onOverviewLoaded = vi.fn();
    const ruleConfig = await defaultBridge.getAnomalyRuleConfig();

    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview: vi.fn().mockImplementation(() => deferredOverview.promise),
      onDerivativesOverviewUpdated: vi.fn().mockResolvedValue(() => {}),
    };

    const { unmount } = render(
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
        onOverviewLoaded={onOverviewLoaded}
      />,
    );

    unmount();
    await act(async () => {
      deferredOverview.resolve(makeDerivatives('BTCUSDT', 95000, 5e9, 97000));
    });
    expect(onOverviewLoaded).not.toHaveBeenCalled();
  });

  it('guards NotificationAndNetDrawer before settings hydrate, resets feedback on reopen, rolls back failed multi-save, and guards event alert/rule refreshes', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();

    // 1) App + Drawer guard: opening drawer while getSettings() is pending disables toggles so disk settings are never overwritten
    const deferredSettings = createDeferred<typeof baseSettings>();
    const earlyBridge: BcmBridge = {
      ...defaultBridge,
      getSettings: vi.fn().mockImplementation(() => deferredSettings.promise),
      saveSettings: vi.fn().mockResolvedValue(undefined),
    };
    const earlyApp = render(<App bridge={earlyBridge} />);
    await user.click(await screen.findByRole('button', { name: '系统设置（通知、网络代理、只读 API 与版本更新）' }));
    const earlyTtsCheckbox = await screen.findByLabelText('声音与语音播报');
    expect(earlyTtsCheckbox).toBeDisabled();
    expect(earlyBridge.saveSettings).not.toHaveBeenCalled();
    await act(async () => {
      deferredSettings.resolve(baseSettings);
    });
    await waitFor(() => {
      expect(earlyTtsCheckbox).not.toBeDisabled();
    });
    earlyApp.unmount();

    // 2) NotificationAndNetDrawer unit checks: feedback reset on reopen, rollback to confirmed on double failure & out-of-order settle, and disabled API clear before ready
    const preReadyDrawer = render(
      <NotificationAndNetDrawer
        open={true}
        initialTab="api"
        onClose={vi.fn()}
        settings={baseSettings}
        settingsReady={false}
        onSaveSettings={vi.fn()}
        bridge={defaultBridge}
      />,
    );
    expect(screen.getByRole('button', { name: '清除个人 API 密钥' })).toBeDisabled();
    preReadyDrawer.unmount();

    const deferredFail1 = createDeferred<void>();
    const deferredFail2 = createDeferred<void>();
    const deferredResolveFirst = createDeferred<void>();
    const deferredRejectSecond = createDeferred<void>();
    const saveMock = vi
      .fn()
      .mockImplementationOnce(() => deferredFail1.promise)
      .mockImplementationOnce(() => deferredFail2.promise)
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => deferredResolveFirst.promise)
      .mockImplementationOnce(() => deferredRejectSecond.promise)
      .mockResolvedValue(undefined);

    const drawerView = render(
      <NotificationAndNetDrawer
        open={true}
        onClose={vi.fn()}
        settings={baseSettings}
        onSaveSettings={saveMock}
        bridge={defaultBridge}
      />,
    );

    const ttsCheckbox = screen.getByLabelText('声音与语音播报');
    // Trigger two concurrent saves that both fail (tts_enabled=false, popup_enabled=true)
    await user.click(ttsCheckbox);
    await user.click(screen.getByLabelText('开启桌面信号弹窗（默认关闭，仅右下角单处弹出）'));
    await act(async () => {
      deferredFail1.reject(new Error('fail 1'));
      deferredFail2.reject(new Error('fail 2'));
    });
    expect(await screen.findByText(/保存配置失败/)).toBeInTheDocument();

    // Next save (feishu_enabled=true) must use confirmed settings (tts_enabled=true, popup_enabled=false), NOT polluted by failed first toggle!
    await user.click(screen.getByLabelText(/飞书机器人富文本卡片/));
    expect(saveMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tts_enabled: true,
        popup_enabled: false,
        feishu_enabled: true,
      }),
    );

    // Out-of-order settle: Save A (wechat_pushplus_enabled=true) & Save B (voice_phone_enabled=true), Save B rejects FIRST then Save A resolves SECOND -> must settle to Save A's confirmed state!
    await user.click(screen.getByLabelText('个人微信推送 (PushPlus)'));
    await user.click(screen.getByLabelText('启用紧急语音电话呼叫'));
    await act(async () => {
      deferredRejectSecond.reject(new Error('save B failed'));
    });
    await act(async () => {
      deferredResolveFirst.resolve(undefined);
    });
    await user.click(screen.getByLabelText('声音与语音播报'));
    expect(saveMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        wechat_pushplus_enabled: true,
        voice_phone_enabled: false,
        tts_enabled: false,
      }),
    );

    // Closing and reopening clears stale feedbackMsg
    drawerView.rerender(
      <NotificationAndNetDrawer
        open={false}
        onClose={vi.fn()}
        settings={baseSettings}
        onSaveSettings={saveMock}
        bridge={defaultBridge}
      />,
    );
    drawerView.rerender(
      <NotificationAndNetDrawer
        open={true}
        onClose={vi.fn()}
        settings={baseSettings}
        onSaveSettings={saveMock}
        bridge={defaultBridge}
      />,
    );
    expect(screen.queryByText(/保存配置失败/)).not.toBeInTheDocument();
    drawerView.unmount();

    // 3) App event-driven listAlerts & listPriceAlertRules seq guards
    const alerts1 = createDeferred<StoredAlertRecord[]>();
    const alerts2 = createDeferred<StoredAlertRecord[]>();
    const rules1 = createDeferred<PriceAlertRule[]>();
    const rules2 = createDeferred<PriceAlertRule[]>();
    let alertCb: ((ev: AlertEvent) => void) | undefined;
    let elfCb: ((ev: ElfAnomalyItem) => void) | undefined;
    let alertCalls = 0;
    let ruleCalls = 0;

    const appBridge: BcmBridge = {
      ...defaultBridge,
      getSettings: vi.fn().mockResolvedValue(baseSettings),
      listAlerts: vi.fn().mockImplementation(() => {
        alertCalls += 1;
        if (alertCalls === 1) return Promise.resolve([]);
        if (alertCalls === 2) return alerts1.promise;
        return alerts2.promise;
      }),
      listPriceAlertRules: vi.fn().mockImplementation(() => {
        ruleCalls += 1;
        if (ruleCalls === 1) return Promise.resolve([]);
        if (ruleCalls === 2) return rules1.promise;
        return rules2.promise;
      }),
      onAlertEvent: vi.fn().mockImplementation(async (cb) => {
        alertCb = cb;
        return () => {};
      }),
      onElfAnomalyEvent: vi.fn().mockImplementation(async (cb) => {
        elfCb = cb;
        return () => {};
      }),
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(makeSnapshot('BTCUSDT', 95000, 1)),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockResolvedValue(makeDerivatives('BTCUSDT', 95000, 5e9, 97000)),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    render(<App bridge={appBridge} />);
    await waitFor(() => {
      expect(alertCb).toBeDefined();
      expect(elfCb).toBeDefined();
    });

    await act(async () => {
      alertCb?.({
        id: 'a1',
        category: 'TraderAction',
        severity: 'Info',
        cooldown_key: 'k1',
        title: '事件1',
        summary: '摘要1',
        symbol: 'BTCUSDT',
        timestamp_ms: 1,
      });
      alertCb?.({
        id: 'a2',
        category: 'TraderAction',
        severity: 'Info',
        cooldown_key: 'k2',
        title: '事件2',
        summary: '摘要2',
        symbol: 'BTCUSDT',
        timestamp_ms: 2,
      });
    });

    await user.click(screen.getByRole('tab', { name: /最近信号与电话触发日志/ }));
    await act(async () => {
      alerts2.resolve([
        {
          event: {
            id: 'newer-alert',
            category: 'TraderAction',
            severity: 'Info',
            cooldown_key: 'k-new',
            title: '最新告警记录',
            summary: '来自最新响应',
            symbol: 'BTCUSDT',
            timestamp_ms: 20,
          },
          delivered_channels: ['Toast'],
        },
      ]);
    });
    expect(await screen.findByText('最新告警记录')).toBeInTheDocument();

    await act(async () => {
      alerts1.resolve([
        {
          event: {
            id: 'stale-alert',
            category: 'TraderAction',
            severity: 'Info',
            cooldown_key: 'k-old',
            title: '过时旧告警记录',
            summary: '不应覆盖',
            symbol: 'BTCUSDT',
            timestamp_ms: 10,
          },
          delivered_channels: ['Toast'],
        },
      ]);
    });
    expect(screen.getByText('最新告警记录')).toBeInTheDocument();
    expect(screen.queryByText('过时旧告警记录')).not.toBeInTheDocument();

    // Rapid PriceTargetHit events
    await act(async () => {
      elfCb?.({
        id: 'e1',
        symbol: 'BTCUSDT',
        kind: 'PriceTargetHit',
        is_bullish: true,
        headline: '到价1',
        detail: 'd1',
        price: 95000,
        delta_pct: 1,
        notional_usdt: 1e6,
        phone_triggered: false,
        timestamp_ms: 1,
      });
      elfCb?.({
        id: 'e2',
        symbol: 'BTCUSDT',
        kind: 'PriceTargetHit',
        is_bullish: true,
        headline: '到价2',
        detail: 'd2',
        price: 96000,
        delta_pct: 2,
        notional_usdt: 2e6,
        phone_triggered: false,
        timestamp_ms: 2,
      });
    });
    await act(async () => {
      rules2.resolve([
        {
          id: 'r-new',
          symbol: 'BTCUSDT',
          condition: 'CrossAbove',
          target_price: 99999,
          one_shot: true,
          phone_call_enabled: false,
          enabled: true,
          note: '最新规则',
          created_at_ms: 2,
          triggered_at_ms: null,
        },
      ]);
    });
    await act(async () => {
      rules1.resolve([
        {
          id: 'r-old',
          symbol: 'BTCUSDT',
          condition: 'CrossAbove',
          target_price: 88888,
          one_shot: true,
          phone_call_enabled: false,
          enabled: true,
          note: '过时旧规则',
          created_at_ms: 1,
          triggered_at_ms: null,
        },
      ]);
    });
    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('button', { name: '数据与异动' }));
    await user.click(await screen.findByRole('tab', { name: /电话预警与异动阈值/ }));
    expect(await screen.findByText(/99,?999/)).toBeInTheDocument();
    expect(screen.queryByText(/88,?888/)).not.toBeInTheDocument();
  }, 15000);

  it('locks CopyTradingView & LeadTraderDetailView watch buttons against rapid double-click and catches IPC errors cleanly', async () => {
    const user = userEvent.setup();
    const deferredCardWatch = createDeferred<never[]>();
    const card = makeLobbyCard('p-lock', '防重入测试员', 35);
    const snap = makeTraderSnapshot('p-lock', '防重入测试员', '30D', 35);
    const upsertSpy = vi
      .fn()
      .mockImplementationOnce(() => deferredCardWatch.promise)
      .mockRejectedValueOnce(new Error('network down'));

    const lobbyPage: LobbyPage = { total: 1, items: [card] };
    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue(lobbyPage),
      getTraderSnapshot: vi.fn().mockResolvedValue(snap),
      upsertWatchedTrader: upsertSpy,
    };

    function CopyWatchHarness() {
      const [cached, setCached] = useState<Record<string, TraderFullSnapshot>>({});
      return (
        <CopyTradingView
          bridge={bridge}
          watched={[]}
          cachedSnapshots={cached}
          onRefreshWatched={vi.fn()}
          onCacheSnapshot={(s) => setCached((prev) => ({ ...prev, [s.portfolio_id]: s }))}
          onSelectTraderForFutures={vi.fn()}
        />
      );
    }

    render(<CopyWatchHarness />);

    const watchBtn = await screen.findByRole('button', { name: /^加入监控/ });
    await user.click(watchBtn);
    expect(watchBtn).toBeDisabled();
    await user.click(watchBtn);
    expect(upsertSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferredCardWatch.resolve([]);
    });

    // Enter detail view and verify watch error is caught and rendered inline
    await user.click(screen.getByRole('button', { name: /^穿透详情/ }));
    await user.click(await screen.findByRole('button', { name: '加入重点监控 (1s)' }));
    expect(await screen.findByText(/network down|操作失败/)).toBeInTheDocument();

    // Unmount while switching to uncached trader detail -> late getTraderSnapshot must NOT call onCacheSnapshot
    const deferredDetail = createDeferred<TraderFullSnapshot>();
    const cacheSpy = vi.fn();
    const unmountView = render(
      <CopyTradingView
        bridge={{
          ...bridge,
          getTraderSnapshot: vi.fn().mockImplementation(() => deferredDetail.promise),
        }}
        watched={[]}
        cachedSnapshots={{}}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={cacheSpy}
        onSelectTraderForFutures={vi.fn()}
      />,
    );
    const detailBtns = await screen.findAllByRole('button', { name: /^穿透详情/ });
    await user.click(detailBtns[detailBtns.length - 1]);
    unmountView.unmount();
    await act(async () => {
      deferredDetail.resolve(snap);
    });
    expect(cacheSpy).not.toHaveBeenCalled();
  }, 15000);
});

describe('Issue #313 cross-ratio & cross-timeframe async race isolation', () => {
  it('scopes personal comparison report and error to (pid, copyRatio, timeRange) and drops stale responses across ratio/trader switches', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const settings = { ...baseSettings, personal_readonly_api_enabled: true };
    const snap1 = makeTraderSnapshot('p1', '领航员一号', '30D', 42.5);
    const snap2 = makeTraderSnapshot('p2', '领航员二号', '30D', 88.1);

    const d25 = createDeferred<PositionComparisonReport>();
    const d100 = createDeferred<PositionComparisonReport>();
    const dP2 = createDeferred<PositionComparisonReport>();

    const compareSpy = vi.fn().mockImplementation((pid: string, ratio: number) => {
      if (pid === 'p1' && Math.abs(ratio - 0.25) < 1e-9) return d25.promise;
      if (pid === 'p1' && Math.abs(ratio - 1.0) < 1e-9) return d100.promise;
      if (pid === 'p2') return dP2.promise;
      return Promise.reject(new Error(`unexpected call: ${pid}:${ratio}`));
    });

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(makeSnapshot('BTCUSDT', 95000, 1)),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockResolvedValue(makeDerivatives('BTCUSDT', 95000, 5e9, 97000)),
      comparePersonalWithTrader: compareSpy,
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    const props = {
      bridge,
      settings,
      activeSymbol: 'BTCUSDT',
      onChangeSymbol: vi.fn(),
      tickMap: {},
      alertHistory: [],
      watchedTraders: [
        {
          portfolio_id: 'p1',
          nickname: '领航员一号',
          avatar_url: null,
          tier: 'VipSubSecond' as const,
          alerts_enabled: true,
          phone_call_enabled: false,
          added_at_ms: 1,
        },
        {
          portfolio_id: 'p2',
          nickname: '领航员二号',
          avatar_url: null,
          tier: 'VipSubSecond' as const,
          alerts_enabled: true,
          phone_call_enabled: false,
          added_at_ms: 2,
        },
      ],
      traderSnapshots: { p1: snap1, p2: snap2 },
      benchmarkTraderId: 'p1',
      onChangeBenchmarkTrader: vi.fn(),
      elfAnomalies: [],
      btcDerivatives: null,
      onBtcDerivativesLoaded: vi.fn(),
      bottomTab: 'personal_compare' as const,
      onChangeBottomTab: vi.fn(),
      onNavigateData: vi.fn(),
      onNavigateCopy: vi.fn(),
      onOpenDrawer: vi.fn(),
    };

    const { rerender } = render(<FuturesWorkspaceView {...props} />);

    // First run with ratio 0.25
    await user.click(screen.getByRole('button', { name: '跟单比例 25%' }));
    await waitFor(() => {
      expect(compareSpy).toHaveBeenCalledWith('p1', 0.25, '30D');
    });

    await act(async () => {
      d25.resolve({
        trader_portfolio_id: 'p1',
        trader_nickname: '领航员一号',
        copy_ratio: 0.25,
        personal_margin_balance_usdt: 1000,
        trader_margin_balance_usdt: 50000,
        personal_effective_leverage: 1.5,
        trader_effective_leverage: 2.5,
        matched_count: 1,
        warning_count: 0,
        rows: [
          {
            symbol: 'BTCUSDT',
            side: 'Long',
            status: 'Matched',
            trader_qty: 1,
            personal_qty: 0.25,
            trader_notional_usdt: 95000,
            personal_notional_usdt: 23750,
            trader_weight_pct: 10,
            personal_weight_pct: 10,
            weight_diff_pct: 0,
            trader_entry_price: 95000,
            personal_entry_price: 95000,
            entry_slippage_pct: 0,
            summary: '0.25比例旧报告',
          },
        ],
        computed_at_ms: 1000,
      });
    });
    expect(await screen.findByText('0.25比例旧报告')).toBeInTheDocument();

    // Switch ratio to 1.00 while request is pending -> old 0.25 report MUST NOT remain displayed under 100%
    await user.click(screen.getByRole('button', { name: '跟单比例 100%' }));
    expect(screen.queryByText('0.25比例旧报告')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(compareSpy).toHaveBeenCalledWith('p1', 1, '30D');
    });

    // Reject p1@100% so compareError shows for p1
    await act(async () => {
      d100.reject(new Error('compare failed for p1'));
    });
    expect(await screen.findByText(/compare failed for p1|请求失败/)).toBeInTheDocument();

    // Switch benchmark trader to p2 -> p1's compareError MUST NOT bleed into p2
    rerender(<FuturesWorkspaceView {...props} benchmarkTraderId="p2" />);
    expect(screen.queryByText(/compare failed for p1/)).not.toBeInTheDocument();
  }, 15000);

  it('shows time-range switching state instead of pairing new 7D label with stale 30D curve/prefs in LeadTraderDetailView', async () => {
    const user = userEvent.setup();
    const snap30d: TraderFullSnapshot = {
      ...makeTraderSnapshot('p-range', '周期测试员', '30D', 186.42),
      roi_curve: [
        { timestamp_ms: 1000, value: 10 },
        { timestamp_ms: 2000, value: 186.42 },
      ],
      coin_preferences: [{ asset: 'BTC', ratio_pct: 100 }],
    };
    const snap7d: TraderFullSnapshot = {
      ...makeTraderSnapshot('p-range', '周期测试员', '7D', 12.34),
      roi_curve: [
        { timestamp_ms: 1000, value: 2 },
        { timestamp_ms: 2000, value: 12.34 },
      ],
      coin_preferences: [{ asset: 'SOL', ratio_pct: 100 }],
      fetched_at_ms: 1796450999000,
    };

    const deferred7d = createDeferred<TraderFullSnapshot>();
    const card = makeLobbyCard('p-range', '周期测试员', 186.42);
    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue({ total: 1, items: [card] } satisfies LobbyPage),
      getTraderSnapshot: vi.fn().mockImplementation((_pid: string, range?: string) => {
        if (range === '7D') return deferred7d.promise;
        return Promise.resolve(snap30d);
      }),
    };

    function CopyRangeHarness() {
      const [cached, setCached] = useState<Record<string, TraderFullSnapshot>>({});
      return (
        <CopyTradingView
          bridge={bridge}
          watched={[]}
          cachedSnapshots={cached}
          onRefreshWatched={vi.fn()}
          onCacheSnapshot={(s) => setCached((prev) => ({ ...prev, [s.portfolio_id]: s }))}
          onSelectTraderForFutures={vi.fn()}
        />
      );
    }

    render(<CopyRangeHarness />);
    await user.click(await screen.findByRole('button', { name: /^穿透详情/ }));
    expect(await screen.findByText('+186.42%')).toBeInTheDocument();

    // Switch to 7D while request is pending
    const rangeSelect = screen.getByRole('combobox');
    await user.selectOptions(rangeSelect, '7D');

    // Should show loading indicator for 7D and NOT render stale 30D ROI/curve/prefs under 7D
    expect(screen.getByText('正在加载 7 天 收益率走势...')).toBeInTheDocument();
    expect(screen.getByText('正在加载 7 天 资产偏好...')).toBeInTheDocument();
    expect(screen.queryByText('+186.42%')).not.toBeInTheDocument();
    expect(screen.queryByText(/BTC 100\.00%/)).not.toBeInTheDocument();

    await act(async () => {
      deferred7d.resolve(snap7d);
    });
    expect(await screen.findByText('+12.34%')).toBeInTheDocument();
    expect(screen.getByText(/SOL 100\.00%/)).toBeInTheDocument();
    expect(screen.queryByText('正在加载 7 天 收益率走势...')).not.toBeInTheDocument();
  }, 15000);

  it('prevents an older 7D snapshot in App.tsx from overwriting newer 30D live positions/timeline while applying 7D stats', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const card = makeLobbyCard('p-merge', '跨周期归并员', 45);
    const snap30dInit = makeTraderSnapshot('p-merge', '跨周期归并员', '30D', 45);
    snap30dInit.fetched_at_ms = 500;
    snap30dInit.positions = [
      {
        symbol: 'BTCUSDT',
        side: 'Long',
        qty: 1,
        entry_price: 90000,
        mark_price: 95000,
        unrealized_pnl: 5000,
        roe_pct: 20,
        leverage: 10,
        leverage_inferred: false,
        is_hidden_penetrated: false,
      },
    ];

    const newer30dPush: TraderFullSnapshot = {
      ...makeTraderSnapshot('p-merge', '跨周期归并员', '30D', 55),
      fetched_at_ms: 2000,
      positions: [
        {
          symbol: 'SOLUSDT',
          side: 'Long',
          qty: 500,
          entry_price: 200,
          mark_price: 220,
          unrealized_pnl: 10000,
          roe_pct: 50,
          leverage: 10,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
    };

    const older7dResp: TraderFullSnapshot = {
      ...makeTraderSnapshot('p-merge', '跨周期归并员', '7D', 12.5),
      fetched_at_ms: 1000,
      positions: [
        {
          symbol: 'ETHUSDT',
          side: 'Short',
          qty: 10,
          entry_price: 3500,
          mark_price: 3400,
          unrealized_pnl: 1000,
          roe_pct: 10,
          leverage: 5,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
    };

    const deferred7d = createDeferred<TraderFullSnapshot>();
    let snapshotPushCb: ((s: TraderFullSnapshot) => void) | undefined;

    const appBridge: BcmBridge = {
      ...defaultBridge,
      getSettings: vi.fn().mockResolvedValue(baseSettings),
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(makeSnapshot('BTCUSDT', 95000, 1)),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockResolvedValue(makeDerivatives('BTCUSDT', 95000, 5e9, 97000)),
      queryCopyLobby: vi.fn().mockResolvedValue({ total: 1, items: [card] } satisfies LobbyPage),
      getTraderSnapshot: vi.fn().mockImplementation((_pid: string, range?: string) => {
        if (range === '7D') return deferred7d.promise;
        return Promise.resolve(snap30dInit);
      }),
      onTraderSnapshotUpdated: vi.fn().mockImplementation(async (cb) => {
        snapshotPushCb = cb;
        return () => {};
      }),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    render(<App bridge={appBridge} />);
    await waitFor(() => {
      expect(snapshotPushCb).toBeDefined();
    });

    await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('button', { name: '跟单交易' }));
    await user.click(await screen.findByRole('button', { name: /^穿透详情/ }));
    expect(await screen.findByText('BTCUSDT')).toBeInTheDocument();

    // Start slow 7D request
    await user.selectOptions(screen.getByRole('combobox'), '7D');

    // Newer 30D push arrives while 7D request is in flight
    await act(async () => {
      snapshotPushCb?.(newer30dPush);
    });

    // Older 7D response arrives afterwards -> must keep newer SOLUSDT position AND apply 7D ROI (12.50%)
    await act(async () => {
      deferred7d.resolve(older7dResp);
    });
    expect(await screen.findByText('+12.50%')).toBeInTheDocument();
    expect(screen.getByText('SOLUSDT')).toBeInTheDocument();
    expect(screen.queryByText('ETHUSDT')).not.toBeInTheDocument();
  }, 15000);

  it('prevents AnomalyRadarView onDerivativesOverviewUpdated from racing with in-flight fetch or blind-clearing loadError', async () => {
    const user = userEvent.setup();
    const settings = await defaultBridge.getSettings();
    const btcOv = makeDerivatives('BTCUSDT', 95000, 5e9, 97000);
    const ethDeferred = createDeferred<DerivativesOverview>();
    let ovPushCb: ((ov: DerivativesOverview) => void) | undefined;

    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview: vi.fn().mockImplementation((sym: string) => {
        if (sym === 'BTCUSDT') return Promise.resolve(btcOv);
        return ethDeferred.promise;
      }),
      onDerivativesOverviewUpdated: vi.fn().mockImplementation(async (cb) => {
        ovPushCb = cb;
        return () => {};
      }),
      onElfAnomalyEvent: vi.fn().mockResolvedValue(() => {}),
      onLiquidationTick: vi.fn().mockResolvedValue(() => {}),
      onAnomalyWsStatus: vi.fn().mockResolvedValue(() => {}),
    };

    render(
      <AnomalyRadarView
        bridge={bridge}
        proxyMode={settings.proxy_mode}
        elfItems={[]}
        liveLiqs={[]}
        rules={[]}
        ruleConfig={await defaultBridge.getAnomalyRuleConfig()}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
        initialBtcOverview={btcOv}
      />,
    );

    await waitFor(() => {
      expect(ovPushCb).toBeDefined();
    });

    // Switch to ETHUSDT -> request is in flight
    await user.click(screen.getByRole('button', { name: 'ETHUSDT' }));

    // Push arrives for ETHUSDT while manual fetch is still in flight -> must be ignored
    await act(async () => {
      ovPushCb?.(makeDerivatives('ETHUSDT', 3500, 2_222_000_000, 3600));
    });
    expect(screen.queryByText(/2\.22B/)).not.toBeInTheDocument();

    // Manual fetch rejects -> loadError appears; subsequent background push for failed cycle must NOT blind-clear loadError
    await act(async () => {
      ethDeferred.reject(new Error('eth overview failed'));
    });
    expect(await screen.findByText(/拉取 ETHUSDT 衍生品指标失败/)).toBeInTheDocument();

    await act(async () => {
      ovPushCb?.(makeDerivatives('ETHUSDT', 3500, 2_222_000_000, 3600));
    });
    expect(screen.getByText(/拉取 ETHUSDT 衍生品指标失败/)).toBeInTheDocument();
    expect(screen.queryByText(/2\.22B/)).not.toBeInTheDocument();
  }, 15000);

  it('guards AutoStrategyView Testnet test against double-click, coordinates onStrategyStateUpdated with dirty drafts, and preserves backtest cache after unmount', async () => {
    const user = userEvent.setup();
    const initialSt = await defaultBridge.getStrategyState();
    const deferredTest = createDeferred<TestChannelResult>();
    const deferredSave = createDeferred<StrategyDashboardState>();
    const deferredBacktest = createDeferred<BacktestReport[]>();
    const testSpy = vi.fn().mockImplementation(() => deferredTest.promise);
    let strategyPushCb: ((st: StrategyDashboardState) => void) | undefined;

    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(initialSt),
      testTestnetConnection: testSpy,
      saveStrategyConfig: vi.fn().mockImplementation(() => deferredSave.promise),
      compareStrategyPresets: vi.fn().mockImplementation(() => deferredBacktest.promise),
      onStrategyStateUpdated: vi.fn().mockImplementation(async (cb) => {
        strategyPushCb = cb;
        return () => {};
      }),
    };

    const cacheSpy = vi.fn();
    const { unmount } = render(<AutoStrategyView bridge={bridge} onCacheUpdate={cacheSpy} />);

    // 1. Testnet connection double-click lock
    await user.click(await screen.findByRole('button', { name: '配置 Testnet API 与 AI 过滤' }));
    const testBtn = screen.getByRole('button', { name: /测试 Testnet 连通与余额/ });
    await user.click(testBtn);
    expect(testBtn).toBeDisabled();
    await user.click(testBtn);
    expect(testSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      deferredTest.resolve({ ok: true, message: 'Testnet OK' });
    });
    expect(await screen.findByText(/Testnet OK/)).toBeInTheDocument();

    // 2. Dirty draft coordination with onStrategyStateUpdated
    const riskInput = screen.getByLabelText(/单笔最大止损风险/);
    await user.clear(riskInput);
    await user.type(riskInput, '2.5');
    await act(async () => {
      strategyPushCb?.({
        ...initialSt,
        config: {
          ...initialSt.config,
          risk: { ...initialSt.config.risk, risk_per_trade_pct: 4.5 },
        },
        portfolio: { ...initialSt.portfolio, equity_usdt: 2345.67 },
      });
    });
    // Live portfolio updates while unsaved user draft stays '2.5'
    expect(screen.getByText(/2,345\.67/)).toBeInTheDocument();
    expect((riskInput as HTMLInputElement).value).toBe('2.5');

    // 3. Backtest cache preservation across unmount
    await user.click(screen.getByRole('button', { name: '拉取币安实盘 K 线并对比 5 套策略' }));
    cacheSpy.mockClear();
    unmount();

    const finishedReports = await defaultBridge.compareStrategyPresets('BTCUSDT', '15m', 500);
    await act(async () => {
      deferredBacktest.resolve(finishedReports);
    });
    expect(cacheSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        reports: finishedReports,
      }),
    );
  }, 15000);

  it('syncs unmounted AutoStrategyView backtest result to remounted App instance without clobbering newer backtest', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const initialSt = await defaultBridge.getStrategyState();
    const btcDeferred = createDeferred<BacktestReport[]>();
    const ethDeferred = createDeferred<BacktestReport[]>();
    const btcReports = await defaultBridge.compareStrategyPresets('BTCUSDT', '15m', 500);
    const ethReports = (await defaultBridge.compareStrategyPresets('ETHUSDT', '15m', 500)).map((r) => ({
      ...r,
      total_return_pct: 77.77,
    }));

    const appBridge: BcmBridge = {
      ...defaultBridge,
      getSettings: vi.fn().mockResolvedValue(baseSettings),
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(makeSnapshot('BTCUSDT', 95000, 1)),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockResolvedValue(makeDerivatives('BTCUSDT', 95000, 5e9, 97000)),
      getStrategyState: vi.fn().mockResolvedValue(initialSt),
      compareStrategyPresets: vi.fn().mockImplementation((sym: string) => {
        if (sym === 'ETHUSDT') return ethDeferred.promise;
        return btcDeferred.promise;
      }),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    render(<App bridge={appBridge} />);
    const nav = screen.getByRole('navigation', { name: '主导航' });
    await user.click(within(nav).getByRole('button', { name: 'AI 策略' }));
    await user.click(await screen.findByRole('button', { name: '拉取币安实盘 K 线并对比 5 套策略' }));

    // Unmount AutoStrategyView by switching away, then remount before BTC backtest resolves
    await user.click(within(nav).getByRole('button', { name: '学院' }));
    await user.click(within(nav).getByRole('button', { name: 'AI 策略' }));

    // Start newer ETHUSDT backtest in remounted instance B
    const symInput = await screen.findByDisplayValue('BTCUSDT');
    await user.clear(symInput);
    await user.type(symInput, 'ETHUSDT');
    await user.click(screen.getByRole('button', { name: '拉取币安实盘 K 线并对比 5 套策略' }));

    await act(async () => {
      ethDeferred.resolve(ethReports);
    });
    expect((await screen.findAllByText('+77.77%')).length).toBeGreaterThanOrEqual(1);

    // Late resolution of instance A's BTC backtest must NOT overwrite instance B's ETH results
    await act(async () => {
      btcDeferred.resolve(btcReports);
    });
    expect(screen.getAllByText('+77.77%').length).toBeGreaterThanOrEqual(1);
  }, 15000);

  it('never deadlocks LeadTraderDetailView in loading state when backend returns older Closed or fallback range snapshot', async () => {
    const user = userEvent.setup();
    const snap30d: TraderFullSnapshot = {
      ...makeTraderSnapshot('p-closed', '稳定期带单员', '30D', 42.1),
      fetched_at_ms: 2000,
    };
    const closed7d: TraderFullSnapshot = {
      ...makeTraderSnapshot('p-closed', '稳定期带单员', '7D', 5.5),
      status: 'Closed',
      fetched_at_ms: 1000,
    };
    const card = makeLobbyCard('p-closed', '稳定期带单员', 42.1);

    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue({ total: 1, items: [card] } satisfies LobbyPage),
      getTraderSnapshot: vi.fn().mockImplementation((_pid: string, range?: string) => {
        if (range === '7D') return Promise.resolve(closed7d);
        return Promise.resolve(snap30d);
      }),
    };

    function CopyClosedHarness() {
      const [cached, setCached] = useState<Record<string, TraderFullSnapshot>>({});
      return (
        <CopyTradingView
          bridge={bridge}
          watched={[]}
          cachedSnapshots={cached}
          onRefreshWatched={vi.fn()}
          onCacheSnapshot={(s) =>
            setCached((prev) => {
              const ex = prev[s.portfolio_id];
              if (ex && s.fetched_at_ms < ex.fetched_at_ms && s.status === 'Closed') return prev;
              return { ...prev, [s.portfolio_id]: s };
            })
          }
          onSelectTraderForFutures={vi.fn()}
        />
      );
    }

    render(<CopyClosedHarness />);
    await user.click(await screen.findByRole('button', { name: /^穿透详情/ }));
    expect(await screen.findByText('+42.10%')).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox'), '7D');
    await waitFor(() => {
      expect(screen.queryByText('正在加载 7 天 收益率走势...')).not.toBeInTheDocument();
    });
    expect(screen.getByText('+42.10%')).toBeInTheDocument();
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('30D');
  }, 15000);
});
