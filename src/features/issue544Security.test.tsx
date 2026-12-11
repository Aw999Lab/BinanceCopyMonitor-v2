import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type { BcmBridge } from '../bridge/types';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { NotificationAndNetDrawer } from './settings/NotificationAndNetDrawer';
import { AutoStrategyView } from './strategy/AutoStrategyView';

describe('Issue #544 frontend decimal, security & error feedback regressions', () => {
  it('rejects comma-decimal ("100,5") and hex ("0x10") inputs in FuturesWorkspaceView copy sizer', async () => {
    const user = userEvent.setup();
    const [settings, initialTicks] = await Promise.all([
      defaultBridge.getSettings(),
      defaultBridge.getInitialTicks(),
    ]);
    const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

    render(
      <FuturesWorkspaceView
        bridge={defaultBridge}
        settings={settings}
        activeSymbol="BTCUSDT"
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

    const capitalInput = screen.getByLabelText('我的参考本金');
    await user.clear(capitalInput);
    await user.type(capitalInput, '100,5');
    expect(screen.getByText(/参考本金需在 0 至/)).toBeInTheDocument();

    await user.clear(capitalInput);
    await user.type(capitalInput, '0x10');
    expect(screen.getByText(/参考本金需在 0 至/)).toBeInTheDocument();
  }, 15000);

  it('rejects "100,5" and "0x10" in AnomalyRadarView price alert & threshold config without 10x miscalculation', async () => {
    const user = userEvent.setup();
    const ruleConfig = await defaultBridge.getAnomalyRuleConfig();
    const upsertPriceAlertRule = vi.fn().mockResolvedValue([]);
    const saveAnomalyRuleConfig = vi.fn().mockImplementation(async (cfg) => cfg);
    const bridge: BcmBridge = {
      ...defaultBridge,
      upsertPriceAlertRule,
      saveAnomalyRuleConfig,
    };

    render(
      <AnomalyRadarView
        bridge={bridge}
        activeSymbol="BTCUSDT"
        elfItems={[]}
        rules={[]}
        ruleConfig={ruleConfig}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /电话预警与异动阈值/ }));
    const priceInput = screen.getByLabelText('预警目标价格');
    await user.type(priceInput, '100,5');
    await user.click(screen.getByRole('button', { name: '添加点位电话预警' }));
    expect(screen.getByText(/有效预警目标价格/)).toBeInTheDocument();
    expect(upsertPriceAlertRule).not.toHaveBeenCalled();

    await user.clear(priceInput);
    await user.type(priceInput, '0x10');
    await user.click(screen.getByRole('button', { name: '添加点位电话预警' }));
    expect(upsertPriceAlertRule).not.toHaveBeenCalled();

    const oiInput = screen.getByLabelText('5m OI 持仓突增阈值 (%)');
    await user.clear(oiInput);
    await user.type(oiInput, '10,5');
    await user.click(screen.getByRole('button', { name: '保存短线精灵阈值配置' }));
    await waitFor(() => {
      expect(saveAnomalyRuleConfig).toHaveBeenCalledTimes(1);
    });
    expect(saveAnomalyRuleConfig.mock.calls[0][0].oi_surge_5m_pct).toBe(3.0);
  }, 15000);

  it('guards AutoStrategyView closed_trades net PnL against non-finite values and validates catalyst_note before save', async () => {
    const user = userEvent.setup();
    const baseStrategy = await defaultBridge.getStrategyState();
    const saveStrategyConfig = vi.fn().mockResolvedValue(baseStrategy);
    const corruptedState = {
      ...baseStrategy,
      config: {
        ...baseStrategy.config,
        preset: 'EventDrivenAoying' as const,
      },
      portfolio: {
        ...baseStrategy.portfolio,
        closed_trades: [
          ...baseStrategy.portfolio.closed_trades.slice(0, 1),
          {
            ...baseStrategy.portfolio.closed_trades[0],
            id: 'corrupt-nan-trade',
            pnl_usdt: Number.NaN,
          },
        ],
      },
    };
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(corruptedState),
      saveStrategyConfig,
    };

    render(<AutoStrategyView bridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByText(/累计净盈亏/)).toBeInTheDocument();
    });
    expect(screen.getByText(/累计净盈亏/).parentElement?.textContent).toContain('+29.32U');

    const noteInput = screen.getByLabelText('核心事件催化剂笔记');
    fireEvent.change(noteInput, { target: { value: 'a'.repeat(401) } });
    await user.click(screen.getByRole('button', { name: '仅保存配置 / 停止托管' }));
    expect(screen.getByText(/事件催化备注长度不得超过 400/)).toBeInTheDocument();
    expect(saveStrategyConfig).not.toHaveBeenCalled();

    fireEvent.change(noteInput, { target: { value: 'bad\u0007note' } });
    await user.click(screen.getByRole('button', { name: '仅保存配置 / 停止托管' }));
    expect(screen.getByText(/事件催化备注不得包含换行或控制字符/)).toBeInTheDocument();
    expect(saveStrategyConfig).not.toHaveBeenCalled();
  }, 15000);

  it('surfaces visible error feedback when clicking quick enable-popup fails in App', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const saveSettings = vi.fn().mockRejectedValue(new Error('disk readonly'));
    const appBridge: BcmBridge = {
      ...defaultBridge,
      getRuntimeProfile: vi.fn().mockResolvedValue({
        profile: null,
        sandbox: false,
        has_tray: true,
        has_alert_overlay: false,
        app_version: '0.5.35',
        db_degraded: false,
      }),
      getSettings: vi.fn().mockResolvedValue({ ...baseSettings, popup_enabled: false }),
      saveSettings,
    };

    render(<App bridge={appBridge} />);
    await user.click(await screen.findByRole('button', { name: '数据与异动' }));
    await user.click(await screen.findByRole('tab', { name: /电话预警与异动阈值/ }));
    const enableBtn = await screen.findByRole('button', { name: '一键开启桌面弹窗' });
    await user.click(enableBtn);

    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalled();
      expect(screen.getByTestId('action-persist-warning')).toHaveTextContent(/开启桌面信号弹窗失败/);
    });
  }, 15000);

  it('displays non-blocking security caution when remote socks5:// proxy carries plaintext credentials in drawer', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();

    render(
      <NotificationAndNetDrawer
        open
        initialTab="network"
        onClose={vi.fn()}
        settings={baseSettings}
        settingsReady
        onSaveSettings={vi.fn(async () => {})}
        bridge={defaultBridge}
      />,
    );

    await user.click(screen.getByRole('radio', { name: /固定自定义代理地址/ }));
    const proxyInput = screen.getByLabelText('自定义代理地址');
    await user.clear(proxyInput);
    await user.type(proxyInput, 'socks5h://alice:pw@proxy.example.com:1080');

    expect(screen.getByTestId('custom-proxy-socks-warning')).toHaveTextContent(/SOCKS5|明文/);
  }, 15000);

  it('rejects hex/comma-decimal cooldown inputs in NotificationAndNetDrawer and resets safely to 300 (#544)', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const onSaveSettings = vi.fn(async () => {});

    render(
      <NotificationAndNetDrawer
        open
        initialTab="notify"
        onClose={vi.fn()}
        settings={{ ...baseSettings, phone_cooldown_secs: 420 }}
        settingsReady
        onSaveSettings={onSaveSettings}
        bridge={defaultBridge}
      />,
    );

    const cooldownInput = screen.getByLabelText('同标的防轰炸冷却秒数') as HTMLInputElement;
    await user.clear(cooldownInput);
    await user.type(cooldownInput, '0x10');
    fireEvent.blur(cooldownInput);
    expect(cooldownInput.value).toBe('300');
    await waitFor(() => {
      expect(onSaveSettings).toHaveBeenCalledWith(expect.objectContaining({ phone_cooldown_secs: 300 }));
    });
  }, 15000);
});
