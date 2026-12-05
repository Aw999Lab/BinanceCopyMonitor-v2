import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { BcmBridge } from './bridge/types';

function createMockBridge(overrides: Partial<BcmBridge> = {}): BcmBridge {
  let tickerListener: ((ticks: Awaited<ReturnType<BcmBridge['getInitialTicks']>>) => void) | null = null;
  let alertListener: ((ev: {
    id: string;
    category: 'TraderAction' | 'MarketAnomaly' | 'SquarePost' | 'SystemTest';
    severity: 'Info' | 'Important' | 'CriticalPhone';
    cooldown_key: string;
    title: string;
    summary: string;
    symbol: string | null;
    timestamp_ms: number;
  }) => void) | null = null;

  return {
    getSettings: vi.fn().mockResolvedValue({
      theme: 'Dark',
      proxy_mode: { kind: 'direct_first_auto' },
      phone_cooldown_secs: 300,
      tts_enabled: true,
      popup_enabled: true,
      feishu_enabled: false,
      wechat_pushplus_enabled: true,
      wxpusher_enabled: false,
      voice_phone_provider: 'PushPlusVoice',
      voice_phone_enabled: true,
    }),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    saveSecret: vi.fn().mockResolvedValue(undefined),
    getSecretStatus: vi.fn().mockResolvedValue({
      has_feishu_webhook: false,
      has_pushplus_token: true,
      has_wxpusher_app_token: false,
      has_wxpusher_uid: false,
      has_miaotixing_id: false,
      feishu_webhook_masked: '<empty>',
      pushplus_token_masked: 'pp_l****9999',
      wxpusher_app_token_masked: '<empty>',
      wxpusher_uid_masked: '<empty>',
      miaotixing_id_masked: '<empty>',
    }),
    testChannel: vi.fn().mockResolvedValue({
      ok: true,
      message: '语音电话拨号请求已送达运营商通道',
    }),
    probeEndpoints: vi.fn().mockResolvedValue([
      {
        base_url: 'https://fapi.binance.com',
        latency_ms: 14,
        healthy: true,
        via_proxy: false,
        last_error: null,
      },
      {
        base_url: 'https://www.binance.com',
        latency_ms: 29,
        healthy: true,
        via_proxy: false,
        last_error: null,
      },
    ]),
    getEndpointHealth: vi.fn().mockResolvedValue([
      {
        base_url: 'https://fapi.binance.com',
        latency_ms: 14,
        healthy: true,
        via_proxy: false,
        last_error: null,
      },
    ]),
    listAlerts: vi.fn().mockResolvedValue([]),
    triggerDemoAlert: vi.fn().mockResolvedValue({
      delivered: ['VoicePhonePushPlus'],
      skipped_cooldown: [],
      errors: [],
    }),
    dismissOverlay: vi.fn().mockResolvedValue(undefined),
    getInitialTicks: vi.fn().mockResolvedValue([
      {
        symbol: 'BTCUSDT',
        last_price: 96420.5,
        open_price: 93000.0,
        high_price: 96880.0,
        low_price: 93150.0,
        quote_volume: 1_950_000_000,
        event_time_ms: 1_700_000_000_000,
      },
      {
        symbol: 'ETHUSDT',
        last_price: 3620.25,
        open_price: 3500.0,
        high_price: 3660.0,
        low_price: 3480.0,
        quote_volume: 890_000_000,
        event_time_ms: 1_700_000_000_000,
      },
    ]),
    onTickerBatch: vi.fn().mockImplementation((cb) => {
      tickerListener = cb;
      void tickerListener;
      return Promise.resolve(() => {});
    }),
    onAlertEvent: vi.fn().mockImplementation((cb) => {
      alertListener = cb;
      void alertListener;
      return Promise.resolve(() => {});
    }),
    onAlertToastSilentUpdate: vi.fn().mockResolvedValue(() => {}),
    queryCopyLobby: vi.fn().mockResolvedValue({
      total: 9120,
      items: [
        {
          portfolio_id: '5108371059752839168',
          nickname: '鎏渊',
          avatar_url: null,
          current_copy_count: 600,
          max_copy_count: 600,
          roi: 105.44,
          pnl: 1083097.48,
          aum: 2452784.07,
          mdd: 20.21,
          win_rate: 78.18,
          sharp_ratio: 2.43,
          tags: ['Top Performer', 'TradFi'],
          sparkline: [
            { timestamp_ms: 1, value: -13.6 },
            { timestamp_ms: 2, value: 42.5 },
            { timestamp_ms: 3, value: 105.44 },
          ],
        },
      ],
    }),
    getTraderSnapshot: vi.fn().mockResolvedValue({
      portfolio_id: '5108371059752839168',
      nickname: '鎏渊',
      avatar_url: null,
      status: 'Active',
      position_show: false,
      time_range: '30D',
      current_copy_count: 600,
      max_copy_count: 600,
      total_copy_count: 2718,
      close_lead_count: 6,
      aum_usdt: 2452784.07,
      copy_aum_usdt: 1304246.05,
      margin_balance_usdt: 1148538.02,
      copier_pnl_usdt: 1142109.01,
      profit_sharing_rate: 15.0,
      min_copy_usdt: 200.0,
      roi_30d: 105.44,
      pnl_30d: 1083097.48,
      mdd_30d: 20.21,
      win_rate_30d: 78.18,
      sharp_ratio: 2.43,
      win_orders: 9,
      total_orders: 11,
      tags: ['Top Performer', 'TradFi'],
      roi_curve: [
        { timestamp_ms: 1, value: -12.0 },
        { timestamp_ms: 2, value: 105.44 },
      ],
      coin_preferences: [
        { asset: 'BTC', ratio_pct: 60.0 },
        { asset: 'ETH', ratio_pct: 40.0 },
      ],
      leverage_summary: {
        static_wallet_usdt: 1111851.02,
        dynamic_equity_usdt: 1148538.02,
        total_notional_usdt: 5444887.0,
        total_unrealized_pnl_usdt: 36687.0,
        nominal_leverage: 4.9,
        effective_leverage: 4.74,
      },
      positions: [
        {
          symbol: 'BTCUSDT',
          side: 'Long',
          qty: 14.0,
          entry_price: 93800.0,
          mark_price: 96420.5,
          unrealized_pnl: 36687.0,
          roe_pct: 139.6,
          leverage: 50,
          leverage_inferred: true,
          is_hidden_penetrated: true,
        },
      ],
      timeline: [
        {
          id: 'tl-1',
          symbol: 'BTCUSDT',
          side: 'Long',
          action: 'ReduceTakeProfit',
          start_time_ms: 1796425000000,
          end_time_ms: 1796425100000,
          fill_count: 4,
          total_qty: 6.0,
          avg_price: 96350.0,
          realized_pnl: 15300.0,
          qty_before: 20.0,
          qty_after: 14.0,
          avg_cost_after: 93800.0,
        },
      ],
      recent_orders: [],
      position_history: [],
      fetched_at_ms: 1796425200000,
    }),
    getCachedTraderSnapshots: vi.fn().mockResolvedValue([]),
    listWatchedTraders: vi.fn().mockResolvedValue([]),
    upsertWatchedTrader: vi.fn().mockImplementation(async (rec) => [rec]),
    removeWatchedTrader: vi.fn().mockResolvedValue([]),
    onTraderSnapshotUpdated: vi.fn().mockResolvedValue(() => {}),
    ...overrides,
  };
}

describe('1:1 Binance M1 Shell & Notification/Network Center', () => {
  it('renders 1:1 Binance navigation tabs, live BTCUSDT ticker tape, and sticky connection status', async () => {
    const bridge = createMockBridge();
    render(<App bridge={bridge} />);

    expect(screen.getByRole('button', { name: '合约' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '跟单交易' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '数据与异动' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '广场' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '学院' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getAllByText(/96,420\.5/).length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/系统连接稳定/)).toBeInTheDocument();
  });

  it('opens Notification & Network drawer, saves PushPlus token, and dials test voice phone call', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge();
    render(<App bridge={bridge} />);

    await user.click(await screen.findByRole('button', { name: /通知与语音电话配置/ }));

    const tokenInput = screen.getByPlaceholderText(/输入 PushPlus Token/);
    await user.clear(tokenInput);
    await user.type(tokenInput, 'pp_live_secret_token_2026');
    await user.click(screen.getByRole('button', { name: '保存 PushPlus 密钥' }));

    expect(bridge.saveSecret).toHaveBeenCalledWith('pushplus_token', 'pp_live_secret_token_2026');

    await user.click(screen.getByRole('button', { name: '拨打测试电话' }));
    expect(bridge.testChannel).toHaveBeenCalledWith('VoicePhonePushPlus');
    expect(await screen.findByText(/语音电话拨号请求已送达运营商通道/)).toBeInTheDocument();
  });

  it('runs network latency diagnostics and renders each Binance endpoint latency in ms', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge();
    render(<App bridge={bridge} />);

    await user.click(await screen.findByRole('button', { name: /通知与语音电话配置/ }));
    await user.click(screen.getByRole('button', { name: '网络测速诊断' }));

    expect(bridge.probeEndpoints).toHaveBeenCalled();
    expect(await screen.findByText('https://fapi.binance.com')).toBeInTheDocument();
    expect(screen.getByText('14 ms')).toBeInTheDocument();
    expect(screen.getByText('29 ms')).toBeInTheDocument();
  });

  it('toggles dark/light theme attribute and persists via saveSettings', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge();
    document.documentElement.setAttribute('data-theme', 'dark');
    render(<App bridge={bridge} />);

    const themeBtn = await screen.findByRole('button', { name: /切换主题/ });
    await waitFor(() => {
      expect(screen.getAllByText(/96,420\.5/).length).toBeGreaterThan(0);
    });
    await user.click(themeBtn);

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    });
    expect(bridge.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ theme: 'Light' }),
    );
  });

  it('switches to 5-tab Binance Mobile bottom bar on < 768px Android viewport', async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const bridge = createMockBridge();
      render(<App bridge={bridge} />);
      await waitFor(() => {
        expect(screen.getByRole('navigation', { name: '手机端底部导航' })).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: '异动电话' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '跟单穿透' })).toBeInTheDocument();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('shows truthful connecting/offline state without fake 96,420.5 prices when ticks are empty and endpoints fail', async () => {
    const bridge = createMockBridge({
      getInitialTicks: vi.fn().mockResolvedValue([]),
      getEndpointHealth: vi.fn().mockResolvedValue([
        {
          base_url: 'https://fapi.binance.com',
          latency_ms: null,
          healthy: false,
          via_proxy: false,
          last_error: 'timeout',
        },
      ]),
    } as Partial<BcmBridge>);

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText(/网络连接异常/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/96,420\.5/)).not.toBeInTheDocument();
  });

  it('short-circuits main terminal queries when mounted inside #alert-overlay window', async () => {
    const prevHash = window.location.hash;
    window.location.hash = '#alert-overlay';
    try {
      const bridge = createMockBridge();
      render(<App bridge={bridge} />);
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(bridge.probeEndpoints).not.toHaveBeenCalled();
      expect(bridge.getInitialTicks).not.toHaveBeenCalled();
      expect(bridge.onTickerBatch).not.toHaveBeenCalled();
    } finally {
      window.location.hash = prevHash;
    }
  });

  it('renders 1:1 Copy-Trading Lobby, opens Lead Trader Detail with penetrated positions & 3-tier leverage, switches to 操作时间线, and adds VIP watch', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge();
    render(<App bridge={bridge} />);

    await user.click(await screen.findByRole('button', { name: '跟单交易' }));
    expect(await screen.findByText('鎏渊')).toBeInTheDocument();
    expect(bridge.queryCopyLobby).toHaveBeenCalled();

    // Open 1:1 Lead Trader Detail (384px + 792px layout)
    await user.click(screen.getByText('鎏渊'));
    expect(bridge.getTraderSnapshot).toHaveBeenCalledWith('5108371059752839168', '30D');

    // Verify 3-tier leverage & penetrated hidden position table
    expect(await screen.findByText(/~50x/)).toBeInTheDocument();
    expect(screen.getByText(/4\.90x/)).toBeInTheDocument();
    expect(screen.getByText(/4\.74x/)).toBeInTheDocument();
    expect(screen.getByText(/\+14\.000/)).toBeInTheDocument();

    // Switch to visual Operation Timeline tab
    await user.click(screen.getByRole('button', { name: /操作时间线/ }));
    expect(await screen.findByText(/合并4笔成交/)).toBeInTheDocument();
    expect(screen.getByText(/\+15,300\.00/)).toBeInTheDocument();

    // Toggle VIP 1s monitoring
    await user.click(screen.getByRole('button', { name: /加入重点监控/ }));
    expect(bridge.upsertWatchedTrader).toHaveBeenCalledWith(
      expect.objectContaining({
        portfolio_id: '5108371059752839168',
        tier: 'VipSubSecond',
      }),
    );
  });

  it('merges 30D poller updates without clobbering 90D detail metrics, renders house-money ∞ leverage, refreshes live alert log, and syncs bottom 监控带单持仓 table', async () => {
    const user = userEvent.setup();
    const hooks: {
      emitSnapshot?: (snap: Awaited<ReturnType<BcmBridge['getTraderSnapshot']>>) => void;
      emitAlert?: (ev: {
        id: string;
        category: 'TraderAction' | 'MarketAnomaly' | 'SquarePost' | 'SystemTest';
        severity: 'Info' | 'Important' | 'CriticalPhone';
        cooldown_key: string;
        title: string;
        summary: string;
        symbol: string | null;
        timestamp_ms: number;
      }) => void;
    } = {};

    const baseBridge = createMockBridge();
    const baseSnap = await baseBridge.getTraderSnapshot('5108371059752839168', '30D');

    const bridge = createMockBridge({
      listWatchedTraders: vi.fn().mockResolvedValue([
        {
          portfolio_id: '5108371059752839168',
          nickname: '鎏渊',
          avatar_url: null,
          tier: 'VipSubSecond',
          alerts_enabled: true,
          phone_call_enabled: true,
          added_at_ms: 1000,
        },
      ]),
      getCachedTraderSnapshots: vi.fn().mockResolvedValue([baseSnap]),
      getTraderSnapshot: vi.fn().mockImplementation(async (_pid: string, range?: string) => {
        if (range === '90D') {
          return {
            ...baseSnap,
            time_range: '90D',
            roi_30d: 888.88,
            leverage_summary: {
              ...baseSnap.leverage_summary,
              nominal_leverage: null,
            },
          };
        }
        return baseSnap;
      }),
      onTraderSnapshotUpdated: vi.fn().mockImplementation((cb) => {
        hooks.emitSnapshot = cb;
        return Promise.resolve(() => {});
      }),
      onAlertEvent: vi.fn().mockImplementation((cb) => {
        hooks.emitAlert = cb;
        return Promise.resolve(() => {});
      }),
      listAlerts: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValue([
          {
            event: {
              id: 'live-alert-1',
              category: 'TraderAction',
              severity: 'CriticalPhone',
              cooldown_key: 'trader:p1:BTCUSDT:Long:entry',
              title: '[鎏渊] BTCUSDT 加仓做多 +2.0000',
              summary: '总持仓 14.0000 -> 16.0000',
              symbol: 'BTCUSDT',
              timestamp_ms: 1796426000000,
            },
            delivered_channels: ['VoicePhonePushPlus'],
          },
        ]),
    });

    render(<App bridge={bridge} />);

    // 1) Futures bottom panel has 监控带单持仓 tab showing live penetrated BTCUSDT position
    await user.click(await screen.findByRole('button', { name: /监控带单持仓/ }));
    expect(await screen.findByText(/\+14\.000/)).toBeInTheDocument();

    // 2) Switch back to alert log tab and verify incoming onAlertEvent refreshes listAlerts live
    await user.click(screen.getByRole('button', { name: /最近信号与电话触发日志/ }));
    await act(async () => {
      hooks.emitAlert?.({
        id: 'live-alert-1',
        category: 'TraderAction',
        severity: 'CriticalPhone',
        cooldown_key: 'trader:p1:BTCUSDT:Long:entry',
        title: '[鎏渊] BTCUSDT 加仓做多 +2.0000',
        summary: '总持仓 14.0000 -> 16.0000',
        symbol: 'BTCUSDT',
        timestamp_ms: 1796426000000,
      });
    });
    await waitFor(() => {
      expect(screen.getAllByText(/加仓做多 \+2\.0000/).length).toBeGreaterThanOrEqual(2);
    });

    // 3) Open Lead Detail, switch to 90D (888.88% ROI + house-money nominal_leverage = null -> 纯浮盈 (∞))
    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    await user.click(await screen.findByText('鎏渊'));
    const rangeSelects = screen.getAllByDisplayValue('30 天');
    await user.selectOptions(rangeSelects[0], '90D');
    expect(await screen.findByText(/\+888\.88%/)).toBeInTheDocument();
    expect(screen.getByText(/纯浮盈 \(∞\)/)).toBeInTheDocument();

    // 4) Background poller emits a 30D fast update with qty=16.0: positions update to +16.000 WITHOUT clobbering +888.88% 90D ROI!
    await act(async () => {
      hooks.emitSnapshot?.({
        ...baseSnap,
        time_range: '30D',
        roi_30d: 105.44,
        positions: [{ ...baseSnap.positions[0], qty: 16.0 }],
      });
    });
    expect(await screen.findByText(/\+16\.000/)).toBeInTheDocument();
    expect(screen.getByText(/\+888\.88%/)).toBeInTheDocument();
  });
});
