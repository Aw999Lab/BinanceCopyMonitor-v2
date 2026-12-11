import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import baseTokensCssRaw from '../design-system/base-tokens.css?raw';
import tokensCssRaw from '../design-system/tokens.css?raw';
import copyTradingCssRaw from './copy-trading/copyTrading.css?raw';
import squareCssRaw from './square/square.css?raw';
import { defaultBridge } from '../bridge/client';
import type {
  BcmBridge,
  SquarePost,
  TraderFullSnapshot,
  WatchedTraderRecord,
} from '../bridge/types';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { NotificationAndNetDrawer } from './settings/NotificationAndNetDrawer';
import { SquareView } from './square/SquareView';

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

describe('Issue #562 responsive layout fixes (390x844 mobile & 1280px compact desktop)', () => {
  it('allows mobile .sym-header-pair wrapping, bounds <select> width, and constrains .micro-badge max-width', () => {
    const mobileIdx = tokensCssRaw.indexOf('@media (max-width: 767px)');
    expect(mobileIdx).toBeGreaterThan(-1);
    const mobileCss = tokensCssRaw.slice(mobileIdx);

    expect(mobileCss).toMatch(/\.sym-header-pair\s*\{[^}]*flex-wrap:\s*wrap;/s);
    expect(mobileCss).toMatch(
      /\.sym-header-pair\s+select\s*\{[^}]*flex-shrink:\s*1;[^}]*min-width:\s*0;[^}]*max-width:\s*min\(168px,\s*100%\);/s,
    );
    expect(mobileCss).not.toMatch(/\.sym-header-pair\s+select\s*\{[^}]*max-width:\s*none;/s);
    expect(baseTokensCssRaw).toMatch(/\.micro-badge\s*\{[^}]*max-width:\s*100%;/s);
    expect(tokensCssRaw).toMatch(
      /\.f-trader-overlay-badge\s*\{[^}]*height:\s*auto;[^}]*max-width:\s*100%;[^}]*flex-wrap:\s*wrap;[^}]*white-space:\s*normal;/s,
    );
  });

  it('prevents clipping in FuturesWorkspaceView trader overlay badge, orderbook mid price bar, and stale chart warning', async () => {
    const settings = await defaultBridge.getSettings();
    const initialTicks = await defaultBridge.getInitialTicks();
    const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
    const longNickname = '超级无敌长名称的合约带单大师_ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const snap = makeSnapshot('pid-overlay', longNickname, {
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: 1.5,
          entry_price: 95000,
          mark_price: 96000,
          unrealized_pnl: 1500,
          roe_pct: 15.2,
          leverage: 20,
          leverage_inferred: false,
          is_hidden_penetrated: false,
        },
      ],
    });
    const watched: WatchedTraderRecord[] = [
      {
        portfolio_id: 'pid-overlay',
        nickname: longNickname,
        avatar_url: null,
        tier: 'VipSubSecond',
        alerts_enabled: true,
        phone_call_enabled: false,
        added_at_ms: 1_796_000_000_000,
      },
    ];
    const baseMarket = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
    const cachedSnap = {
      ...baseMarket,
      symbol: 'BTCUSDT',
      depth: { symbol: 'BTCUSDT', asks: [], bids: [], updated_at_ms: Date.now() },
    };
    const bridge = makeTestBridge({
      getFuturesMarketSnapshot: vi.fn().mockRejectedValue(new Error('network timeout')),
    });
    const user = userEvent.setup();

    render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={settings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        getCachedMarket={() => ({
          snap: cachedSnap,
          updatedAtMs: Date.now() - 60_000,
        })}
        tickMap={tickMap}
        alertHistory={[]}
        watchedTraders={watched}
        traderSnapshots={{ 'pid-overlay': snap }}
        benchmarkTraderId="pid-overlay"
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

    await user.click(screen.getByLabelText(/带单员均价与强平线/));

    const overlayTag = await screen.findByText(`[${longNickname}]`);
    const overlayBadge = overlayTag.closest('.micro-badge') as HTMLElement;
    expect(overlayBadge).not.toBeNull();
    expect(overlayBadge.classList.contains('f-trader-overlay-badge')).toBe(true);

    const depthHint = await screen.findByText(/等待 BTCUSDT 实时盘口深度/);
    const midBar = depthHint.parentElement as HTMLElement;
    expect(midBar.style.height).toBe('');
    expect(midBar.style.minHeight).toBe('36px');
    expect(midBar.style.flexWrap).toBe('wrap');

    const staleText = await screen.findByText(/行情数据已陈旧/);
    const staleBar = staleText.parentElement as HTMLElement;
    expect(staleBar.style.flexWrap).toBe('wrap');
    expect(staleText.style.minWidth).toBe('0');
  }, 15_000);

  it('prevents CopyTradingView card button squeeze during confirm-unwatch and adds ROI/sparkline gap & minWidth: 0', async () => {
    const user = userEvent.setup();
    expect(copyTradingCssRaw).toMatch(/\.ct-card-actions\.is-confirming\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s);

    const watched: WatchedTraderRecord[] = [
      {
        portfolio_id: 'pid-ct-1',
        nickname: '测试带单员一号',
        avatar_url: null,
        tier: 'VipSubSecond',
        alerts_enabled: true,
        phone_call_enabled: false,
        added_at_ms: 1_796_000_000_000,
      },
    ];
    const bridge = makeTestBridge({
      queryCopyLobby: vi.fn().mockResolvedValue({
        total: 1,
        items: [
          {
            portfolio_id: 'pid-ct-1',
            nickname: '测试带单员一号',
            avatar_url: null,
            current_copy_count: 100,
            max_copy_count: 500,
            roi: 1234.56,
            pnl: 987654,
            aum: 250_000,
            mdd: 11.2,
            win_rate: 71.5,
            sharp_ratio: 2.15,
            tags: [],
            sparkline: [
              { timestamp_ms: 1_796_000_000_000, value: 10 },
              { timestamp_ms: 1_796_100_000_000, value: 1234.56 },
            ],
          },
        ],
      }),
    });

    const { container } = render(
      <CopyTradingView
        bridge={bridge}
        watched={watched}
        cachedSnapshots={{}}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );

    const roiEl = await screen.findByText('+1234.56%');
    const roiCol = roiEl.parentElement as HTMLElement;
    const roiSparkRow = roiCol.parentElement as HTMLElement;
    expect(roiCol.style.minWidth).toBe('0');
    expect(roiSparkRow.style.gap).toBe('8px');

    const watchedBtn = screen.getByRole('button', { name: '已监控 测试带单员一号，点击取消监控' });
    const actionsEl = watchedBtn.closest('.ct-card-actions') as HTMLElement;
    expect(actionsEl.classList.contains('is-confirming')).toBe(false);

    await user.click(watchedBtn);
    expect(actionsEl.classList.contains('is-confirming')).toBe(true);
    expect(screen.getByRole('button', { name: '确认移除 测试带单员一号' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '穿透详情 测试带单员一号' })).toBeInTheDocument();
    expect(container.querySelector('.ct-card-actions.is-confirming')).not.toBeNull();
  }, 15_000);

  it('wraps SquareView futures share card header, engagement bar, and adapts lightbox with Safe-Area & dvh', async () => {
    const user = userEvent.setup();
    expect(squareCssRaw).toMatch(
      /\.sq-lightbox-backdrop\s*\{[^}]*env\(safe-area-inset-top\)[^}]*env\(safe-area-inset-bottom\)/s,
    );

    const post: SquarePost = {
      id: 'post-562',
      card_type: 'BUZZ',
      is_long_article: false,
      author_id: 'uid-562',
      username: 'trader562',
      author_name: '广场带单分享员',
      author_avatar: null,
      author_verified: true,
      author_verification_type: 1,
      published_at_sec: 1796425200,
      title: '合约晒单与多图测试',
      body: '晒单测试正文',
      coin_tags: [],
      hashtags: [],
      futures_share: {
        symbol: '1000PEPEUSDT',
        position_side: 'LONG',
        leverage: 20,
        return_rate_pct: 456.78,
        entry_price: '0.01234',
        mark_price: '0.01567',
        pnl: '12345.67',
      },
      quote_post: null,
      images: ['https://public.bnbstatic.com/image/sample-562.png'],
      like_count: 12000,
      comment_count: 3400,
      quote_count: 560,
      share_count: 100,
      view_count: 980000,
      web_link: 'https://www.binance.com/zh-CN/square/post/562',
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
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[post]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    const symbolBtn = await screen.findByRole('button', { name: '1000PEPEUSDT 永续' });
    const shareLeftGroup = symbolBtn.parentElement as HTMLElement;
    const shareHeaderRow = shareLeftGroup.parentElement as HTMLElement;
    expect(shareLeftGroup.style.flexWrap).toBe('wrap');
    expect(shareLeftGroup.style.minWidth).toBe('0');
    expect(shareHeaderRow.style.flexWrap).toBe('wrap');
    expect(shareHeaderRow.style.minWidth).toBe('0');

    const commentBtn = screen.getByRole('button', { name: '查看评论 (3400)' });
    const engagementBar = commentBtn.parentElement as HTMLElement;
    expect(engagementBar.style.flexWrap).toBe('wrap');
    expect(engagementBar.style.minWidth).toBe('0');

    await user.click(screen.getByRole('button', { name: '查看大图 1' }));
    const dialog = await screen.findByRole('dialog', { name: '广场图片预览' });
    const lightboxImg = within(dialog).getByAltText('大图 1') as HTMLImageElement;
    expect(lightboxImg.style.maxHeight).toContain('dvh');
    expect(lightboxImg.style.maxHeight).toContain('120px');
    expect(lightboxImg.style.maxHeight).not.toBe('78vh');
  }, 15_000);

  it('removes inline minWidth: 82 from latency column and wraps update card header in NotificationAndNetDrawer', async () => {
    const user = userEvent.setup();
    const settings = await defaultBridge.getSettings();
    const bridge = makeTestBridge({
      probeEndpoints: vi.fn().mockResolvedValue([
        {
          base_url: 'https://fapi.binance.com',
          latency_ms: 42,
          healthy: true,
          via_proxy: false,
          last_error: null,
        },
      ]),
    });

    render(
      <NotificationAndNetDrawer
        open={true}
        initialTab="network"
        onClose={vi.fn()}
        bridge={bridge}
        settings={settings}
        onSaveSettings={vi.fn().mockResolvedValue(undefined)}
        appVersion="0.5.31"
        updateInfo={{
          current_version: '0.5.31',
          latest_version: '0.5.32',
          update_available: true,
          supported: true,
          release_notes: '测试更新',
          published_at: null,
          release_url: 'https://github.com/Aw999Lab/bcm-terminal/releases',
        }}
      />,
    );

    const drawer = await screen.findByRole('dialog', { name: '通知与网络配置抽屉' });
    await user.click(within(drawer).getByRole('button', { name: '立即测速' }));
    const latencyTh = within(drawer).getByRole('columnheader', { name: '延迟' });
    const latencyTd = (await within(drawer).findByText('42 ms')).closest('td') as HTMLTableCellElement;
    expect(latencyTh.style.minWidth).toBe('');
    expect(latencyTd.style.minWidth).toBe('');

    await user.click(within(drawer).getByRole('tab', { name: /版本更新/ }));
    const updateHeading = await within(drawer).findByText('应用内安全签名在线更新');
    const updateHeaderRow = updateHeading.parentElement as HTMLElement;
    expect(updateHeaderRow.style.flexWrap).toBe('wrap');
  }, 15_000);
});
