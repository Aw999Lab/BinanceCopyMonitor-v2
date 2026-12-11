import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type {
  AnomalyRuleConfig,
  AppSettings,
  BcmBridge,
  MemeRadarDashboardState,
  PositionComparisonReport,
  PriceAlertRule,
  SecretStatus,
} from '../bridge/types';
import { DEMO_TRADER_SNAPSHOTS } from '../bridge/demoFixtures';
import { formatAxisTimestamp } from './futures/FuturesWorkspaceView';
import { PersonalComparePanel } from './futures/PersonalComparePanel';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { NotificationAndNetDrawer } from './settings/NotificationAndNetDrawer';
import { AutoStrategyView } from './strategy/AutoStrategyView';
import { MemeRadarTab } from './strategy/MemeRadarTab';
import { AlertOverlayApp } from '../windows/alert-overlay/AlertOverlayApp';

const BASE_SETTINGS: AppSettings = {
  theme: 'Dark',
  proxy_mode: { kind: 'direct_first_auto' },
  phone_cooldown_secs: 300,
  tts_enabled: true,
  popup_enabled: false,
  feishu_enabled: false,
  wechat_pushplus_enabled: false,
  wxpusher_enabled: false,
  voice_phone_provider: 'PushPlusVoice',
  voice_phone_enabled: false,
  personal_readonly_api_enabled: true,
  ntfy_enabled: false,
  alert_sound_mode: 'chime_and_voice',
  android_bg_keepalive_enabled: false,
};

const EMPTY_SECRETS: SecretStatus = {
  has_feishu_webhook: false,
  has_pushplus_token: false,
  has_wxpusher_app_token: false,
  has_wxpusher_uid: false,
  has_miaotixing_id: false,
  has_ntfy_topic_url: false,
  has_coinglass_api_key: false,
  has_binance_readonly_api_key: false,
  has_binance_readonly_api_secret: false,
  has_binance_testnet_api_key: false,
  has_binance_testnet_api_secret: false,
  has_ai_filter_api_key: false,
  feishu_webhook_masked: '',
  pushplus_token_masked: '',
  wxpusher_app_token_masked: '',
  wxpusher_uid_masked: '',
  miaotixing_id_masked: '',
  ntfy_topic_url_masked: '',
  coinglass_api_key_masked: '',
  binance_readonly_api_key_masked: '',
  binance_readonly_api_secret_masked: '',
  binance_testnet_api_key_masked: '',
  binance_testnet_api_secret_masked: '',
  ai_filter_api_key_masked: '',
  secret_storage_backend: 'MockVault',
};

const DEFAULT_ANOMALY_CFG: AnomalyRuleConfig = {
  rapid_move_1m_pct: 2.2,
  rapid_move_5m_pct: 4.0,
  volume_surge_mult: 3.5,
  whale_trade_usdt: 500_000,
  single_liq_usdt: 100_000,
  cascade_liq_60s_usdt: 500_000,
  extreme_funding_pct: 0.1,
  oi_surge_5m_pct: 3.0,
  symbol_cooldown_secs: 300,
  phone_on_rapid_move: true,
  phone_on_liquidation_cascade: true,
  phone_on_oi_funding: false,
};

describe('Issues #602 & #575 regressions', () => {
  it('blocks starting BinanceTestnet without saved keys, isolates Testnet labels, and confirms kill/reset', async () => {
    const user = userEvent.setup();
    const baseState = await defaultBridge.getStrategyState();
    const saveStrategyConfig = vi.fn(async (cfg) => ({ ...baseState, config: cfg }));
    const triggerStrategyKillSwitch = vi.fn(async () => baseState);
    const resetPaperPortfolio = vi.fn(async (cap) => ({
      ...baseState,
      config: {
        ...baseState.config,
        mode: 'BinanceTestnet' as const,
        risk: { ...baseState.config.risk, initial_capital_usdt: cap },
      },
    }));
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(baseState),
      getSecretStatus: vi.fn().mockResolvedValue(EMPTY_SECRETS),
      saveStrategyConfig,
      triggerStrategyKillSwitch,
      resetPaperPortfolio,
    };

    render(<AutoStrategyView bridge={bridge} />);

    const modeSelect = await screen.findByLabelText('执行模式');
    await user.selectOptions(modeSelect, 'BinanceTestnet');

    // Testnet wording isolation
    expect(screen.getByLabelText('Testnet 重置风控基准')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '解除熔断 / 重置基准' })).toBeInTheDocument();
    expect(screen.getByText('3. Testnet 测试网账户与当前持仓')).toBeInTheDocument();

    // Missing Testnet keys blocks auto-start and expands API drawer
    await user.click(screen.getByRole('button', { name: '开启自动托管' }));
    expect(saveStrategyConfig).not.toHaveBeenCalled();
    expect(await screen.findByText(/请先配置并保存 Binance Testnet API Key 与 Secret/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('输入 Testnet API Key（仅测试网）')).toBeInTheDocument();

    // Kill switch requires 2-step confirm and supports cancel
    await user.click(screen.getByRole('button', { name: '紧急一键全平' }));
    expect(triggerStrategyKillSwitch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(triggerStrategyKillSwitch).not.toHaveBeenCalled();

    // Reset requires 2-step confirm
    await user.click(screen.getByRole('button', { name: '解除熔断 / 重置基准' }));
    expect(resetPaperPortfolio).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认重置' }));
    await waitFor(() => expect(resetPaperPortfolio).toHaveBeenCalledTimes(1));
  }, 15000);

  it('surfaces 4x take-profit and >=2.5x peak trailing stop badges in MemeRadarTab', async () => {
    const baseMeme = await defaultBridge.getMemeRadarState();
    const stateWith4x: MemeRadarDashboardState = {
      ...baseMeme,
      portfolio: {
        ...baseMeme.portfolio,
        open_positions: [
          {
            id: 'meme-4x',
            chain: 'solana',
            token_address: 'So1TestQuad1111111111111111111111111111111',
            symbol: 'PEAKDOG',
            name: 'Peak Dog',
            entry_price_usd: 0.001,
            current_price_usd: 0.0042,
            qty: 12500,
            cost_usdt: 50,
            realized_usdt: 85,
            doubled_principal_out: true,
            quad_take_profit_done: true,
            peak_price_usd: 0.0045,
            stop_loss_price_usd: 0.00315,
            buy_tax_pct: 0,
            sell_tax_pct: 0,
            unrealized_pnl_usdt: 52.5,
            unrealized_pnl_pct: 105,
            dex_url: 'https://dexscreener.com/solana/peakdog',
            opened_at_ms: 1700000000000,
          },
        ],
      },
    };
    const bridge: BcmBridge = {
      ...defaultBridge,
      getMemeRadarState: vi.fn().mockResolvedValue(stateWith4x),
    };

    render(<MemeRadarTab bridge={bridge} />);

    expect(await screen.findByText('已翻倍出本')).toBeInTheDocument();
    expect(screen.getByText('已4x阶梯止盈')).toBeInTheDocument();
    expect(screen.getByText('移动止损中 (峰值回撤30%)')).toBeInTheDocument();
    expect(screen.getByText(/峰值 \$0\.0045/)).toBeInTheDocument();

    // Non-zero sell_tax_pct raises tax_adj_entry matching Rust onchain.rs (0.001 / (1 * 0.5) = 0.002 -> 2.5x = 0.005 > 0.0045)
    const stateWithSellTax: MemeRadarDashboardState = {
      ...stateWith4x,
      portfolio: {
        ...stateWith4x.portfolio,
        open_positions: [
          {
            ...stateWith4x.portfolio.open_positions[0],
            id: 'meme-sell-tax',
            sell_tax_pct: 50,
            peak_price_usd: 0.0045,
          },
        ],
      },
    };
    const bridgeSellTax: BcmBridge = {
      ...defaultBridge,
      getMemeRadarState: vi.fn().mockResolvedValue(stateWithSellTax),
    };
    const { container: sellTaxContainer } = render(<MemeRadarTab bridge={bridgeSellTax} />);
    await within(sellTaxContainer).findByText('已翻倍出本');
    expect(within(sellTaxContainer).queryByText('移动止损中 (峰值回撤30%)')).not.toBeInTheDocument();
  }, 15000);

  it('requires 2-step confirmation for deleting price rules and resetting anomaly defaults, and renders funding countdown', async () => {
    const user = userEvent.setup();
    const deletePriceAlertRule = vi.fn().mockResolvedValue([]);
    const saveAnomalyRuleConfig = vi.fn(async (cfg) => cfg);
    const rules: PriceAlertRule[] = [
      {
        id: 'rule-1',
        symbol: 'BTCUSDT',
        condition: 'CrossAbove',
        target_price: 110_000,
        note: '测试预警',
        enabled: true,
        one_shot: true,
        phone_call_enabled: true,
        triggered_at_ms: null,
        created_at_ms: 1_700_000_000_000,
      },
    ];
    const baseOv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    const ovWithFunding = {
      ...baseOv,
      next_funding_time_ms: Date.now() + 3_725_000,
      funding_info_warning: '资金费率结算周期接口 (/fapi/v1/fundingInfo) 暂不可用',
    };
    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview: vi.fn().mockResolvedValue(ovWithFunding),
      deletePriceAlertRule,
      saveAnomalyRuleConfig,
    };

    render(
      <AnomalyRadarView
        bridge={bridge}
        elfItems={[]}
        rules={rules}
        ruleConfig={DEFAULT_ANOMALY_CFG}
        voicePhoneEnabled={false}
        popupEnabled={true}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
        proxyMode={{ kind: 'direct_first_auto' }}
      />,
    );

    expect(await screen.findByLabelText('距下次资金费率结算倒计时')).toBeInTheDocument();
    expect(screen.getByText(/8h结算 \(降级\)/)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /电话预警与异动阈值/ }));

    await user.click(screen.getByRole('button', { name: '删除 BTCUSDT 点位预警' }));
    expect(deletePriceAlertRule).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认删除 BTCUSDT 点位预警' }));
    await waitFor(() => expect(deletePriceAlertRule).toHaveBeenCalledWith('rule-1'));

    await user.click(screen.getByRole('button', { name: '恢复默认阈值' }));
    expect(saveAnomalyRuleConfig).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认恢复默认' }));
    await waitFor(() => expect(saveAnomalyRuleConfig).toHaveBeenCalledTimes(1));
  }, 15000);

  it('requires 2-step confirmation for clearing PushPlus/Miaotixing/Personal API keys and surfaces data_warning', async () => {
    const user = userEvent.setup();
    const saveSecret = vi.fn().mockResolvedValue(undefined);
    const saveSecretsBatch = vi.fn().mockResolvedValue(undefined);
    const secretsConfigured: SecretStatus = {
      ...EMPTY_SECRETS,
      has_pushplus_token: true,
      pushplus_token_masked: 'pp****12',
      has_feishu_webhook: true,
      feishu_webhook_masked: 'fs****99',
      has_coinglass_api_key: true,
      coinglass_api_key_masked: 'cg****88',
      has_miaotixing_id: true,
      miaotixing_id_masked: 'mt****34',
      has_binance_readonly_api_key: true,
      binance_readonly_api_key_masked: 'bn****56',
      has_binance_readonly_api_secret: true,
      binance_readonly_api_secret_masked: 'sec****78',
    };
    const bridge: BcmBridge = {
      ...defaultBridge,
      saveSecret,
      saveSecretsBatch,
      getSecretStatus: vi.fn().mockResolvedValue(secretsConfigured),
      getPersonalAccountSnapshot: vi.fn().mockResolvedValue({
        wallet_balance_usdt: 1000,
        margin_balance_usdt: 1000,
        available_balance_usdt: 800,
        unrealized_pnl_usdt: 0,
        total_notional_usdt: 0,
        effective_leverage: 0,
        positions: [],
        fetched_at_ms: Date.now(),
        data_warning: '持仓风险明细 (/fapi/v2/positionRisk) 拉取失败，强平价暂不可用',
      }),
    };

    const { rerender } = render(
      <NotificationAndNetDrawer
        open
        initialTab="notify"
        onClose={vi.fn()}
        bridge={bridge}
        settings={BASE_SETTINGS}
        settingsReady
        onSaveSettings={vi.fn().mockResolvedValue(undefined)}
        initialEndpoints={[]}
        onEndpointsUpdated={vi.fn()}
        initialSecretStatus={secretsConfigured}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '清除 PushPlus 密钥' }));
    expect(saveSecret).not.toHaveBeenCalled();
    expect(saveSecretsBatch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认清除 PushPlus 密钥' }));
    await waitFor(() =>
      expect(saveSecret).toHaveBeenCalledWith('pushplus_token', ''),
    );

    await user.click(screen.getByRole('button', { name: '清除喵提醒密钥' }));
    expect(saveSecret).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '确认清除喵提醒密钥' }));
    await waitFor(() =>
      expect(saveSecret).toHaveBeenCalledWith('miaotixing_id', ''),
    );

    await user.click(screen.getByRole('button', { name: '清除飞书 Webhook' }));
    expect(saveSecret).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: '确认清除飞书 Webhook' }));
    await waitFor(() =>
      expect(saveSecret).toHaveBeenCalledWith('feishu_webhook', ''),
    );

    await user.click(screen.getByRole('button', { name: '清除 CoinGlass Key' }));
    expect(saveSecret).toHaveBeenCalledTimes(3);
    await user.click(screen.getByRole('button', { name: '确认清除 CoinGlass Key' }));
    await waitFor(() =>
      expect(saveSecret).toHaveBeenCalledWith('coinglass_api_key', ''),
    );

    rerender(
      <NotificationAndNetDrawer
        open
        initialTab="api"
        onClose={vi.fn()}
        bridge={bridge}
        settings={BASE_SETTINGS}
        settingsReady
        onSaveSettings={vi.fn().mockResolvedValue(undefined)}
        initialEndpoints={[]}
        onEndpointsUpdated={vi.fn()}
        initialSecretStatus={secretsConfigured}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '测试只读连接' }));
    expect(await screen.findByText(/持仓风险明细 \(\/fapi\/v2\/positionRisk\) 拉取失败/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清除个人 API 密钥' }));
    expect(saveSecretsBatch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认清除个人 API 密钥' }));
    await waitFor(() =>
      expect(saveSecretsBatch).toHaveBeenCalledWith([
        { key: 'binance_readonly_api_key', value: '' },
        { key: 'binance_readonly_api_secret', value: '' },
      ]),
    );

    // PersonalComparePanel also surfaces data_warning
    const report: PositionComparisonReport = {
      trader_portfolio_id: 'p1',
      trader_nickname: 'Tester',
      copy_ratio: 1,
      personal_margin_balance_usdt: 1000,
      trader_margin_balance_usdt: 1000,
      personal_effective_leverage: 1,
      trader_effective_leverage: 1,
      matched_count: 0,
      warning_count: 0,
      rows: [],
      computed_at_ms: Date.now(),
      data_warning: '持仓风险明细拉取失败，强平价暂不可用',
    };
    render(
      <PersonalComparePanel
        personalReadonlyApiEnabled
        comparisonReport={report}
        compareError={null}
        comparingPersonal={false}
        hasTargetComparePid
        activeBenchNickname="Tester"
        copyRatio={1}
        onRunPersonalComparison={vi.fn()}
        onChangeSymbol={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );
    expect(screen.getByText(/降级提示：持仓风险明细拉取失败/)).toBeInTheDocument();
  }, 15000);

  it('guards formatAxisTimestamp, shows funding countdown, clears stale trader overlay on cross-page jump, and jumps from AlertOverlayApp', async () => {
    const user = userEvent.setup();
    expect(formatAxisTimestamp(Number.NaN, '15m')).toBe('--');
    expect(formatAxisTimestamp(0, '1h')).toBe('--');
    expect(formatAxisTimestamp(-100, '1d')).toBe('--');
    expect(formatAxisTimestamp(1_700_000_000_000, '15m')).toMatch(/^\d{2}:\d{2}$/);

    // Standalone AlertOverlayApp exposes jump button and calls dismissOverlay(id, sym)
    const dismissOverlay = vi.fn().mockResolvedValue(undefined);
    const alertEv = {
      id: 'ov-jump-1',
      category: 'ShortTermElf' as const,
      severity: 'Important' as const,
      cooldown_key: 'elf:SOLUSDT',
      title: 'SOLUSDT 急速突破',
      summary: '1分钟涨幅 +3.1%',
      symbol: 'SOLUSDT',
      timestamp_ms: Date.now(),
    };
    const overlayBridge: BcmBridge = {
      ...defaultBridge,
      getOverlayTheme: vi.fn().mockResolvedValue('Dark'),
      getOverlayPendingAlerts: vi.fn().mockResolvedValue([alertEv]),
      dismissOverlay,
      onAlertOverlaySync: vi.fn().mockResolvedValue(() => {}),
    };
    const { unmount } = render(<AlertOverlayApp bridge={overlayBridge} />);
    const jumpBtn = await screen.findByRole('button', { name: /查看 SOLUSDT K线/ });
    await user.click(jumpBtn);
    expect(dismissOverlay).toHaveBeenCalledWith('ov-jump-1', 'SOLUSDT');
    unmount();

    // Main App: jumping from trader detail enables showTraderOverlay; jumping via overlay clears showTraderOverlay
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
    const baseOv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    let overlayJumpCb: ((sym: string) => void) | undefined;
    const appBridge: BcmBridge = {
      ...defaultBridge,
      listWatchedTraders: vi.fn().mockResolvedValue([]),
      queryCopyLobby: vi.fn().mockResolvedValue(baseLobby),
      getTraderSnapshot: vi.fn().mockResolvedValue(firstSnap),
      getDerivativesOverview: vi.fn().mockResolvedValue({
        ...baseOv,
        next_funding_time_ms: Date.now() + 5_000_000,
      }),
      onOverlayJumpSymbol: vi.fn().mockImplementation(async (cb) => {
        overlayJumpCb = cb;
        return () => {};
      }),
    };

    render(<App bridge={appBridge} />);

    // Futures header shows funding countdown
    expect(await screen.findByLabelText('距下次资金费率结算倒计时')).toBeInTheDocument();

    // Enable trader overlay via LeadTraderDetailView jump
    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    const detailBtns = await screen.findAllByRole('button', { name: /穿透详情/ });
    await user.click(detailBtns[0]);
    await user.click(await screen.findByRole('button', { name: '在合约K线叠图与算仓查看' }));
    const overlayChk = (await screen.findByLabelText('带单员均价与强平线')) as HTMLInputElement;
    expect(overlayChk.checked).toBe(true);

    // Jump from Square / overlay clears stale showTraderOverlay
    await waitFor(() => expect(overlayJumpCb).toBeDefined());
    await act(async () => {
      overlayJumpCb!('SOLUSDT');
    });
    const overlayChkAfter = (await screen.findByLabelText('带单员均价与强平线')) as HTMLInputElement;
    expect(overlayChkAfter.checked).toBe(false);
    expect(within(document.body).getByLabelText('切换合约交易对')).toBeInTheDocument();
  }, 15000);
});
