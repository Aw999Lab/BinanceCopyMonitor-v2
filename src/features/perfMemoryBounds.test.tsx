import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type { BcmBridge, SquarePost } from '../bridge/types';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { createTickerStore } from '../stores/tickerStore';

function makeSquarePost(id: string): SquarePost {
  return {
    id,
    card_type: 'BUZZ_SHORT',
    is_long_article: false,
    title: null,
    body: `广场动态 ${id} $BTC`,
    author_id: `author-${id}`,
    username: `user_${id}`,
    author_name: `博主_${id}`,
    author_avatar: null,
    author_verified: false,
    author_verification_type: 0,
    published_at_sec: 1796538000,
    images: [],
    coin_tags: [{ code: 'BTC', futures_symbol: 'BTCUSDT', price: null, price_change_pct: null, logo_url: null }],
    hashtags: [],
    futures_share: null,
    quote_post: null,
    like_count: 1,
    comment_count: 0,
    quote_count: 0,
    share_count: 0,
    view_count: 10,
    web_link: null,
  };
}

describe('Performance coalescing, tab TTL reuse, background pause, and memory bounds (#277, #279)', () => {
  it('coalesces startup getDerivativesOverview("BTCUSDT", "5m") into a single call', async () => {
    const baseOv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    const getDerivativesOverview = vi.fn().mockResolvedValue(baseOv);
    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview,
    };

    render(<App bridge={bridge} />);
    await waitFor(() => {
      expect(screen.getAllByText(/96,420\.5/).length).toBeGreaterThan(0);
    });

    expect(getDerivativesOverview).toHaveBeenCalledTimes(1);
    expect(getDerivativesOverview).toHaveBeenCalledWith('BTCUSDT', '5m');
  });

  it('skips redundant refetches when switching back to Square, CopyTrading, AnomalyRadar, and AutoStrategy within TTL', async () => {
    const user = userEvent.setup();
    const baseOv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    const getDerivativesOverview = vi.fn().mockResolvedValue(baseOv);
    const querySquareFeed = vi.fn().mockResolvedValue({
      posts: [makeSquarePost('sq-ttl-1')],
      has_more: false,
      fetched_at_ms: Date.now(),
    });
    const listCachedSquarePosts = vi.fn().mockResolvedValue([makeSquarePost('sq-cached-1')]);
    const lobbyPage = await defaultBridge.queryCopyLobby({
      page_number: 1,
      page_size: 20,
      time_range: '30D',
      data_type: 'PNL',
      nickname: '',
      hide_full: false,
    });
    const queryCopyLobby = vi.fn().mockResolvedValue(lobbyPage);
    const baseStrategyState = await defaultBridge.getStrategyState();
    const getStrategyState = vi.fn().mockResolvedValue(baseStrategyState);
    const baseSecrets = await defaultBridge.getSecretStatus();
    const getSecretStatus = vi.fn().mockResolvedValue(baseSecrets);

    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview,
      querySquareFeed,
      listCachedSquarePosts,
      queryCopyLobby,
      getStrategyState,
      getSecretStatus,
    };

    render(<App bridge={bridge} />);
    await waitFor(() => {
      expect(getDerivativesOverview).toHaveBeenCalledTimes(1);
    });

    // 1) Visit 数据与异动 -> uses fresh BTCUSDT overview without re-fetching
    await user.click(screen.getByRole('button', { name: '数据与异动' }));
    expect(await screen.findByText('BTCUSDT 合约持仓量 (OI)')).toBeInTheDocument();
    expect(getDerivativesOverview).toHaveBeenCalledTimes(1);

    // 2) Visit 广场 -> fetches page 1 once; switch away and back -> skips duplicate querySquareFeed & listCachedSquarePosts
    await user.click(screen.getByRole('button', { name: '广场' }));
    expect(await screen.findByText(/广场动态 sq-ttl-1/)).toBeInTheDocument();
    expect(querySquareFeed).toHaveBeenCalledTimes(1);
    expect(listCachedSquarePosts).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '合约' }));
    await user.click(screen.getByRole('button', { name: '广场' }));
    expect(await screen.findByText(/广场动态 sq-ttl-1/)).toBeInTheDocument();
    expect(querySquareFeed).toHaveBeenCalledTimes(1);
    expect(listCachedSquarePosts).toHaveBeenCalledTimes(1);

    // 3) Visit 跟单交易 -> fetches default lobby once; switch away and back -> skips duplicate queryCopyLobby
    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    expect(await screen.findByText('合约跟单交易')).toBeInTheDocument();
    await waitFor(() => {
      expect(queryCopyLobby).toHaveBeenCalledTimes(1);
    });
    await user.click(screen.getByRole('button', { name: '合约' }));
    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    expect(await screen.findByText('合约跟单交易')).toBeInTheDocument();
    expect(queryCopyLobby).toHaveBeenCalledTimes(1);

    // 4) Visit AI 策略 -> fetches state & secrets once; switch away and back -> skips duplicate calls
    await user.click(screen.getByRole('button', { name: 'AI 策略' }));
    expect(await screen.findByText(/AI 量化回测 · 模拟盘 · 币安 Testnet 自动托管/)).toBeInTheDocument();
    await waitFor(() => {
      expect(getStrategyState).toHaveBeenCalledTimes(1);
      expect(getSecretStatus).toHaveBeenCalledTimes(1);
    });
    await user.click(screen.getByRole('button', { name: '合约' }));
    await user.click(screen.getByRole('button', { name: 'AI 策略' }));
    expect(await screen.findByText(/AI 量化回测 · 模拟盘 · 币安 Testnet 自动托管/)).toBeInTheDocument();
    expect(getStrategyState).toHaveBeenCalledTimes(1);
    expect(getSecretStatus).toHaveBeenCalledTimes(1);
  }, 30000);

  it('pauses 15s derivatives polling while document.hidden is true and resumes on visibilitychange', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let hidden = false;
    const origDesc = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });

    try {
      const store = createTickerStore();
      const settings = await defaultBridge.getSettings();
      const baseOv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
      const getDerivativesOverview = vi.fn().mockResolvedValue(baseOv);
      const bridge: BcmBridge = {
        ...defaultBridge,
        getDerivativesOverview,
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickerStore={store}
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
        expect(getDerivativesOverview).toHaveBeenCalledTimes(1);
      });

      // Hide window and advance 45s -> 0 background polls should fire
      hidden = true;
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(45_000);
      });
      expect(getDerivativesOverview).toHaveBeenCalledTimes(1);

      // Restore visibility -> immediately refreshes stale derivatives
      hidden = false;
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await waitFor(() => {
        expect(getDerivativesOverview).toHaveBeenCalledTimes(2);
      });
    } finally {
      if (origDesc) {
        Object.defineProperty(document, 'hidden', origDesc);
      } else {
        delete (document as { hidden?: boolean }).hidden;
      }
      vi.useRealTimers();
    }
  }, 15000);

  it('caps SquareView feedPosts pagination and browser preview strategy logs', async () => {
    const user = userEvent.setup();
    let pageCall = 0;
    const querySquareFeed = vi.fn().mockImplementation(async () => {
      pageCall += 1;
      const posts = Array.from({ length: 100 }, (_, i) => makeSquarePost(`p-${pageCall}-${i}`));
      return { posts, has_more: true, fetched_at_ms: Date.now() };
    });

    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed,
    };

    render(<App bridge={bridge} />);
    await user.click(screen.getByRole('button', { name: '广场' }));
    expect(await screen.findByText(/广场动态 p-1-0/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '加载更多动态' }));
    await waitFor(() => {
      expect(querySquareFeed).toHaveBeenCalledTimes(2);
    });
    expect(document.querySelectorAll('.sq-post-card').length).toBeLessThanOrEqual(160);
    expect(screen.queryByRole('button', { name: '加载更多动态' })).not.toBeInTheDocument();

    // Browser preview strategy logs must stay capped at 120 entries across repeated mutations
    const baseSt = await defaultBridge.getStrategyState();
    let latestLogsLen = baseSt.logs.length;
    for (let i = 0; i < 130; i += 1) {
      const updated = await defaultBridge.resetPaperPortfolio(1000 + i);
      latestLogsLen = updated.logs.length;
    }
    expect(latestLogsLen).toBeLessThanOrEqual(120);
  }, 15000);

  it('invalidates frontend TTL caches when proxy_mode changes so tab switches fetch fresh data', async () => {
    const user = userEvent.setup();
    const baseOv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    const getDerivativesOverview = vi.fn().mockResolvedValue(baseOv);
    const querySquareFeed = vi.fn().mockResolvedValue({
      posts: [makeSquarePost('sq-proxy-1')],
      has_more: false,
      fetched_at_ms: Date.now(),
    });
    const lobbyPage = await defaultBridge.queryCopyLobby({
      page_number: 1,
      page_size: 20,
      time_range: '30D',
      data_type: 'PNL',
      nickname: '',
      hide_full: false,
    });
    const queryCopyLobby = vi.fn().mockResolvedValue(lobbyPage);

    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview,
      querySquareFeed,
      queryCopyLobby,
    };

    render(<App bridge={bridge} />);
    await waitFor(() => {
      expect(getDerivativesOverview).toHaveBeenCalledTimes(1);
    });

    // Populate Square and CopyTrading TTL caches
    await user.click(screen.getByRole('button', { name: '广场' }));
    expect(await screen.findByText(/广场动态 sq-proxy-1/)).toBeInTheDocument();
    expect(querySquareFeed).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    expect(await screen.findByText('合约跟单交易')).toBeInTheDocument();
    await waitFor(() => {
      expect(queryCopyLobby).toHaveBeenCalledTimes(1);
    });

    // Switch proxy_mode in Notification & Network drawer
    await user.click(screen.getByRole('button', { name: /通知与语音电话配置/ }));
    await user.click(await screen.findByRole('tab', { name: '免梯网络' }));
    const drawer = screen.getByRole('dialog', { name: '通知与网络配置抽屉' });
    await user.click(within(drawer).getByLabelText('跟随本机系统代理'));
    await waitFor(() => {
      expect(within(drawer).queryByText('切换重测中...')).not.toBeInTheDocument();
    });
    await user.click(within(drawer).getByRole('button', { name: '关闭' }));

    // Revisit 广场, 跟单交易, 数据与异动 -> all must bypass pre-switch TTL and fetch fresh data
    await user.click(screen.getByRole('button', { name: '广场' }));
    await waitFor(() => {
      expect(querySquareFeed).toHaveBeenCalledTimes(2);
    });

    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    await waitFor(() => {
      expect(queryCopyLobby).toHaveBeenCalledTimes(2);
    });

    await user.click(screen.getByRole('button', { name: '数据与异动' }));
    await waitFor(() => {
      expect(getDerivativesOverview).toHaveBeenCalledTimes(2);
    });

    // Also verify when switching proxy_mode while SquareView is actively mounted
    // (including when on Watched subtab so unmount cannot overwrite invalidation)
    await user.click(screen.getByRole('button', { name: '广场' }));
    const [watchedTab] = await screen.findAllByRole('tab', { name: /^监控博主/ });
    await user.click(watchedTab);
    await user.click(screen.getByRole('button', { name: /通知与语音电话配置/ }));
    await user.click(await screen.findByRole('tab', { name: '免梯网络' }));
    const drawer2 = screen.getByRole('dialog', { name: '通知与网络配置抽屉' });
    await user.click(within(drawer2).getByLabelText(/免梯子官方多域名并发测速直连优先/));
    await waitFor(() => {
      expect(within(drawer2).queryByText('切换重测中...')).not.toBeInTheDocument();
    });
    await user.click(within(drawer2).getByRole('button', { name: '关闭' }));
    // Switch away so SquareView unmounts, then return & open 发现 -> must refetch (not reuse old feedFetchedAtMs)
    await user.click(screen.getByRole('button', { name: '合约' }));
    await user.click(screen.getByRole('button', { name: '广场' }));
    const [discoverTab] = await screen.findAllByRole('tab', { name: /^发现$/ });
    await user.click(discoverTab);
    await waitFor(() => {
      expect(querySquareFeed).toHaveBeenCalledTimes(3);
    });
  }, 30000);
});
