import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import tokensCssRaw from '../design-system/tokens.css?raw';
import copyTradingCssRaw from './copy-trading/copyTrading.css?raw';
import strategyCssRaw from './strategy/strategy.css?raw';
import autoStrategyTsxRaw from './strategy/AutoStrategyView.tsx?raw';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type {
  AnomalyRuleConfig,
  BcmBridge,
  DerivativesOverview,
  LobbyTraderCard,
  MemeRadarDashboardState,
  SquarePost,
  TraderFullSnapshot,
  WatchedTraderRecord,
} from '../bridge/types';
import { HelpTip } from '../design-system/HelpTip';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { LeadTraderDetailView } from './copy-trading/LeadTraderDetailView';
import { SquareView } from './square/SquareView';
import { MemeRadarTab } from './strategy/MemeRadarTab';
import { SignalToast } from '../windows/alert-overlay/SignalToast';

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

function makeLobbyCard(portfolioId: string, nickname: string): LobbyTraderCard {
  return {
    portfolio_id: portfolioId,
    nickname,
    avatar_url: null,
    current_copy_count: 100,
    max_copy_count: 500,
    roi: 88.4,
    pnl: 42_000,
    aum: 250_000,
    mdd: 11.2,
    win_rate: 71.5,
    sharp_ratio: 2.15,
    tags: ['HighFrequency'],
    sparkline: [
      { timestamp_ms: 1_796_000_000_000, value: 10 },
      { timestamp_ms: 1_796_100_000_000, value: 88.4 },
    ],
  };
}

function makeSnapshot(portfolioId: string, override: Partial<TraderFullSnapshot> = {}): TraderFullSnapshot {
  return {
    portfolio_id: portfolioId,
    nickname: '测试带单员',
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
    getSecretStatus: vi.fn().mockResolvedValue({
      feishu_webhook_masked: null,
      pushplus_token_masked: null,
      wxpusher_app_token_masked: null,
      wxpusher_uid_masked: null,
      miaotixing_id_masked: null,
      ntfy_topic_url_masked: null,
      coinglass_api_key_masked: null,
      binance_readonly_api_key_masked: null,
      binance_readonly_api_secret_masked: null,
      binance_testnet_api_key_masked: null,
      binance_testnet_api_secret_masked: null,
      ai_filter_api_key_masked: null,
      secret_storage_backend: 'dpapi',
      undecryptable_keys: [],
    }),
    getCachedCopyLobby: vi.fn().mockResolvedValue(null),
    queryCopyLobby: vi.fn().mockResolvedValue({
      total: 1,
      items: [makeLobbyCard('5108371059752839168', '测试带单员')],
    }),
    getTraderSnapshot: vi.fn().mockResolvedValue(makeSnapshot('5108371059752839168')),
    listWatchedTraders: vi.fn().mockResolvedValue([]),
    upsertWatchedTrader: vi.fn().mockImplementation(async (rec: WatchedTraderRecord) => [rec]),
    removeWatchedTrader: vi.fn().mockResolvedValue([]),
    listAlerts: vi.fn().mockResolvedValue([]),
    getAnomalyRuleConfig: vi.fn().mockResolvedValue(DEFAULT_RULE_CONFIG),
    listPriceAlertRules: vi.fn().mockResolvedValue([]),
    getDerivativesOverview: vi.fn().mockResolvedValue({
      symbol: 'BTCUSDT',
      period: '5m',
      mark_price: 96000,
      index_price: 96005,
      funding_rate_pct: 0.01,
      funding_interval_hours: 8,
      annualized_pct: 10.95,
      next_funding_time_ms: Date.now() + 3_600_000,
      current_oi_usdt: 5_000_000_000,
      oi_change_5m_pct: 0.5,
      oi_change_1h_pct: 1.2,
      top_trader_long_pct: 54,
      top_trader_short_pct: 46,
      top_trader_ls_ratio: 1.17,
      taker_buy_pct: 51,
      taker_sell_pct: 49,
      taker_bs_ratio: 1.04,
      liq_long_1h_usdt: 100_000,
      liq_short_1h_usdt: 80_000,
      oi_series: [],
      top_ls_series: [],
      taker_vol_series: [],
      liquidation_bands: [],
      funding_top_positive: [],
      funding_top_negative: [],
      recent_liquidations: [],
      coinglass_api_enhanced: false,
      fetched_at_ms: Date.now(),
    } satisfies DerivativesOverview),
    querySquareFeed: vi.fn().mockResolvedValue({ posts: [], has_more: false }),
    listWatchedSquareCreators: vi.fn().mockResolvedValue([]),
    listSquareBookmarks: vi.fn().mockResolvedValue([]),
    onAlertEvent: vi.fn().mockResolvedValue(() => {}),
    onTraderSnapshotUpdated: vi.fn().mockResolvedValue(() => {}),
    onTraderPositionsDelta: vi.fn().mockResolvedValue(() => {}),
    onElfAnomalyEvent: vi.fn().mockResolvedValue(() => {}),
    onLiquidationTick: vi.fn().mockResolvedValue(() => {}),
    onFuturesWsStatus: vi.fn().mockResolvedValue(() => {}),
    onAnomalyWsStatus: vi.fn().mockResolvedValue(() => {}),
    onSquareNewPost: vi.fn().mockResolvedValue(() => {}),
    ...overrides,
  };
}

describe('Issues #438, #449, #451 regressions', () => {
  it('(#438) keeps DualZoneRoiChart ResizeObserver attached across empty->loaded transitions and clears SignalToast above footer', async () => {
    const observedEls: Element[] = [];
    const origRO = globalThis.ResizeObserver;
    class MockRO {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        observedEls.push(el);
        Object.defineProperty(el, 'getBoundingClientRect', {
          configurable: true,
          value: () => ({ width: 326, height: 216, top: 0, left: 0, bottom: 216, right: 326 }),
        });
        this.cb(
          [{ target: el, contentRect: { width: 326, height: 216 } as DOMRectReadOnly } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      disconnect() {}
      unobserve() {}
    }
    globalThis.ResizeObserver = MockRO as unknown as typeof ResizeObserver;

    try {
      const emptySnap = makeSnapshot('5108371059752839168', { roi_curve: [] });
      const { rerender, container } = render(
        <LeadTraderDetailView
          snapshot={emptySnap}
          timeRange="30D"
          onChangeTimeRange={vi.fn()}
          watchedRecord={undefined}
          onUpsertWatch={vi.fn().mockResolvedValue(undefined)}
          onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
          onBack={vi.fn()}
          onJumpToFuturesChart={vi.fn()}
        />,
      );
      expect(screen.getByText('暂无历史曲线数据')).toBeInTheDocument();
      expect(observedEls.length).toBeGreaterThan(0);

      const loadedSnap = makeSnapshot('5108371059752839168');
      rerender(
        <LeadTraderDetailView
          snapshot={loadedSnap}
          timeRange="30D"
          onChangeTimeRange={vi.fn()}
          watchedRecord={undefined}
          onUpsertWatch={vi.fn().mockResolvedValue(undefined)}
          onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
          onBack={vi.fn()}
          onJumpToFuturesChart={vi.fn()}
        />,
      );

      await waitFor(() => {
        const roiSvg = container.querySelector('svg[viewBox="0 0 326 216"]');
        expect(roiSvg).toBeTruthy();
      });
    } finally {
      globalThis.ResizeObserver = origRO;
    }

    const { container: toastWrap } = render(
      <SignalToast
        event={{
          id: 't1',
          category: 'SystemTest',
          severity: 'Important',
          cooldown_key: 'k',
          title: '测试信号',
          summary: '摘要',
          symbol: 'BTCUSDT',
          timestamp_ms: 1796425200000,
        }}
      />,
    );
    const toastEl = toastWrap.querySelector('.bn-signal-toast') as HTMLElement;
    expect(toastEl.style.bottom).toBe('36px');
  });

  it('(#438) measures tall HelpTip height on 1280x720 and removes mobile .bn-net-col-host 140px truncation + unsafe 1fr tracks', async () => {
    const user = userEvent.setup();
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
    const origGetBCR = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.getAttribute('role') === 'tooltip') {
        return { top: 0, bottom: 165, left: 0, right: 250, width: 250, height: 165, x: 0, y: 0, toJSON: () => {} } as DOMRect;
      }
      if (this.tagName === 'BUTTON') {
        return { top: 540, bottom: 554, left: 200, right: 214, width: 14, height: 14, x: 200, y: 540, toJSON: () => {} } as DOMRect;
      }
      return origGetBCR.call(this);
    };

    try {
      render(<HelpTip label="长释义" text="这是一段非常长的解释文案，在 1280x720 高度下实测约 165px。" />);
      await user.click(screen.getByRole('button', { name: '解释：长释义' }));
      const pop = await screen.findByRole('tooltip');
      // 720 - 554 - 12 = 154px < 165px -> flips upward via bottom offset
      expect(pop.style.bottom).toBe(`${720 - 540 + 6}px`);
      expect(pop.style.top).toBe('');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGetBCR;
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
    }

    expect(tokensCssRaw).toMatch(/\.futures-workspace\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+260px\s+300px;/s);
    expect(tokensCssRaw).not.toMatch(/\.bn-net-col-host\s*\{\s*max-width:\s*140px;/s);

    expect(copyTradingCssRaw).toMatch(/\.ct-cards-grid\s*\{[^}]*repeat\(4,\s*minmax\(0,\s*1fr\)\)/s);
    expect(strategyCssRaw).toMatch(/\.as-portfolio-grid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);/s);

    expect(autoStrategyTsxRaw).toContain('minmax(min(100%, 220px), 1fr)');
  }, 15_000);

  it('(#449) unifies 1s watch phone semantics, adds 我的监控 K线/算仓 + two-step unwatch, adds HelpTips & USDT units', async () => {
    const user = userEvent.setup();
    const upsertWatchedTrader = vi.fn().mockImplementation(async (rec: WatchedTraderRecord) => [rec]);
    const removeWatchedTrader = vi.fn().mockResolvedValue([]);
    const onSelectTraderForFutures = vi.fn();
    const card = makeLobbyCard('5108371059752839168', '测试带单员');
    const bridge = makeTestBridge({
      queryCopyLobby: vi.fn().mockResolvedValue({ total: 1, items: [card] }),
      upsertWatchedTrader,
      removeWatchedTrader,
    });

    const watched: WatchedTraderRecord[] = [];
    const { rerender } = render(
      <CopyTradingView
        bridge={bridge}
        watched={watched}
        cachedSnapshots={{}}
        onRefreshWatched={(next) => {
          watched.splice(0, watched.length, ...next);
        }}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={onSelectTraderForFutures}
        voicePhoneEnabled={false}
      />,
    );

    // Card uses USDT instead of U, and provides HelpTips for 最大回撤 and 夏普比率
    expect(await screen.findByText(/净盈亏 \+42,000 USDT/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '解释：最大回撤' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '解释：夏普比率' })).toBeInTheDocument();

    // Join watch -> sticky watchFeedback -> upgrade 1s turns on phone_call_enabled: true
    await user.click(screen.getByRole('button', { name: '加入监控 测试带单员' }));
    const feedback = await screen.findByRole('status');
    expect(feedback.className).toContain('ct-watch-feedback');
    await user.click(screen.getByRole('button', { name: '升级 1s 重点监控' }));
    expect(upsertWatchedTrader).toHaveBeenLastCalledWith(
      expect.objectContaining({
        portfolio_id: '5108371059752839168',
        tier: 'VipSubSecond',
        phone_call_enabled: true,
      }),
    );

    rerender(
      <CopyTradingView
        bridge={bridge}
        watched={[
          {
            portfolio_id: '5108371059752839168',
            nickname: '测试带单员',
            avatar_url: null,
            tier: 'VipSubSecond',
            alerts_enabled: true,
            phone_call_enabled: true,
            added_at_ms: 1000,
          },
        ]}
        cachedSnapshots={{}}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={onSelectTraderForFutures}
        voicePhoneEnabled={false}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /我的监控 \(1\)/ }));
    await user.click(screen.getByRole('button', { name: '在合约 K 线算仓查看 测试带单员' }));
    expect(onSelectTraderForFutures).toHaveBeenCalledWith('5108371059752839168', undefined);

    // Two-step unwatch confirmation in 我的监控
    await user.click(screen.getByRole('button', { name: '取消监控 测试带单员' }));
    expect(removeWatchedTrader).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认移除 测试带单员' }));
    expect(removeWatchedTrader).toHaveBeenCalledWith('5108371059752839168');
  }, 15_000);

  it('(#449, #451) exposes mobile Square search & creator access, uses 只读浏览模式, and warns on malformed Portfolio URLs', async () => {
    const user = userEvent.setup();
    const queryCopyLobby = vi.fn().mockResolvedValue({
      total: 1,
      items: [makeLobbyCard('5108371059752839168', '测试带单员')],
    });
    const post: SquarePost = {
      id: '394922678479415',
      card_type: 'TEXT',
      is_long_article: false,
      title: '测试广场动态',
      body: 'BTC 突破关键阻力',
      author_id: 'UID_1',
      username: 'trader_one',
      author_name: '广场分析师',
      author_avatar: null,
      author_verified: false,
      author_verification_type: 0,
      published_at_sec: 1796425000,
      comment_count: 2,
      like_count: 10,
      quote_count: 1,
      share_count: 0,
      view_count: 500,
      images: [],
      coin_tags: [{ code: 'BTC', futures_symbol: 'BTCUSDT', price: null, price_change_pct: null, logo_url: null }],
      hashtags: [],
      futures_share: null,
      quote_post: null,
      web_link: null,
    };
    const bridge = makeTestBridge({
      queryCopyLobby,
      querySquareFeed: vi.fn().mockResolvedValue({ posts: [post], has_more: false }),
      getSquareComments: vi.fn().mockResolvedValue({ comments: [], has_more: false }),
    });

    const { unmount } = render(
      <CopyTradingView
        bridge={bridge}
        watched={[]}
        cachedSnapshots={{}}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );

    const searchInput = await screen.findByLabelText('搜索交易员昵称或粘贴带单主页链接或 ID');
    await user.type(searchInput, 'https://www.binance.com/zh-CN/copy-trading/abc');
    expect(await screen.findByText(/未能从输入中识别到有效的带单 Portfolio ID/)).toBeInTheDocument();
    // Must not submit URL as nickname query
    await waitFor(() => {
      for (const call of queryCopyLobby.mock.calls) {
        expect(call[0]?.nickname).not.toContain('https://');
      }
    });
    unmount();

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
    expect(await screen.findByText('BTC 突破关键阻力')).toBeInTheDocument();
    expect(screen.getByLabelText('移动端筛选广场动态')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '管理监控博主' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /查看评论/ }));
    expect(await screen.findByText('只读浏览模式')).toBeInTheDocument();
    expect(screen.queryByLabelText('移动端筛选广场动态')).not.toBeInTheDocument();
  }, 15_000);

  it('(#451) surfaces localized coinglass_error, MemeRadar last_error, demo alert errors, and Releases link errors', async () => {
    const user = userEvent.setup();
    const memeState: MemeRadarDashboardState = {
      config: {
        auto_scan_enabled: false,
        auto_paper_snipe: false,
        chain: 'All',
        min_liquidity_usd: 20000,
        min_fdv_usd: 50000,
        max_fdv_usd: 50000000,
        min_score: 70,
        budget_per_snipe_usdt: 50,
        double_take_half: true,
        stop_loss_pct: 30,
        max_open_dogs: 3,
        initial_capital_usdt: 500,
      },
      portfolio: {
        initial_capital_usdt: 500,
        cash_usdt: 500,
        equity_usdt: 500,
        realized_pnl_usdt: 0,
        open_positions: [],
        closed_trades: [],
      },
      candidates: [],
      last_scan_ms: 1796425000000,
      last_error: 'CoinGlass 请求失败: error sending request for url',
    };

    const bridge = makeTestBridge({
      getDerivativesOverview: vi.fn().mockResolvedValue({
        symbol: 'BTCUSDT',
        period: '5m',
        mark_price: 96000,
        index_price: 96005,
        funding_rate_pct: 0.01,
        funding_interval_hours: 8,
        annualized_pct: 10.95,
        next_funding_time_ms: Date.now() + 3_600_000,
        current_oi_usdt: 5_000_000_000,
        oi_change_5m_pct: 0.5,
        oi_change_1h_pct: 1.2,
        top_trader_long_pct: 54,
        top_trader_short_pct: 46,
        top_trader_ls_ratio: 1.17,
        taker_buy_pct: 51,
        taker_sell_pct: 49,
        taker_bs_ratio: 1.04,
        liq_long_1h_usdt: 100_000,
        liq_short_1h_usdt: 80_000,
        oi_series: [],
        top_ls_series: [],
        taker_vol_series: [],
        liquidation_bands: [],
        funding_top_positive: [],
        funding_top_negative: [],
        recent_liquidations: [],
        coinglass_api_enhanced: false,
        coinglass_error: 'CoinGlass 接口返回 HTTP 401 Unauthorized',
        fetched_at_ms: Date.now(),
      } satisfies DerivativesOverview),
      getMemeRadarState: vi.fn().mockResolvedValue(memeState),
      triggerDemoAlert: vi.fn().mockRejectedValue(new Error('sqlite operation failed: readonly')),
      checkAppUpdate: vi.fn().mockResolvedValue({
        supported: false,
        current_version: '0.5.30',
        latest_version: '0.5.31',
        update_available: true,
        release_notes: '修复若干问题',
        release_url: 'https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.31',
        reason: null,
      }),
      openExternalUrl: vi.fn().mockRejectedValue(new Error('打开系统浏览器失败: permission denied')),
    });

    const { unmount: unmountAr } = render(
      <AnomalyRadarView
        bridge={bridge}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        elfItems={[]}
        rules={[]}
        ruleConfig={DEFAULT_RULE_CONFIG}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
      />,
    );
    const cgBanner = await screen.findByText(/CoinGlass 增强数据暂不可用/);
    expect(cgBanner.textContent).toContain('401');
    expect(cgBanner.textContent).not.toContain('Unauthorized');
    unmountAr();

    const { unmount: unmountMeme } = render(<MemeRadarTab bridge={bridge} />);
    const memeAlert = await screen.findByRole('alert');
    expect(memeAlert.textContent).not.toContain('error sending request for url');
    unmountMeme();

    render(<App bridge={bridge} />);
    await user.click(await screen.findByRole('button', { name: '系统设置（通知、网络代理、只读 API 与版本更新）' }));
    await user.click(await screen.findByRole('button', { name: '模拟信号弹窗' }));
    const errToast = await screen.findByRole('alert');
    expect(errToast).toHaveTextContent('模拟信号演示触发失败');
    expect(errToast).toHaveTextContent('本地数据库读写失败');
    await user.click(screen.getByRole('button', { name: '关闭' }));

    await user.click(await screen.findByRole('button', { name: '更新 v0.5.31' }));
    await user.click(await screen.findByRole('button', { name: '前往 GitHub Releases 下载' }));
    expect(await screen.findByText(/无法调用系统浏览器打开下载页/)).toBeInTheDocument();
  }, 15_000);
});
