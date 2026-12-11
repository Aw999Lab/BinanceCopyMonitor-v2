import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../bridge/client';
import { createCoalescedBridge, invalidateCoalescedBridge } from '../bridge/requestCoalescer';
import type {
  BcmBridge,
  DerivativesOverview,
  FuturesMarketSnapshot,
  LobbyPage,
  LobbyTraderCard,
  SecretStatus,
  SquarePost,
  WatchedTraderRecord,
} from '../bridge/types';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { LeadTraderDetailView } from './copy-trading/LeadTraderDetailView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { SquareView } from './square/SquareView';

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSquarePost(id: string, title: string, coin: string): SquarePost {
  return {
    id,
    card_type: 'Normal',
    is_long_article: false,
    author_id: `author-${id}`,
    username: `user-${id}`,
    author_name: `作者-${id}`,
    author_avatar: null,
    author_verified: false,
    author_verification_type: 0,
    title,
    body: `${title} 正文内容`,
    images: [],
    coin_tags: [
      {
        code: coin,
        futures_symbol: `${coin}USDT`,
        price: null,
        price_change_pct: null,
        logo_url: null,
      },
    ],
    hashtags: [],
    futures_share: null,
    like_count: 1,
    comment_count: 0,
    share_count: 0,
    quote_count: 0,
    view_count: 100,
    published_at_sec: 1_796_450_000,
    web_link: `https://www.binance.com/square/post/${id}`,
    quote_post: null,
  };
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
        close_time_ms: 1796450899999,
        open: basePrice - 10,
        high: basePrice + 20,
        low: basePrice - 20,
        close: basePrice,
        volume: 100,
        quote_volume: 100 * basePrice,
        is_closed: true,
      },
    ],
    depth: {
      symbol,
      bids: [{ price: basePrice - 1, qty: 2, total: 2 }],
      asks: [{ price: basePrice + 1, qty: 2, total: 2 }],
      updated_at_ms: 1796450000000,
    },
    recent_trades: [],
    fetched_at_ms: 1796450000000,
  };
}

function makeDerivatives(symbol: string, price: number): DerivativesOverview {
  return {
    symbol,
    period: '5m',
    mark_price: price,
    index_price: price,
    funding_rate_pct: 0.01,
    funding_interval_hours: 8,
    annualized_pct: 10.95,
    next_funding_time_ms: 1796457600000,
    current_oi_usdt: 1_000_000 * price,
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
    liquidation_bands: [],
    funding_top_positive: [],
    funding_top_negative: [],
    recent_liquidations: [],
    coinglass_api_enhanced: false,
    fetched_at_ms: 1796450000000,
  };
}

describe('Issue #533 frontend async race & cache coalescer regressions', () => {
  it('SquareView increments feedSeqRef when restoring multi-page cached feed so stale ETH response cannot overwrite BTC', async () => {
    const user = userEvent.setup();
    const ethDeferred = createDeferred<{
      posts: SquarePost[];
      has_more: boolean;
      resolved_page_index: number;
    }>();

    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed: vi.fn().mockImplementation((query) => {
        if (query.coin === 'BTC' && query.page_index === 1) {
          return Promise.resolve({
            posts: [makeSquarePost('btc-p1', 'BTC 第一页帖子', 'BTC')],
            has_more: true,
            resolved_page_index: 1,
          });
        }
        if (query.coin === 'BTC' && query.page_index === 2) {
          return Promise.resolve({
            posts: [makeSquarePost('btc-p2', 'BTC 第二页帖子', 'BTC')],
            has_more: false,
            resolved_page_index: 2,
          });
        }
        if (query.coin === 'ETH') {
          return ethDeferred.promise;
        }
        return Promise.resolve({
          posts: [makeSquarePost('all-1', '广场默认首页帖子', 'BTC')],
          has_more: false,
          resolved_page_index: 1,
        });
      }),
    };

    render(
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

    expect(await screen.findByText('广场默认首页帖子')).toBeInTheDocument();

    // Switch to BTC and load page 2 so BTC snapshot has pageIndex > 1
    await user.click(screen.getByRole('button', { name: 'BTC' }));
    expect(await screen.findByText('BTC 第一页帖子')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '加载更多动态' }));
    expect(await screen.findByText('BTC 第二页帖子')).toBeInTheDocument();

    // Switch to ETH (in-flight), then immediately switch back to BTC (restores cached multi-page snapshot)
    await user.click(screen.getByRole('button', { name: 'ETH' }));
    await user.click(screen.getByRole('button', { name: 'BTC' }));
    expect(screen.getByText('BTC 第二页帖子')).toBeInTheDocument();

    // Late ETH response resolves; must NOT overwrite restored BTC feed!
    await act(async () => {
      ethDeferred.resolve({
        posts: [makeSquarePost('eth-late', 'ETH 迟到串台帖子', 'ETH')],
        has_more: false,
        resolved_page_index: 1,
      });
    });
    expect(screen.getByText('BTC 第二页帖子')).toBeInTheDocument();
    expect(screen.queryByText('ETH 迟到串台帖子')).not.toBeInTheDocument();
  }, 15000);

  it('FuturesWorkspaceView serializes subscribeFuturesMarket and converges to latest symbol when switching back to cached BTCUSDT', async () => {
    const baseSettings = await defaultBridge.getSettings();
    const ethSubDeferred = createDeferred<void>();
    const subCalls: Array<[string, string]> = [];

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockImplementation((sym: string) =>
        Promise.resolve(makeSnapshot(sym, sym === 'BTCUSDT' ? 95000 : 3500, 2)),
      ),
      subscribeFuturesMarket: vi.fn().mockImplementation((sym: string, tf: string) => {
        subCalls.push([sym, tf]);
        if (sym === 'ETHUSDT') {
          return ethSubDeferred.promise;
        }
        return Promise.resolve();
      }),
      getDerivativesOverview: vi.fn().mockImplementation((sym: string) =>
        Promise.resolve(makeDerivatives(sym, sym === 'BTCUSDT' ? 95000 : 3500)),
      ),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    const cachedBtc = {
      snap: makeSnapshot('BTCUSDT', 95000, 1),
      updatedAtMs: Date.now(),
    };

    function Harness() {
      const [sym, setSym] = useState('BTCUSDT');
      return (
        <>
          <button type="button" onClick={() => setSym('ETHUSDT')}>
            cut-eth
          </button>
          <button type="button" onClick={() => setSym('BTCUSDT')}>
            cut-btc
          </button>
          <FuturesWorkspaceView
            bridge={bridge}
            settings={baseSettings}
            activeSymbol={sym}
            onChangeSymbol={setSym}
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
            getCachedMarket={(key) => (key === 'BTCUSDT:15m' ? cachedBtc : undefined)}
          />
        </>
      );
    }

    render(<Harness />);
    await waitFor(() => {
      expect(subCalls.length).toBeGreaterThanOrEqual(1);
    });

    // Switch BTCUSDT -> ETHUSDT (slow subscribe in flight) -> immediately back to cached BTCUSDT
    fireEvent.click(screen.getByRole('button', { name: 'cut-eth' }));
    await waitFor(() => {
      expect(subCalls.some(([s]) => s === 'ETHUSDT')).toBe(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'cut-btc' }));

    // While ETHUSDT subscribe is still pending, BTCUSDT must not overtake out-of-order;
    // once ETHUSDT resolves, the worker must immediately issue BTCUSDT as the final subscription.
    await act(async () => {
      ethSubDeferred.resolve();
    });

    await waitFor(() => {
      expect(subCalls[subCalls.length - 1]).toEqual(['BTCUSDT', '15m']);
    });
  }, 15000);

  it('CopyTradingView prevents stale watched mutation response from overwriting newer trader watch state, and LeadTraderDetailView guards unmount', async () => {
    const user = userEvent.setup();
    const cardA: LobbyTraderCard = {
      portfolio_id: 'trader-a',
      nickname: '带单员A',
      avatar_url: null,
      roi: 35,
      pnl: 10_000,
      mdd: 5,
      win_rate: 70,
      aum: 200_000,
      current_copy_count: 10,
      max_copy_count: 100,
      sharp_ratio: 2.0,
      tags: [],
      sparkline: [],
    };
    const cardB: LobbyTraderCard = {
      ...cardA,
      portfolio_id: 'trader-b',
      nickname: '带单员B',
    };

    const recA: WatchedTraderRecord = {
      portfolio_id: 'trader-a',
      nickname: '带单员A',
      avatar_url: null,
      tier: 'StandardSilent',
      alerts_enabled: true,
      phone_call_enabled: false,
      added_at_ms: 1,
    };
    const recB: WatchedTraderRecord = {
      ...recA,
      portfolio_id: 'trader-b',
      nickname: '带单员B',
    };

    const deferredA = createDeferred<WatchedTraderRecord[]>();
    const deferredB = createDeferred<WatchedTraderRecord[]>();
    const refreshSpy = vi.fn();

    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue({
        total: 2,
        items: [cardA, cardB],
      } satisfies LobbyPage),
      upsertWatchedTrader: vi.fn().mockImplementation((rec: WatchedTraderRecord) => {
        if (rec.portfolio_id === 'trader-a') return deferredA.promise;
        return deferredB.promise;
      }),
    };

    render(
      <CopyTradingView
        bridge={bridge}
        watched={[]}
        cachedSnapshots={{}}
        onRefreshWatched={refreshSpy}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );

    const watchBtns = await screen.findAllByRole('button', { name: /^加入监控/ });
    await user.click(watchBtns[0]); // trader-a (slow)
    await user.click(watchBtns[1]); // trader-b (fast)

    await act(async () => {
      deferredB.resolve([recA, recB]);
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(refreshSpy).toHaveBeenLastCalledWith([recA, recB]);

    // Late resolution of trader-a (which only knew [recA]) must NOT overwrite [recA, recB]
    await act(async () => {
      deferredA.resolve([recA]);
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    // LeadTraderDetailView unmount guard during failing runWatchAction
    const detailDeferred = createDeferred<void>();
    const { unmount } = render(
      <LeadTraderDetailView
        snapshot={{
          portfolio_id: 'trader-u',
          nickname: '卸载测试员',
          avatar_url: null,
          status: 'Active',
          position_show: true,
          time_range: '30D',
          current_copy_count: 1,
          max_copy_count: 100,
          total_copy_count: 2,
          close_lead_count: 0,
          aum_usdt: 10_000,
          copy_aum_usdt: 5_000,
          margin_balance_usdt: 5_000,
          copier_pnl_usdt: 100,
          profit_sharing_rate: 10,
          min_copy_usdt: 10,
          roi_30d: 12,
          pnl_30d: 500,
          mdd_30d: 3,
          win_rate_30d: 60,
          sharp_ratio: 1.5,
          win_orders: 6,
          total_orders: 10,
          tags: [],
          roi_curve: [],
          coin_preferences: [],
          leverage_summary: {
            static_wallet_usdt: 5_000,
            dynamic_equity_usdt: 5_000,
            total_notional_usdt: 0,
            total_unrealized_pnl_usdt: 0,
            nominal_leverage: 1,
            effective_leverage: 1,
          },
          positions: [],
          timeline: [],
          recent_orders: [],
          position_history: [],
          fetched_at_ms: 1_000,
        }}
        timeRange="30D"
        onChangeTimeRange={vi.fn()}
        watchedRecord={undefined}
        onUpsertWatch={() => detailDeferred.promise}
        onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
        onBack={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: '观察池' }));
    unmount();
    await act(async () => {
      detailDeferred.reject(new Error('network error after unmount'));
    });
  }, 15000);

  it('requestCoalescer invalidates inflightSecretStatus on invalidateAll and saveSecret', async () => {
    const firstStatus = createDeferred<SecretStatus>();
    const freshStatus: SecretStatus = {
      has_feishu_webhook: false,
      feishu_webhook_masked: '',
      has_pushplus_token: true,
      pushplus_token_masked: 'pp_n****9999',
      has_wxpusher_app_token: false,
      wxpusher_app_token_masked: '',
      has_wxpusher_uid: false,
      wxpusher_uid_masked: '',
      has_miaotixing_id: false,
      miaotixing_id_masked: '',
      has_ntfy_topic_url: false,
      ntfy_topic_url_masked: '',
      has_coinglass_api_key: false,
      coinglass_api_key_masked: '',
      has_binance_readonly_api_key: false,
      binance_readonly_api_key_masked: '',
      has_binance_readonly_api_secret: false,
      binance_readonly_api_secret_masked: '',
      has_binance_testnet_api_key: false,
      binance_testnet_api_key_masked: '',
      has_binance_testnet_api_secret: false,
      binance_testnet_api_secret_masked: '',
      has_ai_filter_api_key: false,
      ai_filter_api_key_masked: '',
      secret_storage_backend: 'local_aead',
    };
    const staleStatus: SecretStatus = {
      ...freshStatus,
      has_pushplus_token: false,
      pushplus_token_masked: '',
    };

    const getSecretStatusSpy = vi
      .fn()
      .mockImplementationOnce(() => firstStatus.promise)
      .mockResolvedValueOnce(freshStatus)
      .mockResolvedValueOnce(freshStatus);
    const saveSecretSpy = vi.fn().mockResolvedValue(undefined);

    const coalesced = createCoalescedBridge({
      ...defaultBridge,
      getSecretStatus: getSecretStatusSpy,
      saveSecret: saveSecretSpy,
    });

    // 1. In-flight getSecretStatus coalesces before saveSecret, then saveSecret invalidates it
    const p1 = coalesced.getSecretStatus();
    const p2 = coalesced.getSecretStatus();
    expect(p1).toBe(p2);
    expect(getSecretStatusSpy).toHaveBeenCalledTimes(1);

    const savePromise = coalesced.saveSecret('pushplus_token', 'pp_new_secret_9999');
    const p3 = coalesced.getSecretStatus();
    expect(p3).not.toBe(p1);
    expect(getSecretStatusSpy).toHaveBeenCalledTimes(2);
    expect(await p3).toEqual(freshStatus);

    firstStatus.resolve(staleStatus);
    expect(await p1).toEqual(staleStatus);
    await savePromise;

    // 2. invalidateCoalescedBridge also clears inflightSecretStatus
    const pendingThird = createDeferred<SecretStatus>();
    getSecretStatusSpy.mockImplementationOnce(() => pendingThird.promise);
    const p4 = coalesced.getSecretStatus();
    invalidateCoalescedBridge(coalesced);
    const p5 = coalesced.getSecretStatus();
    expect(p5).not.toBe(p4);
    pendingThird.resolve(staleStatus);
    await p4;
    await p5;
  }, 15000);
});
