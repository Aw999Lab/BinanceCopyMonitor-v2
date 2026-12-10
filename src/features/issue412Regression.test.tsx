import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../bridge/client';
import type { BcmBridge, MemeRadarDashboardState } from '../bridge/types';
import { NotificationAndNetDrawer } from './settings/NotificationAndNetDrawer';
import { AutoStrategyView } from './strategy/AutoStrategyView';
import { MemeRadarTab } from './strategy/MemeRadarTab';

describe('Issue #412 security and input validation regressions', () => {
  it('blocks saving AI filter with insecure, invalid, or empty endpoint/model before invoking backend', async () => {
    const user = userEvent.setup();
    const baseState = await defaultBridge.getStrategyState();
    const saveStrategyConfig = vi.fn().mockResolvedValue(baseState);
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(baseState),
      getSecretStatus: vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus()),
      saveStrategyConfig,
    };

    render(<AutoStrategyView bridge={bridge} />);

    const apiCfgBtn = await screen.findByRole('button', { name: /配置 Testnet API 与 AI 过滤/ });
    await user.click(apiCfgBtn);

    const enableCheckbox = (await screen.findByLabelText(/启用 AI 行情共振二次过滤/)) as HTMLInputElement;
    if (!enableCheckbox.checked) {
      await user.click(enableCheckbox);
    }
    expect(enableCheckbox.checked).toBe(true);

    const endpointInput = screen.getByLabelText('AI 接口地址') as HTMLInputElement;
    const modelInput = screen.getByLabelText('AI 模型名称') as HTMLInputElement;
    const aiKeyInput = screen.getByLabelText('AI 密钥') as HTMLInputElement;

    // 1. Remote http:// URL must be blocked on save without calling bridge
    await user.clear(endpointInput);
    await user.type(endpointInput, 'http://remote-llm.example.com/v1/chat/completions');
    await user.click(screen.getByRole('button', { name: '仅保存配置 / 停止托管' }));
    expect(saveStrategyConfig).not.toHaveBeenCalled();
    expect(await screen.findByText(/仅允许使用 https:\/\//)).toBeInTheDocument();

    // 2. Empty URL when AI filter is enabled must be blocked (never silently fall back to OpenAI)
    await user.clear(endpointInput);
    await user.click(screen.getByRole('button', { name: '仅保存配置 / 停止托管' }));
    expect(saveStrategyConfig).not.toHaveBeenCalled();
    expect(await screen.findByText(/AI 接口地址不能为空/)).toBeInTheDocument();

    // 3. Empty model when AI filter is enabled must be blocked
    await user.type(endpointInput, 'https://custom-llm.example.com/v1/chat/completions');
    await user.clear(modelInput);
    await user.click(screen.getByRole('button', { name: '仅保存配置 / 停止托管' }));
    expect(saveStrategyConfig).not.toHaveBeenCalled();
    expect(await screen.findByText(/AI 模型名称不能为空/)).toBeInTheDocument();

    expect(endpointInput.maxLength).toBeGreaterThan(0);
    expect(modelInput.maxLength).toBeGreaterThan(0);
    expect(aiKeyInput.maxLength).toBeGreaterThan(0);
  }, 15000);

  it('rejects release_url prefix/traversal spoofing, invalid custom proxy URLs, and enforces input maxLength', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const onSaveSettings = vi.fn().mockResolvedValue(undefined);
    const bridge: BcmBridge = {
      ...defaultBridge,
      getSecretStatus: vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus()),
      probeEndpoints: vi.fn().mockResolvedValue([]),
    };

    for (const spoofedUrl of [
      'https://github.com/Aw999Lab/bcm-terminal/releases-fake/tag/v9.9.9',
      'https://github.com/Aw999Lab/bcm-terminal/releases/../../other-org/malicious-repo',
      'https://github.com/Aw999Lab/bcm-terminal/releases/%2e%2e/%2e%2e/other-org/repo',
    ]) {
      const { unmount } = render(
        <NotificationAndNetDrawer
          open
          initialTab="update"
          onClose={vi.fn()}
          settings={baseSettings}
          onSaveSettings={onSaveSettings}
          bridge={bridge}
          updateInfo={{
            supported: false,
            update_available: true,
            current_version: '0.5.27',
            latest_version: 'v0.5.28',
            release_notes: 'fake',
            published_at: null,
            release_url: spoofedUrl,
          }}
        />,
      );
      expect(
        screen.queryByRole('button', { name: '前往 GitHub Releases 下载' }),
      ).toBeNull();
      unmount();
    }

    // Valid release URL must still render download button
    const { unmount: unmountValid } = render(
      <NotificationAndNetDrawer
        open
        initialTab="update"
        onClose={vi.fn()}
        settings={baseSettings}
        onSaveSettings={onSaveSettings}
        bridge={bridge}
        updateInfo={{
          supported: false,
          update_available: true,
          current_version: '0.5.27',
          latest_version: 'v0.5.28',
          release_notes: 'ok',
          published_at: null,
          release_url: 'https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.28',
        }}
      />,
    );
    expect(
      screen.getByRole('button', { name: '前往 GitHub Releases 下载' }),
    ).toBeInTheDocument();
    unmountValid();

    // Verify notification/API secret inputs carry maxLength bounds
    const { unmount: unmountNotify } = render(
      <NotificationAndNetDrawer
        open
        initialTab="notify"
        onClose={vi.fn()}
        settings={baseSettings}
        onSaveSettings={onSaveSettings}
        bridge={bridge}
      />,
    );
    const drawerNotify = screen.getByRole('dialog', { name: '通知与网络配置抽屉' });
    for (const label of [
      'PushPlus Token',
      '喵提醒双保险 ID',
      '飞书 Webhook 地址',
      'WxPusher AppToken',
      'WxPusher UID',
      'ntfy 私密频道名或地址',
      'CoinGlass API Key',
    ]) {
      const el = within(drawerNotify).getByLabelText(label) as HTMLInputElement;
      expect(el.maxLength, `${label} must set maxLength`).toBeGreaterThan(0);
    }
    unmountNotify();

    // Verify readonly Binance API inputs carry maxLength bounds
    const { unmount: unmountApi } = render(
      <NotificationAndNetDrawer
        open
        initialTab="api"
        onClose={vi.fn()}
        settings={baseSettings}
        onSaveSettings={onSaveSettings}
        bridge={bridge}
      />,
    );
    const drawerApi = screen.getByRole('dialog', { name: '通知与网络配置抽屉' });
    for (const label of ['Binance 只读 API Key', 'Binance 只读 API Secret']) {
      const el = within(drawerApi).getByLabelText(label) as HTMLInputElement;
      expect(el.maxLength, `${label} must set maxLength`).toBeGreaterThan(0);
    }
    unmountApi();

    // Custom proxy validation must reject missing port and extra path/query/hash
    render(
      <NotificationAndNetDrawer
        open
        initialTab="network"
        onClose={vi.fn()}
        settings={baseSettings}
        onSaveSettings={onSaveSettings}
        bridge={bridge}
      />,
    );
    const drawerNet = screen.getByRole('dialog', { name: '通知与网络配置抽屉' });
    await user.click(within(drawerNet).getByLabelText('固定自定义代理地址'));
    const proxyInput = within(drawerNet).getByLabelText('自定义代理地址') as HTMLInputElement;
    expect(proxyInput.maxLength).toBeGreaterThan(0);

    for (const badProxy of [
      'http://127.0.0.1',
      'http://127.0.0.1:7890/extra',
      'http://127.0.0.1:7890?a=1',
      'http://127.0.0.1:7890#frag',
    ]) {
      await user.clear(proxyInput);
      await user.type(proxyInput, badProxy);
      await user.click(within(drawerNet).getByRole('button', { name: '应用' }));
      expect(onSaveSettings).not.toHaveBeenCalled();
    }
  }, 15000);

  it('disables MemeRadarTab snipe button using candKey while snipe request is in flight', async () => {
    const user = userEvent.setup();
    let resolveSnipe!: (val: MemeRadarDashboardState) => void;
    const snipePromise = new Promise<MemeRadarDashboardState>((resolve) => {
      resolveSnipe = resolve;
    });
    const baseMemeState: MemeRadarDashboardState = {
      config: {
        chain: 'All',
        auto_scan_enabled: false,
        auto_paper_snipe: false,
        initial_capital_usdt: 500,
        budget_per_snipe_usdt: 50,
        min_liquidity_usd: 15000,
        min_fdv_usd: 30000,
        max_fdv_usd: 5000000,
        min_score: 65,
        stop_loss_pct: 35,
        double_take_half: true,
        max_open_dogs: 5,
      },
      candidates: [
        {
          chain: 'solana',
          token_address: 'So1GoldenDogSample1111111111111111111111111',
          pair_address: 'PairSolGolden111',
          symbol: 'GOLDDOG',
          name: 'Golden Dog Sandbox',
          price_usd: 0.0042,
          liquidity_usd: 82000,
          fdv_usd: 420000,
          vol_h1_usd: 195000,
          vol_h24_usd: 680000,
          price_change_m5_pct: 14.5,
          price_change_h1_pct: 64.0,
          buys_m5: 24,
          sells_m5: 11,
          buys_h1: 142,
          sells_h1: 78,
          pair_age_hours: 3.5,
          score: 88,
          grade: 'S',
          reasons: ['流动性健康'],
          audit: {
            provider: 'RugCheck',
            is_honeypot: false,
            mintable: false,
            freezable: false,
            buy_tax_pct: 0,
            sell_tax_pct: 0,
            risk_flags: [],
            passed: true,
          },
          dex_url: 'https://dexscreener.com/solana/PairSolGolden111',
          scanned_at_ms: 1700000000000,
        },
      ],
      portfolio: {
        initial_capital_usdt: 500,
        cash_usdt: 500,
        equity_usdt: 500,
        realized_pnl_usdt: 0,
        open_positions: [],
        closed_trades: [],
      },
      last_scan_ms: 1700000000000,
      last_error: null,
    };

    const bridge: BcmBridge = {
      ...defaultBridge,
      getMemeRadarState: vi.fn().mockResolvedValue(baseMemeState),
      paperSnipeGoldenDog: vi.fn().mockReturnValue(snipePromise),
    };

    render(<MemeRadarTab bridge={bridge} />);

    const snipeBtn = await screen.findByRole('button', { name: '模拟冲狗' });
    await user.click(snipeBtn);

    const pendingBtn = await screen.findByRole('button', { name: '下单中...' });
    expect(pendingBtn).toBeDisabled();

    resolveSnipe(baseMemeState);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '模拟冲狗' })).toBeEnabled();
    });
  }, 15000);
});
