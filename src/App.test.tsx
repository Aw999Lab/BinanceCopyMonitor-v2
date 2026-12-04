import { render, screen, waitFor } from '@testing-library/react';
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
});
