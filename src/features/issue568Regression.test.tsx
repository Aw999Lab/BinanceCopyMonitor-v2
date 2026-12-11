import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import { DEMO_SQUARE_POSTS, DEMO_TRADER_SNAPSHOTS } from '../bridge/demoFixtures';
import type { BcmBridge, WatchedTraderRecord } from '../bridge/types';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { PersonalComparePanel } from './futures/PersonalComparePanel';
import { SquareView } from './square/SquareView';

function createBaseBridge(overrides: Partial<BcmBridge> = {}): BcmBridge {
  return {
    ...defaultBridge,
    getSettings: vi.fn().mockResolvedValue({
      ...(await_fallback_settings()),
    }),
    ...overrides,
  };
}

function await_fallback_settings() {
  return {
    theme: 'Dark' as const,
    proxy_mode: { kind: 'direct_first_auto' as const },
    phone_cooldown_secs: 300,
    tts_enabled: true,
    popup_enabled: false,
    feishu_enabled: false,
    wechat_pushplus_enabled: false,
    wxpusher_enabled: false,
    voice_phone_provider: 'PushPlusVoice' as const,
    voice_phone_enabled: false,
    personal_readonly_api_enabled: false,
    ntfy_enabled: false,
    alert_sound_mode: 'chime_and_voice' as const,
    android_bg_keepalive_enabled: false,
  };
}

describe('Issue #568 UX & input truncation regressions', () => {
  it('auto-enables showTraderOverlay when jumping from LeadTraderDetailView to Futures chart and preserves manual toggle off afterward', async () => {
    const user = userEvent.setup();
    const firstPid = Object.keys(DEMO_TRADER_SNAPSHOTS)[0];
    const firstSnap = DEMO_TRADER_SNAPSHOTS[firstPid];
    const baseLobby = await defaultBridge.queryCopyLobby({
      page_number: 1,
      page_size: 20,
      time_range: '30D',
      data_type: 'PNL',
      nickname: '',
      hide_full: false,
    });
    const bridge = createBaseBridge({
      listWatchedTraders: vi.fn().mockResolvedValue([]),
      queryCopyLobby: vi.fn().mockResolvedValue(baseLobby),
      getTraderSnapshot: vi.fn().mockResolvedValue(firstSnap),
    });

    render(<App bridge={bridge} />);

    // Navigate to CopyTrading -> open first trader detail -> click jump to futures chart
    await user.click(await screen.findByRole('button', { name: '跟单交易' }));
    const detailBtns = await screen.findAllByRole('button', { name: /穿透详情/ });
    await user.click(detailBtns[0]);

    const jumpBtn = await screen.findByRole('button', { name: '在合约K线叠图与算仓查看' });
    await user.click(jumpBtn);

    // FuturesWorkspaceView should mount with showTraderOverlay automatically checked
    const overlayCheckbox = (await screen.findByLabelText('带单员均价与强平线')) as HTMLInputElement;
    expect(overlayCheckbox.checked).toBe(true);
    expect(await screen.findByText('带单叠图:')).toBeInTheDocument();

    // If user manually turns off overlay and switches tabs away and back, it stays off
    await user.click(overlayCheckbox);
    expect(overlayCheckbox.checked).toBe(false);

    await user.click(screen.getByRole('button', { name: '广场' }));
    await user.click(screen.getByRole('button', { name: '合约' }));

    const overlayCheckboxAfter = (await screen.findByLabelText(
      '带单员均价与强平线',
    )) as HTMLInputElement;
    expect(overlayCheckboxAfter.checked).toBe(false);
  }, 15000);

  it('allows pasting full >64-char Binance Square profile URL without truncation and validates internal spaces / >64-char slugs', async () => {
    const user = userEvent.setup();
    const upsertWatchedSquareCreator = vi.fn(async (creator) => [creator]);
    const bridge = createBaseBridge({
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: DEMO_SQUARE_POSTS,
        has_more: false,
        fetched_at_ms: 1,
      }),
      upsertWatchedSquareCreator,
    });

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
        proxyMode={{ kind: 'direct_first_auto' }}
      />,
    );

    const authorInput = (await screen.findByLabelText('广场作者 ID 或用户名')) as HTMLInputElement;
    expect(authorInput.maxLength).toBe(256);

    const longProfileUrl =
      'https://www.binance.com/zh-CN/square/profile/alpha_creator_with_long_url_prefix?ref=12345';
    expect(longProfileUrl.length).toBeGreaterThan(64);

    await user.click(authorInput);
    await user.paste(longProfileUrl);
    await user.click(screen.getByRole('button', { name: '添加监控博主' }));

    await waitFor(() => {
      expect(upsertWatchedSquareCreator).toHaveBeenCalledWith(
        expect.objectContaining({
          author_id: 'alpha_creator_with_long_url_prefix',
          username: 'alpha_creator_with_long_url_prefix',
        }),
      );
    });

    // Internal spaces should show explicit frontend error and not submit
    await user.clear(authorInput);
    await user.type(authorInput, 'invalid author slug');
    await user.click(screen.getByRole('button', { name: '添加监控博主' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/不可包含空格/);
    expect(upsertWatchedSquareCreator).toHaveBeenCalledTimes(1);

    // Extracted slug > 64 chars should show explicit error and not submit
    await user.clear(authorInput);
    await user.paste(`https://www.binance.com/en/square/profile/${'a'.repeat(70)}`);
    await user.click(screen.getByRole('button', { name: '添加监控博主' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/不得超过 64 个字符/);
    expect(upsertWatchedSquareCreator).toHaveBeenCalledTimes(1);

    // Non-profile Binance URL should show explicit profile path error
    await user.clear(authorInput);
    await user.paste('https://www.binance.com/zh-CN/square/post/123456789');
    await user.click(screen.getByRole('button', { name: '添加监控博主' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/\/square\/profile\//);
    expect(upsertWatchedSquareCreator).toHaveBeenCalledTimes(1);

    // Multi-byte UTF-8 > 64 bytes (22 CJK chars = 66 bytes) should be rejected cleanly
    await user.clear(authorInput);
    await user.paste('币'.repeat(22));
    await user.click(screen.getByRole('button', { name: '添加监控博主' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/不得超过 64 个字符/);
    expect(upsertWatchedSquareCreator).toHaveBeenCalledTimes(1);

    // binance.info mirror with @username and #hash fragment extracts clean slug
    await user.clear(authorInput);
    await user.paste('https://www.binance.info/zh-CN/square/profile/@mirror_trader#posts');
    await user.click(screen.getByRole('button', { name: '添加监控博主' }));
    await waitFor(() => {
      expect(upsertWatchedSquareCreator).toHaveBeenCalledWith(
        expect.objectContaining({
          author_id: 'mirror_trader',
          username: 'mirror_trader',
        }),
      );
    });
  }, 15000);

  it('auto-enables showTraderOverlay on mounted FuturesWorkspaceView when traderOverlayJumpSeq increments', async () => {
    const user = userEvent.setup();
    const settings = await_fallback_settings();
    const snap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
    const ov = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    const bridge = createBaseBridge({
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(snap),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockResolvedValue(ov),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    });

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
        btcDerivatives={ov}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="watched_positions"
        onChangeBottomTab={vi.fn()}
        traderOverlayJumpSeq={0}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    const checkbox = (await screen.findByLabelText('带单员均价与强平线')) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    rerender(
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
        btcDerivatives={ov}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="watched_positions"
        onChangeBottomTab={vi.fn()}
        traderOverlayJumpSeq={1}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    expect(checkbox.checked).toBe(true);
    await user.click(checkbox);
    expect(checkbox.checked).toBe(false);
  }, 15000);

  it('provides popup enable CTA in watch feedback, lobby filter reset button, and watched(0) nickname jump hint in CopyTradingView', async () => {
    const user = userEvent.setup();
    const baseLobby = await defaultBridge.queryCopyLobby({
      page_number: 1,
      page_size: 20,
      time_range: '30D',
      data_type: 'PNL',
      nickname: '',
      hide_full: false,
    });
    const onEnablePopup = vi.fn();
    const upsertWatchedTrader = vi.fn(async (rec) => [rec]);
    const bridge = createBaseBridge({
      queryCopyLobby: vi.fn().mockImplementation(async (query) => {
        if (query.nickname) {
          const filtered = baseLobby.items.filter((i) =>
            i.nickname.toLowerCase().includes(query.nickname.toLowerCase()),
          );
          return { ...baseLobby, items: filtered, total: filtered.length };
        }
        return baseLobby;
      }),
      upsertWatchedTrader,
    });

    const { rerender } = render(
      <CopyTradingView
        bridge={bridge}
        watched={[]}
        cachedSnapshots={{}}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
        popupEnabled={false}
        onEnablePopup={onEnablePopup}
      />,
    );

    // 1. Watch feedback shows popup disabled notice + one-click enable CTA + 1s upgrade
    const firstCard = baseLobby.items[0];
    await user.click(
      await screen.findByRole('button', { name: `加入监控 ${firstCard.nickname}` }),
    );
    const feedback = await screen.findByRole('status');
    expect(feedback).toHaveTextContent(/桌面弹窗当前未开启/);
    await user.click(screen.getByRole('button', { name: '开启桌面弹窗' }));
    expect(onEnablePopup).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '升级 1s 重点监控' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/升级为 1s 重点监控.*桌面弹窗当前未开启/);

    // 2. Filtering to empty shows 清空筛选条件 button which resets filters
    const searchInput = screen.getByPlaceholderText(/搜索交易员昵称或粘贴带单主页链接或 ID/);
    await user.type(searchInput, '不存在的带单员XYZ999');
    expect(await screen.findByText('未查询到符合筛选条件的带单项目')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空筛选条件' }));
    await waitFor(() => {
      expect(screen.queryByText('未查询到符合筛选条件的带单项目')).not.toBeInTheDocument();
      expect((searchInput as HTMLInputElement).value).toBe('');
    });

    // 3. 我的监控 (0) nickname input shows hint & button to jump to lobby search
    await user.click(screen.getByRole('tab', { name: /我的监控/ }));
    const emptyInput = await screen.findByLabelText('在我的监控粘贴带单主页链接或 Portfolio ID');
    await user.type(emptyInput, `${firstCard.nickname}{enter}`);
    expect(await screen.findByText(/支持输入带单主页链接或 15 位以上 Portfolio ID/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /带关键词去公域榜单搜索/ }));

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: '全部公域项目' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(
        (screen.getByPlaceholderText(/搜索交易员昵称或粘贴带单主页链接或 ID/) as HTMLInputElement)
          .value,
      ).toBe(firstCard.nickname);
    });

    // 4. Non-empty 我的监控 shows popup disabled banner when popupEnabled={false}
    const watchedList: WatchedTraderRecord[] = [
      {
        portfolio_id: firstCard.portfolio_id,
        nickname: firstCard.nickname,
        avatar_url: null,
        tier: 'StandardSilent',
        alerts_enabled: true,
        phone_call_enabled: false,
        added_at_ms: 1000,
      },
    ];
    rerender(
      <CopyTradingView
        bridge={bridge}
        watched={watchedList}
        cachedSnapshots={{}}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
        popupEnabled={false}
        onEnablePopup={onEnablePopup}
      />,
    );
    await user.click(screen.getByRole('tab', { name: /我的监控 \(1\)/ }));
    expect(
      await screen.findByText(/桌面弹窗当前未开启，带单员开平仓新信号暂仅写入提醒记录/),
    ).toBeInTheDocument();
  }, 15000);

  it('renders navigation CTAs in PersonalComparePanel and SquareView empty states', async () => {
    const user = userEvent.setup();
    const onNavigateCopy = vi.fn();

    render(
      <PersonalComparePanel
        personalReadonlyApiEnabled={true}
        comparisonReport={null}
        compareError={null}
        comparingPersonal={false}
        hasTargetComparePid={false}
        activeBenchNickname={null}
        copyRatio={1}
        onRunPersonalComparison={vi.fn()}
        onChangeSymbol={vi.fn()}
        onOpenDrawer={vi.fn()}
        onNavigateCopy={onNavigateCopy}
      />,
    );

    await user.click(screen.getByRole('button', { name: '前往跟单交易' }));
    expect(onNavigateCopy).toHaveBeenCalledTimes(1);

    // SquareView empty states: watched / bookmarks -> 前往发现流; filtered -> 清空筛选
    const bridge = createBaseBridge({
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: DEMO_SQUARE_POSTS,
        has_more: false,
        fetched_at_ms: 1,
      }),
    });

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
        proxyMode={{ kind: 'direct_first_auto' }}
      />,
    );

    expect((await screen.findAllByText(DEMO_SQUARE_POSTS[0].author_name)).length).toBeGreaterThan(0);

    // Watched empty state -> 前往发现流
    await user.click(screen.getAllByRole('tab', { name: /监控博主/ })[0]);
    await user.click(await screen.findByRole('button', { name: '前往发现流' }));
    expect(screen.getAllByRole('tab', { name: '发现' })[0]).toHaveAttribute('aria-selected', 'true');

    // Bookmarks empty state -> 前往发现流
    await user.click(screen.getAllByRole('tab', { name: /书签/ })[0]);
    await user.click(await screen.findByRole('button', { name: '前往发现流' }));
    expect(screen.getAllByRole('tab', { name: '发现' })[0]).toHaveAttribute('aria-selected', 'true');

    // Filtered empty state -> 清空筛选
    const filterInput = screen.getByLabelText('筛选广场动态');
    await user.type(filterInput, '绝对不存在的关键词XYZ999');
    expect(await screen.findByText('当前筛选条件下暂无动态。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    await waitFor(() => {
      expect((filterInput as HTMLInputElement).value).toBe('');
      expect(screen.queryByText('当前筛选条件下暂无动态。')).not.toBeInTheDocument();
    });
  }, 15000);
});
