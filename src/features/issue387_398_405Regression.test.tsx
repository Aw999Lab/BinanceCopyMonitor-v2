import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import tokensCss from '../design-system/tokens.css?raw';
import type {
  BcmBridge,
  LobbyPage,
  LobbyTraderCard,
  SquareComment,
  SquarePost,
  TraderFullSnapshot,
  TraderPositionsDelta,
  WatchedTraderRecord,
} from '../bridge/types';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { NotificationAndNetDrawer } from './settings/NotificationAndNetDrawer';
import { SquareView } from './square/SquareView';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeLobbyCard(id: string, nickname: string): LobbyTraderCard {
  return {
    portfolio_id: id,
    nickname,
    avatar_url: null,
    current_copy_count: 100,
    max_copy_count: 500,
    roi: 42.5,
    pnl: 15_000,
    aum: 250_000,
    mdd: 8.5,
    win_rate: 65,
    sharp_ratio: 1.9,
    tags: [],
    sparkline: [],
  };
}

function makeSnap(
  id: string,
  nickname: string,
  opts: { effectiveLeverage?: number; hasPos?: boolean } = {},
): TraderFullSnapshot {
  const effLev = opts.effectiveLeverage ?? 0;
  return {
    portfolio_id: id,
    nickname,
    avatar_url: null,
    status: 'Active',
    position_show: false,
    time_range: '30D',
    current_copy_count: 120,
    max_copy_count: 500,
    total_copy_count: 200,
    close_lead_count: 10,
    aum_usdt: 300_000,
    copy_aum_usdt: 150_000,
    margin_balance_usdt: 10_000,
    copier_pnl_usdt: 5_000,
    profit_sharing_rate: 10,
    min_copy_usdt: 10,
    roi_30d: 25,
    pnl_30d: 2_500,
    mdd_30d: 6.0,
    win_rate_30d: 60,
    sharp_ratio: 1.5,
    win_orders: 12,
    total_orders: 20,
    tags: [],
    roi_curve: [],
    coin_preferences: [],
    leverage_summary: {
      static_wallet_usdt: 10_000,
      dynamic_equity_usdt: 10_000,
      total_notional_usdt: effLev * 10_000,
      total_unrealized_pnl_usdt: 0,
      nominal_leverage: effLev,
      effective_leverage: effLev,
    },
    positions: opts.hasPos
      ? [
          {
            symbol: 'BTCUSDT',
            side: 'Long',
            qty: 0.1,
            entry_price: 90_000,
            mark_price: 95_000,
            unrealized_pnl: 500,
            roe_pct: 55,
            leverage: 10,
            leverage_inferred: false,
            is_hidden_penetrated: false,
          },
        ]
      : [],
    timeline: [],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: 1796425200000,
  };
}

function makeSquarePost(id: string, authorName = '测试作者'): SquarePost {
  return {
    id,
    card_type: 'BUZZ_SHORT',
    is_long_article: false,
    title: `LONG_UNBROKEN_TITLE_${'X'.repeat(60)}`,
    body: `帖子正文 ${id}`,
    author_id: `author_${id}`,
    username: `user_${id}`,
    author_name: authorName,
    author_avatar: null,
    author_verified: false,
    author_verification_type: 0,
    hashtags: [],
    published_at_sec: 1796425000,
    view_count: 100,
    like_count: 10,
    comment_count: 2,
    share_count: 1,
    quote_count: 0,
    images: [],
    coin_tags: [],
    web_link: `https://www.binance.com/zh-CN/square/post/${id}`,
    quote_post: null,
    futures_share: null,
  };
}

describe('Issues #387, #398, #405 regression suite', () => {
  it('(#387) resets loadingMoreLobby on refresh, stops 0-new-item pagination loops, preserves cards on refresh error, and serializes inline update vs unwatch', async () => {
    const user = userEvent.setup();
    const p1Cards = [makeLobbyCard('pid_1', '带单员1'), makeLobbyCard('pid_2', '带单员2')];
    const page2Deferred = createDeferred<LobbyPage>();
    const refreshDeferred = createDeferred<LobbyPage>();
    let lobbyMode: 'initial' | 'refresh_fail' | 'empty_loop' = 'initial';

    const onCacheLobby = vi.fn();
    const onRefreshWatched = vi.fn();
    const inlineUpdateDeferred = createDeferred<WatchedTraderRecord[]>();

    const watched: WatchedTraderRecord[] = [
      {
        portfolio_id: 'pid_1',
        nickname: '带单员1',
        avatar_url: null,
        tier: 'StandardSilent',
        alerts_enabled: true,
        phone_call_enabled: false,
        added_at_ms: 1796425000000,
      },
    ];

    const bridge: BcmBridge = {
      ...defaultBridge,
      getCachedCopyLobby: vi.fn().mockResolvedValue(null),
      queryCopyLobby: vi.fn().mockImplementation(async (q, force) => {
        if (force && lobbyMode === 'refresh_fail') {
          return refreshDeferred.promise;
        }
        if (q.page_number === 1) {
          return { total: 50, items: p1Cards };
        }
        if (lobbyMode === 'empty_loop') {
          // Return only duplicate card already on page 1 despite total=50
          return { total: 50, items: [p1Cards[0]] };
        }
        return page2Deferred.promise;
      }),
      upsertWatchedTrader: vi.fn().mockImplementation(() => inlineUpdateDeferred.promise),
      removeWatchedTrader: vi.fn().mockResolvedValue([]),
      onPollerSyncStatus: vi.fn().mockResolvedValue(() => {}),
    };

    render(
      <CopyTradingView
        bridge={bridge}
        watched={watched}
        cachedSnapshots={{}}
        onCacheLobby={onCacheLobby}
        onRefreshWatched={onRefreshWatched}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );

    expect(await screen.findByText('带单员1')).toBeInTheDocument();

    // 1. Start loading page 2, then click refresh while page 2 is still in flight
    const loadMoreBtn = screen.getByRole('button', { name: /加载更多带单员/ });
    await user.click(loadMoreBtn);
    expect(screen.getByRole('button', { name: /加载更多中/ })).toBeDisabled();

    // Click refresh while page 2 is pending -> must reset loadingMoreLobby!
    lobbyMode = 'refresh_fail';
    await user.click(screen.getByRole('button', { name: /刷新榜单/ }));
    await act(async () => {
      refreshDeferred.reject(new Error('network timeout'));
    });

    // Existing cards must be preserved on transient refresh error, and error banner shown
    expect(await screen.findByText(/大厅加载异常/)).toBeInTheDocument();
    expect(screen.getByText('带单员1')).toBeInTheDocument();
    // Load more button must NOT be stuck disabled in 加载更多中...
    expect(screen.getByRole('button', { name: /加载更多带单员/ })).toBeEnabled();

    // Resolve stale page 2 after refresh invalidated reqSeq -> must be ignored
    await act(async () => {
      page2Deferred.resolve({ total: 50, items: [makeLobbyCard('pid_stale', '过期页面')] });
    });
    expect(screen.queryByText('过期页面')).not.toBeInTheDocument();

    // 2. Clicking load more when backend returns 0 new unique items must hide button and stop looping
    lobbyMode = 'empty_loop';
    await user.click(screen.getByRole('button', { name: /加载更多带单员/ }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /加载更多带单员/ })).not.toBeInTheDocument();
    });

    // 3. Inline update must disable quick unwatch for the same trader while in flight
    await user.click(screen.getByRole('tab', { name: /我的监控/ }));
    await user.click(screen.getByRole('button', { name: /观察池 \(15s\)/ }));
    const unwatchBtn = screen.getByRole('button', { name: /取消监控 带单员1/ });
    expect(unwatchBtn).toBeDisabled();

    await act(async () => {
      inlineUpdateDeferred.resolve([{ ...watched[0], tier: 'VipSubSecond' }]);
    });
  }, 15_000);

  it('(#387) stops SquareView load-more loop when append yields 0 new items', async () => {
    const user = userEvent.setup();
    const p1 = makeSquarePost('sq_1');
    const c1: SquareComment = {
      comment_id: 'cmt_1',
      post_id: 'sq_1',
      square_uid: 'sq_uid_1',
      username: 'user_cmt_1',
      nickname: 'VERY_LONG_UNBROKEN_NICKNAME_TEST',
      avatar_url: null,
      verified_type: 0,
      is_author: false,
      is_pinned: false,
      is_ai_reply: false,
      comment: '第一条评论',
      comment_time_label: '1分钟前',
      comment_timestamp_ms: 1796425100000,
      like_count: 1,
      reply_count: 0,
      parent_comment_id: null,
      parent_display_name: null,
    };

    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed: vi.fn().mockImplementation(async (q) => ({
        posts: [p1],
        has_more: true,
        resolved_page_index: q.page_index,
        fetched_at_ms: 1796425200000,
      })),
      getSquareComments: vi.fn().mockResolvedValue({
        comments: [c1],
        has_more: true,
        page_index: 1,
      }),
      listWatchedSquareCreators: vi.fn().mockResolvedValue([]),
      listSquareBookmarks: vi.fn().mockResolvedValue([]),
      onPollerSyncStatus: vi.fn().mockResolvedValue(() => {}),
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
        onCachePosts={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    expect(await screen.findByText('帖子正文 sq_1')).toBeInTheDocument();
    const loadMoreFeedBtn = screen.getByRole('button', { name: '加载更多动态' });
    await user.click(loadMoreFeedBtn);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '加载更多动态' })).not.toBeInTheDocument();
    });
  }, 15_000);

  it('(#387) App preserves temporary unmonitored benchmark trader on unrelated watched refresh and hydrates missing delta snapshot', async () => {
    const user = userEvent.setup();
    const tempSnap = makeSnap('temp_pid', '临时对标', { effectiveLeverage: 2.0, hasPos: true });
    const watchedSnap = makeSnap('w_pid', '已监控A', { effectiveLeverage: 1.5, hasPos: true });
    const deltaSnap = makeSnap('w_new', '新监控B', { effectiveLeverage: 3.0, hasPos: true });

    let deltaCb: ((ev: TraderPositionsDelta) => void) | null = null;
    const getTraderSnapshot = vi.fn().mockImplementation(async (pid: string) => {
      if (pid === 'temp_pid') return tempSnap;
      if (pid === 'w_new') return deltaSnap;
      return watchedSnap;
    });

    const bridge: BcmBridge = {
      ...defaultBridge,
      listWatchedTraders: vi.fn().mockResolvedValue([
        {
          portfolio_id: 'w_pid',
          nickname: '已监控A',
          avatar_url: null,
          tier: 'StandardSilent',
          alerts_enabled: true,
          phone_call_enabled: false,
          added_at_ms: 1796425000000,
        },
      ]),
      getCachedTraderSnapshots: vi.fn().mockResolvedValue([watchedSnap]),
      queryCopyLobby: vi.fn().mockResolvedValue({
        total: 2,
        items: [
          makeLobbyCard('temp_pid', '临时对标'),
          makeLobbyCard('other_pid', '其他带单员'),
        ],
      }),
      getTraderSnapshot,
      upsertWatchedTrader: vi.fn().mockResolvedValue([
        {
          portfolio_id: 'w_pid',
          nickname: '已监控A',
          avatar_url: null,
          tier: 'StandardSilent',
          alerts_enabled: true,
          phone_call_enabled: false,
          added_at_ms: 1796425000000,
        },
        {
          portfolio_id: 'w_new',
          nickname: '新监控B',
          avatar_url: null,
          tier: 'StandardSilent',
          alerts_enabled: true,
          phone_call_enabled: false,
          added_at_ms: 1796425100000,
        },
      ]),
      onTraderPositionsDelta: vi.fn().mockImplementation(async (cb) => {
        deltaCb = cb;
        return () => {};
      }),
    };

    render(<App bridge={bridge} />);

    // Trigger delta for uncached trader w_new -> must trigger getTraderSnapshot('w_new')
    await waitFor(() => expect(deltaCb).not.toBeNull());
    await act(async () => {
      deltaCb?.({
        portfolio_id: 'w_new',
        fetched_at_ms: 1796425300000,
        margin_balance_usdt: 10_000,
        leverage_summary: deltaSnap.leverage_summary,
        positions: deltaSnap.positions,
      });
    });
    await waitFor(() => {
      expect(getTraderSnapshot).toHaveBeenCalledWith('w_new', '30D');
    });

    // Navigate to CopyTrading -> open temp_pid -> jump to Futures chart
    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    expect(await screen.findByText('临时对标')).toBeInTheDocument();
    await user.click(screen.getByText('临时对标'));
    const jumpBtn = await screen.findByRole('button', { name: /在合约K线叠图与算仓查看/ });
    await user.click(jumpBtn);

    const benchSelect = (await screen.findByLabelText('对标带单员')) as HTMLSelectElement;
    expect(benchSelect.value).toBe('temp_pid');

    // Now simulate adding/refreshing watched trader elsewhere without removing temp_pid
    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    await user.click(screen.getByRole('button', { name: '加入监控 其他带单员' }));
    await user.click(screen.getByRole('button', { name: '合约' }));

    const benchSelectAfter = (await screen.findByLabelText('对标带单员')) as HTMLSelectElement;
    expect(benchSelectAfter.value).toBe('temp_pid');
  }, 15_000);

  it('(#398) narrow viewport CSS and flexWrap/overflowWrap guards prevent 360px overflow', async () => {
    const mobileBlock = tokensCss.slice(tokensCss.indexOf('@media (max-width: 767px)'));
    expect(mobileBlock).toMatch(/\.futures-workspace\s*\{[^}]*minmax\(0,\s*1fr\)/);

    const settings = await defaultBridge.getSettings();
    const { container } = render(
      <AnomalyRadarView
        bridge={defaultBridge}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        elfItems={[]}
        rules={[]}
        ruleConfig={{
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
        }}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
      />,
    );
    const subTablist = container.querySelector('[aria-label="数据与异动视图切换"]') as HTMLElement;
    expect(subTablist.style.flexWrap).toBe('wrap');

    const drawerBridge: BcmBridge = {
      ...defaultBridge,
      getSecretStatus: vi.fn().mockResolvedValue({
        has_feishu_webhook: false,
        has_pushplus_token: false,
        has_wxpusher_app_token: false,
        has_wxpusher_uid: false,
        has_miaotixing_id: false,
        has_coinglass_api_key: true,
        has_binance_readonly_api_key: false,
        has_binance_readonly_api_secret: false,
        has_binance_testnet_api_key: false,
        has_binance_testnet_api_secret: false,
        has_ai_filter_api_key: false,
        feishu_webhook_masked: '<empty>',
        pushplus_token_masked: '<empty>',
        wxpusher_app_token_masked: '<empty>',
        wxpusher_uid_masked: '<empty>',
        miaotixing_id_masked: '<empty>',
        coinglass_api_key_masked: 'cg_****12',
        binance_readonly_api_key_masked: '<empty>',
        binance_readonly_api_secret_masked: '<empty>',
        binance_testnet_api_key_masked: '<empty>',
        binance_testnet_api_secret_masked: '<empty>',
        ai_filter_api_key_masked: '<empty>',
        secret_storage_backend: 'test',
      }),
    };

    const { container: drawerContainer } = render(
      <NotificationAndNetDrawer
        open
        bridge={drawerBridge}
        initialTab="notify"
        settings={settings}
        onClose={vi.fn()}
        onSaveSettings={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    await screen.findByRole('button', { name: '清除 CoinGlass Key' });
    const cgInput = drawerContainer.querySelector('input[aria-label="CoinGlass API Key"]');
    const cgRow = cgInput?.parentElement?.parentElement as HTMLElement;
    expect(cgRow.style.flexWrap).toBe('wrap');
  }, 15_000);

  it('(#405) deduplicates empty-account warning card in Futures copy sizer when trader effective leverage is 0.00x', async () => {
    const settings = await defaultBridge.getSettings();
    const emptySnap = makeSnap('empty_trader', 'Btc星辰', { effectiveLeverage: 0, hasPos: false });
    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
        symbol: 'BTCUSDT',
        interval: '15m',
        spec: {
          symbol: 'BTCUSDT',
          base_asset: 'BTC',
          quote_asset: 'USDT',
          price_precision: 1,
          quantity_precision: 3,
          step_size: 0.001,
          min_notional: 5,
        },
        bars: [],
        klines: [],
        depth: { symbol: 'BTCUSDT', bids: [], asks: [], updated_at_ms: 1796425200000 },
        recent_trades: [],
        mark_price: 95_000,
        index_price: 95_000,
        last_price: 95_000,
        price_change_pct_24h: 1.0,
        high_24h: 96_000,
        low_24h: 94_000,
        quote_volume_24h: 1_000_000_000,
        funding_rate: 0.0001,
        next_funding_time_ms: 1796428800000,
      }),
      getDerivativesOverview: vi.fn().mockResolvedValue(null),
      getFuturesWsStatus: vi.fn().mockResolvedValue({
        symbol: 'BTCUSDT',
        connected: true,
        reconnecting: false,
        attempt: 0,
        last_event_ms: 1796425200000,
        last_error: null,
        via_proxy: false,
      }),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{
          BTCUSDT: {
            symbol: 'BTCUSDT',
            last_price: 95_000,
            open_price: 94_000,
            high_price: 96_000,
            low_price: 93_500,
            quote_volume: 1_000_000_000,
            event_time_ms: 1796425200000,
          },
        }}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{ empty_trader: emptySnap }}
        benchmarkTraderId="empty_trader"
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

    const warnings = await screen.findAllByText(/暂不建议跟随开仓/);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].textContent).toContain('对标带单员当前空仓（有效杠杆 0.00x），暂不建议跟随开仓');
  });
});
