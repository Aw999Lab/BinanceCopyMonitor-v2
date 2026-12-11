import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import squareCssRaw from './square/square.css?raw';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type {
  BcmBridge,
  SquarePost,
  TraderFullSnapshot,
  WatchedSquareCreatorRecord,
  WatchedTraderRecord,
} from '../bridge/types';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { PersonalComparePanel } from './futures/PersonalComparePanel';
import { SquareView } from './square/SquareView';
import { AutoStrategyView } from './strategy/AutoStrategyView';
import { SignalToast } from '../windows/alert-overlay/SignalToast';

function makeSnapshot(
  portfolioId: string,
  nickname: string,
  override: Partial<TraderFullSnapshot> = {},
): TraderFullSnapshot {
  return {
    portfolio_id: portfolioId,
    nickname,
    avatar_url: null,
    status: 'Active',
    position_show: true,
    time_range: '30D',
    current_copy_count: 100,
    max_copy_count: 500,
    total_copy_count: 1200,
    close_lead_count: 2,
    aum_usdt: 250_000,
    copy_aum_usdt: 180_000,
    margin_balance_usdt: 60_000,
    copier_pnl_usdt: 22_000,
    profit_sharing_rate: 10,
    min_copy_usdt: 100,
    roi_30d: 88.4,
    pnl_30d: 42_000,
    mdd_30d: 11.2,
    win_rate_30d: 71.5,
    sharp_ratio: 2.15,
    win_orders: 30,
    total_orders: 42,
    tags: [],
    roi_curve: [
      { timestamp_ms: 1_796_000_000_000, value: 10 },
      { timestamp_ms: 1_796_100_000_000, value: 88.4 },
    ],
    coin_preferences: [{ asset: 'BTC', ratio_pct: 100 }],
    leverage_summary: {
      static_wallet_usdt: 60_000,
      dynamic_equity_usdt: 60_000,
      total_notional_usdt: 270_000,
      total_unrealized_pnl_usdt: 0,
      nominal_leverage: 4.5,
      effective_leverage: 4.5,
    },
    positions: [],
    timeline: [],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: Date.now(),
    ...override,
  };
}

function makeTestBridge(overrides: Partial<BcmBridge> = {}): BcmBridge {
  return {
    ...defaultBridge,
    getSettings: vi.fn().mockResolvedValue({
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
    }),
    getRuntimeProfile: vi.fn().mockResolvedValue({
      profile: null,
      sandbox: false,
      has_alert_overlay: false,
      app_version: '0.5.31',
      db_degraded: false,
    }),
    getEndpointHealth: vi.fn().mockResolvedValue([]),
    probeEndpoints: vi.fn().mockResolvedValue([]),
    getInitialTicks: vi.fn().mockResolvedValue([]),
    onTickerBatch: vi.fn().mockResolvedValue(() => {}),
    subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
    getCachedCopyLobby: vi.fn().mockResolvedValue(null),
    queryCopyLobby: vi.fn().mockResolvedValue({ total: 0, items: [] }),
    listWatchedTraders: vi.fn().mockResolvedValue([]),
    getCachedTraderSnapshots: vi.fn().mockResolvedValue([]),
    listAlerts: vi.fn().mockResolvedValue([]),
    listElfAnomalies: vi.fn().mockResolvedValue([]),
    listPriceAlertRules: vi.fn().mockResolvedValue([]),
    listWatchedSquareCreators: vi.fn().mockResolvedValue([]),
    listSquareBookmarks: vi.fn().mockResolvedValue([]),
    listCachedSquarePosts: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

describe('Issue #563 UI stacking, truncation tooltips, and SVG close icon', () => {
  it('renders crisp SVG close button in SignalToast above square lightbox z-index', () => {
    const lightboxMatch = squareCssRaw.match(/\.sq-lightbox-backdrop\s*\{[^}]*z-index:\s*(\d+);/s);
    expect(lightboxMatch).not.toBeNull();
    const lightboxZ = Number(lightboxMatch![1]);

    const { container } = render(
      <SignalToast
        event={{
          id: 'ev-1',
          category: 'TraderAction',
          severity: 'Important',
          cooldown_key: 'k',
          title: '测试弹窗',
          summary: '测试摘要',
          symbol: 'BTCUSDT',
          timestamp_ms: 1796425200000,
        }}
        onDismiss={vi.fn()}
      />,
    );

    const toast = container.querySelector('.bn-signal-toast') as HTMLElement;
    expect(Number(toast.style.zIndex || 0)).toBeGreaterThan(lightboxZ);

    const closeBtn = screen.getByRole('button', { name: '关闭提醒' });
    expect(closeBtn.querySelector('svg')).not.toBeNull();
    expect(closeBtn.textContent?.trim()).toBe('');
  });

  it('adds title tooltips to orderbook/trade rows, benchmark select, and truncates long nicknames safely', async () => {
    const user = userEvent.setup();
    const longNickname = '超级无敌长名称的合约带单大师_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789';
    const settings = await defaultBridge.getSettings();
    const initialTicks = await defaultBridge.getInitialTicks();
    const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
    const snap = makeSnapshot('pid-long', longNickname, {
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: 1.25,
          entry_price: 95000,
          mark_price: 96000,
          unrealized_pnl: 1250,
          roe_pct: 12.5,
          leverage: 10,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
    });
    const watched: WatchedTraderRecord[] = [
      {
        portfolio_id: 'pid-long',
        nickname: longNickname,
        avatar_url: null,
        tier: 'VipSubSecond',
        alerts_enabled: true,
        phone_call_enabled: false,
        added_at_ms: 1_796_000_000_000,
      },
    ];
    const baseMarket = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
    const bridge = makeTestBridge({
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
        ...baseMarket,
        symbol: 'BTCUSDT',
        depth: {
          symbol: 'BTCUSDT',
          asks: [{ price: 96123.4, qty: 12.345 }],
          bids: [{ price: 96120.1, qty: 23.456 }],
          updated_at_ms: Date.now(),
        },
        recent_trades: [
          {
            id: 1,
            symbol: 'BTCUSDT',
            price: 96121.5,
            qty: 0.789,
            is_buyer_maker: false,
            timestamp_ms: 1796425200000,
          },
        ],
      }),
    });

    const { container, unmount } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={tickMap}
        alertHistory={[]}
        watchedTraders={watched}
        traderSnapshots={{ 'pid-long': snap }}
        benchmarkTraderId="pid-long"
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

    await waitFor(() => {
      expect(container.querySelectorAll('.ob-row:not(.ob-head-row)').length).toBeGreaterThanOrEqual(2);
    });

    const firstObRow = container.querySelector('.ob-row:not(.ob-head-row)') as HTMLElement;
    const obSpans = Array.from(firstObRow.querySelectorAll('span')).filter((s) => s.textContent?.trim());
    expect(obSpans).toHaveLength(3);
    for (const sp of obSpans) {
      expect(sp.getAttribute('title')).toBe(sp.textContent?.trim());
    }

    // Switch to trades tab and check .ob-trade-row titles
    await user.click(screen.getByRole('tab', { name: '最新成交' }));
    const tradeRows = Array.from(container.querySelectorAll('.ob-trade-row')).slice(1);
    expect(tradeRows.length).toBeGreaterThan(0);
    for (const sp of Array.from(tradeRows[0].querySelectorAll('span'))) {
      expect(sp.getAttribute('title')).toBeTruthy();
    }

    const benchSelect = screen.getByLabelText('对标带单员');
    expect(benchSelect.getAttribute('title')).toContain(longNickname);

    const posNickBtn = screen.getByRole('button', { name: `切换至 BTCUSDT 并对标 ${longNickname}` });
    expect(posNickBtn.getAttribute('title')).toBe(longNickname);
    expect(posNickBtn.style.textOverflow).toBe('ellipsis');
    expect((posNickBtn.closest('td') as HTMLElement).style.maxWidth).toBeTruthy();
    unmount();

    // CopyTradingView watched table nickname truncation + title
    render(
      <CopyTradingView
        bridge={bridge}
        watched={watched}
        cachedSnapshots={{ 'pid-long': snap }}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('tab', { name: /我的监控/ }));
    const ctLinkBtn = await screen.findByRole('button', { name: `${longNickname} →` });
    expect(ctLinkBtn.getAttribute('title')).toContain(longNickname);
    expect((ctLinkBtn.closest('td') as HTMLElement).style.maxWidth).toBeTruthy();
  }, 15_000);

  it('truncates long Square creator filter pills and attaches titles to sidebar truncated items', async () => {
    const longCreatorName = '非常长的广场创作者昵称_ABCDEFGHIJKLMNOPQRSTUVWXYZ_123456';
    const creator: WatchedSquareCreatorRecord = {
      author_id: 'uid-long',
      username: 'super_long_square_username_handle_999',
      author_name: longCreatorName,
      avatar_url: null,
      alerts_enabled: true,
      phone_call_enabled: false,
      last_seen_post_id: null,
      last_seen_post_ts: 1796425200000,
      added_at_ms: 1796425000000,
    };
    const post: SquarePost = {
      id: 'post-1',
      card_type: 'BUZZ',
      is_long_article: false,
      author_id: 'uid-long',
      username: 'super_long_square_username_handle_999',
      author_name: longCreatorName,
      author_avatar: null,
      author_verified: true,
      author_verification_type: 1,
      published_at_sec: 1796425200,
      title: '广场长昵称测试贴',
      body: '测试正文内容 BTC',
      coin_tags: [
        { code: 'BTC', futures_symbol: 'BTCUSDT', price: null, price_change_pct: null, logo_url: null },
      ],
      hashtags: [],
      futures_share: null,
      quote_post: null,
      images: [],
      like_count: 1,
      comment_count: 0,
      quote_count: 0,
      share_count: 0,
      view_count: 10,
      web_link: 'https://www.binance.com/zh-CN/square/post/1',
    };
    const bridge = makeTestBridge({
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: [post],
        has_more: false,
        fetched_at_ms: Date.now(),
      }),
      listCachedSquarePosts: vi.fn().mockResolvedValue([post]),
    });

    render(
      <SquareView
        bridge={bridge}
        watchedCreators={[creator]}
        bookmarks={[]}
        cachedPosts={[post]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
        initialContext={{ leftTab: 'watched' }}
      />,
    );

    const filterPill = await screen.findByRole('button', { name: longCreatorName });
    expect(filterPill.getAttribute('title')).toBe(longCreatorName);
    expect(filterPill.style.textOverflow).toBe('ellipsis');
    expect(filterPill.style.maxWidth).toBeTruthy();

    const titledAuthorNodes = document.querySelectorAll(`[title="${longCreatorName}"]`);
    expect(titledAuthorNodes.length).toBeGreaterThanOrEqual(2);
    expect(document.querySelector('[title="@super_long_square_username_handle_999"]')).not.toBeNull();
  }, 15_000);
});

describe('Issue #569 error recovery actions, multi-error visibility & startup hydration', () => {
  it('adds retry & network buttons to CopyTradingView detail error and period-switch banner', async () => {
    const user = userEvent.setup();
    const onOpenNetworkSettings = vi.fn();
    const snap = makeSnapshot('5108371059752839168', '测试带单员');
    const getTraderSnapshot = vi
      .fn()
      .mockRejectedValueOnce(new Error('All endpoints failed'))
      .mockResolvedValueOnce(snap)
      .mockRejectedValueOnce(new Error('All endpoints failed'))
      .mockResolvedValueOnce({ ...snap, time_range: '7D' });

    const bridge = makeTestBridge({
      queryCopyLobby: vi.fn().mockResolvedValue({
        total: 1,
        items: [
          {
            portfolio_id: '5108371059752839168',
            nickname: '测试带单员',
            avatar_url: null,
            current_copy_count: 100,
            max_copy_count: 500,
            roi: 88.4,
            pnl: 42_000,
            aum: 250_000,
            mdd: 11.2,
            win_rate: 71.5,
            sharp_ratio: 2.15,
            tags: [],
            sparkline: [],
          },
        ],
      }),
      getTraderSnapshot,
    });

    function CopyTradingHarness() {
      const [snaps, setSnaps] = useState<Record<string, TraderFullSnapshot>>({});
      return (
        <CopyTradingView
          bridge={bridge}
          watched={[]}
          cachedSnapshots={snaps}
          onRefreshWatched={vi.fn()}
          onCacheSnapshot={(s) => setSnaps((prev) => ({ ...prev, [s.portfolio_id]: s }))}
          onSelectTraderForFutures={vi.fn()}
          onOpenNetworkSettings={onOpenNetworkSettings}
        />
      );
    }

    render(<CopyTradingHarness />);

    const detailBtn = await screen.findByRole('button', { name: '穿透详情 测试带单员' });
    await user.click(detailBtn);

    const alertBox = await screen.findByRole('alert');
    expect(alertBox).toHaveTextContent('获取带单主页失败');
    await user.click(within(alertBox).getByRole('button', { name: '打开免梯网络' }));
    expect(onOpenNetworkSettings).toHaveBeenCalledTimes(1);

    await user.click(within(alertBox).getByRole('button', { name: '重试加载' }));
    expect(await screen.findByText('测试带单员')).toBeInTheDocument();

    // Trigger period switch failure and verify 重试刷新 retries the failed target range ('7D')
    await user.selectOptions(screen.getByLabelText('统计周期'), '7D');
    const periodAlert = await screen.findByRole('alert');
    expect(periodAlert).toHaveTextContent('切换周期刷新失败');
    expect(within(periodAlert).getByRole('button', { name: '打开免梯网络' })).toBeInTheDocument();

    const retryPeriodBtn = within(periodAlert).getByRole('button', { name: '重试刷新' });
    await user.click(retryPeriodBtn);
    await waitFor(() => {
      expect(getTraderSnapshot).toHaveBeenLastCalledWith('5108371059752839168', '7D');
      expect(screen.queryByText(/切换周期刷新失败/)).not.toBeInTheDocument();
    });
  }, 15_000);

  it('adds retry & network buttons to SquareView comment error and PersonalComparePanel compareError', async () => {
    const user = userEvent.setup();
    const onOpenNetworkSettings = vi.fn();
    const onRunPersonalComparison = vi.fn();
    const onOpenDrawer = vi.fn();

    const { unmount } = render(
      <PersonalComparePanel
        personalReadonlyApiEnabled={true}
        comparisonReport={null}
        compareError="拉取个人持仓失败：network timeout"
        comparingPersonal={false}
        hasTargetComparePid={true}
        activeBenchNickname="带单员甲"
        copyRatio={1}
        onRunPersonalComparison={onRunPersonalComparison}
        onChangeSymbol={vi.fn()}
        onOpenDrawer={onOpenDrawer}
      />,
    );

    const panelAlert = screen.getByRole('alert');
    await user.click(within(panelAlert).getByRole('button', { name: '重试' }));
    expect(onRunPersonalComparison).toHaveBeenCalledTimes(1);
    await user.click(within(panelAlert).getByRole('button', { name: '打开免梯网络' }));
    expect(onOpenDrawer).toHaveBeenCalledWith('network');
    unmount();

    const post: SquarePost = {
      id: 'post-cmt-err',
      card_type: 'BUZZ',
      is_long_article: false,
      author_id: 'uid-1',
      username: 'user1',
      author_name: '创作者甲',
      author_avatar: null,
      author_verified: false,
      author_verification_type: 0,
      published_at_sec: 1796425200,
      title: '评论重试测试贴',
      body: '正文内容',
      coin_tags: [],
      hashtags: [],
      futures_share: null,
      quote_post: null,
      images: [],
      like_count: 1,
      comment_count: 3,
      quote_count: 0,
      share_count: 0,
      view_count: 10,
      web_link: 'https://www.binance.com/zh-CN/square/post/2',
    };
    const getSquareComments = vi
      .fn()
      .mockRejectedValueOnce(new Error('All endpoints failed'))
      .mockResolvedValueOnce({
        post_id: post.id,
        comments: [],
        has_more: false,
        page_index: 1,
      });
    const bridge = makeTestBridge({
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: [post],
        has_more: false,
        fetched_at_ms: Date.now(),
      }),
      getSquareComments,
    });

    render(
      <SquareView
        bridge={bridge}
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[post]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
        onOpenNetworkSettings={onOpenNetworkSettings}
      />,
    );

    await user.click(await screen.findByText('评论重试测试贴'));
    const cmtAlert = await screen.findByRole('alert');
    expect(cmtAlert).toHaveTextContent('拉取公开评论失败');
    await user.click(within(cmtAlert).getByRole('button', { name: '打开免梯网络' }));
    expect(onOpenNetworkSettings).toHaveBeenCalledTimes(1);
    await user.click(within(cmtAlert).getByRole('button', { name: '重试' }));
    expect(getSquareComments).toHaveBeenCalledTimes(2);
  }, 15_000);

  it('displays both chartError and activeDerivError simultaneously in FuturesWorkspaceView and omits network CTA on AutoStrategyView local validation errors', async () => {
    const user = userEvent.setup();
    const settings = await defaultBridge.getSettings();
    const initialTicks = await defaultBridge.getInitialTicks();
    const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
    const bridge = makeTestBridge({
      getFuturesMarketSnapshot: vi.fn().mockRejectedValue(new Error('All endpoints failed')),
      getDerivativesOverview: vi.fn().mockRejectedValue(new Error('All endpoints failed')),
      compareStrategyPresets: vi.fn().mockRejectedValue(new Error('All endpoints failed')),
    });

    const { unmount } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="ETHUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={tickMap}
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
      const alerts = screen.getAllByRole('alert');
      const combined = alerts.map((a) => a.textContent ?? '').join('\n');
      expect(combined).toContain('K 线与盘口拉取失败');
      expect(combined).toContain('衍生品资金费率/OI 刷新失败');
    });
    unmount();

    render(<AutoStrategyView bridge={bridge} onOpenNetworkSettings={vi.fn()} />);
    const symbolsInput = await screen.findByLabelText(/托管标的/);
    await user.clear(symbolsInput);
    await user.click(screen.getByRole('button', { name: '仅保存配置 / 停止托管' }));

    const localAlert = await screen.findByRole('alert');
    expect(localAlert).toHaveTextContent('托管标的不能为空');
    expect(within(localAlert).queryByRole('button', { name: '打开免梯网络' })).not.toBeInTheDocument();

    // Network backtest error still exposes 打开免梯网络
    await user.click(screen.getByRole('button', { name: '拉取币安实盘 K 线并对比 6 套策略' }));
    const netAlert = await screen.findByRole('alert');
    expect(netAlert).toHaveTextContent('全部币安节点均不可用');
    expect(within(netAlert).getByRole('button', { name: '打开免梯网络' })).toBeInTheDocument();
  }, 15_000);

  it('surfaces startup hydration failures for square/anomaly lists and surfaces handleEnablePopup failures (#569)', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const bridge = makeTestBridge({
      getSettings: vi.fn().mockResolvedValue({ ...baseSettings, popup_enabled: false }),
      saveSettings: vi.fn().mockRejectedValue(new Error('sqlite write failed')),
      getAnomalyRuleConfig: vi.fn().mockRejectedValue(new Error('cfg read err')),
      listWatchedSquareCreators: vi.fn().mockRejectedValue(new Error('creators read err')),
      listSquareBookmarks: vi.fn().mockRejectedValue(new Error('bookmarks read err')),
    });

    render(<App bridge={bridge} />);

    const startupBanner = await screen.findByTestId('startup-recovery-banner');
    await waitFor(() => {
      expect(startupBanner).toHaveTextContent('异动阈值配置');
      expect(startupBanner).toHaveTextContent('广场关注博主');
      expect(startupBanner).toHaveTextContent('广场帖子收藏');
    });

    // Navigate to 数据与异动 -> 电话预警与异动阈值 and click 一键开启桌面弹窗 -> failure must surface UI alert
    await user.click(screen.getByRole('button', { name: '数据与异动' }));
    await user.click(await screen.findByRole('tab', { name: /电话预警与异动阈值/ }));
    const enableBtn = await screen.findByRole('button', { name: '一键开启桌面弹窗' });
    await user.click(enableBtn);

    await waitFor(() => {
      const alerts = screen.getAllByRole('alert');
      expect(alerts.some((a) => (a.textContent ?? '').includes('开启桌面信号弹窗失败'))).toBe(true);
    });
  }, 15_000);
});
