import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type {
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  BcmBridge,
  RuntimeProfileInfo,
} from '../bridge/types';
import {
  COPY_SIZER_STORAGE_KEY,
  loadCopySizerPrefs,
} from './futures/copySizing';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { NotificationAndNetDrawer } from './settings/NotificationAndNetDrawer';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeUpdateAvailableInfo(): AppUpdateInfo {
  return {
    current_version: '0.5.35',
    latest_version: '0.5.36',
    update_available: true,
    supported: true,
    release_notes: '修复稳定性问题',
    release_url: 'https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.36',
    published_at: null,
  };
}

describe('Issue #583 frontend update lock, copy sizer hydration, deferred theme & resume cleanup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('prevents concurrent installAppUpdate on rapid double-click, ignores late progress, and clamps progress percent', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const installDef = createDeferred<boolean>();
    const installAppUpdate = vi.fn().mockImplementation(() => installDef.promise);
    let emitProgress: ((p: AppUpdateProgress) => void) | undefined;

    const appBridge: BcmBridge = {
      ...defaultBridge,
      getRuntimeProfile: vi.fn().mockResolvedValue({
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.35',
        db_degraded: false,
      }),
      checkAppUpdate: vi.fn().mockResolvedValue(makeUpdateAvailableInfo()),
      installAppUpdate,
      onAppUpdateProgress: vi.fn().mockImplementation(async (cb) => {
        emitProgress = cb;
        return () => {};
      }),
    };

    render(<App bridge={appBridge} />);
    await waitFor(() => {
      expect(appBridge.checkAppUpdate).toHaveBeenCalledTimes(1);
    });

    await user.click(
      screen.getByRole('button', { name: '系统设置（通知、网络代理、只读 API 与版本更新）' }),
    );
    const drawer = await screen.findByRole('dialog', { name: '通知与网络配置抽屉' });
    await user.click(within(drawer).getByRole('tab', { name: '版本更新' }));

    const updateBtn = await within(drawer).findByRole('button', { name: '立即在线更新并重启' });
    await user.click(updateBtn);
    const confirmBtn = await within(drawer).findByRole('button', { name: '确认下载并安装' });

    // Rapid same-tick double click must only trigger one installAppUpdate call
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(installAppUpdate).toHaveBeenCalledTimes(1);

    // Out-of-range progress percent must be clamped to [0, 100]
    act(() => {
      emitProgress?.({ downloaded_bytes: 1500, total_bytes: 1000, percent: 150 });
    });
    const bar = await within(drawer).findByRole('progressbar', { name: '在线更新下载进度' });
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    const fill = bar.firstElementChild as HTMLElement | null;
    expect(fill?.style.width).toBe('100%');

    // Reject install -> clears progress, and a late progress event must NOT resurrect progress bar
    await act(async () => {
      installDef.reject(new Error('download aborted'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(within(drawer).queryByRole('progressbar', { name: '在线更新下载进度' })).not.toBeInTheDocument();
    });

    act(() => {
      emitProgress?.({ downloaded_bytes: 500, total_bytes: 1000, percent: 50 });
    });
    expect(within(drawer).queryByRole('progressbar', { name: '在线更新下载进度' })).not.toBeInTheDocument();

    // Direct drawer unit check for negative percent clamping
    render(
      <NotificationAndNetDrawer
        open
        initialTab="update"
        onClose={vi.fn()}
        settings={baseSettings}
        settingsReady
        onSaveSettings={vi.fn(async () => {})}
        bridge={defaultBridge}
        updateInfo={makeUpdateAvailableInfo()}
        installingUpdate
        updateProgress={{ downloaded_bytes: 10, total_bytes: 1000, percent: -15 }}
      />,
    );
    const bars = screen.getAllByRole('progressbar', { name: '在线更新下载进度' });
    expect(bars[bars.length - 1].getAttribute('aria-valuenow')).toBe('0');
    expect((bars[bars.length - 1].firstElementChild as HTMLElement | null)?.style.width).toBe('0%');
  }, 15000);

  it('serializes proxy-switch checkAppUpdate with manual checkingUpdateInFlightRef', async () => {
    const user = userEvent.setup();
    const firstCheckDef = createDeferred<AppUpdateInfo | null>();
    let checkCallCount = 0;
    const checkAppUpdate = vi.fn().mockImplementation(() => {
      checkCallCount += 1;
      if (checkCallCount === 1) return Promise.resolve(null);
      return firstCheckDef.promise;
    });

    const bridge: BcmBridge = {
      ...defaultBridge,
      getRuntimeProfile: vi.fn().mockResolvedValue({
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.35',
        db_degraded: false,
      }),
      checkAppUpdate,
      saveSettings: vi.fn(async (next) => next),
    };

    render(<App bridge={bridge} />);
    await waitFor(() => expect(checkAppUpdate).toHaveBeenCalledTimes(1));

    await user.click(
      screen.getByRole('button', { name: '系统设置（通知、网络代理、只读 API 与版本更新）' }),
    );
    const drawer = await screen.findByRole('dialog', { name: '通知与网络配置抽屉' });
    await user.click(within(drawer).getByRole('tab', { name: '版本更新' }));

    // Trigger manual check and keep it in-flight
    await user.click(within(drawer).getByRole('button', { name: '检查更新' }));
    expect(checkAppUpdate).toHaveBeenCalledTimes(2);

    // Switch proxy while manual check is in-flight -> must NOT start concurrent checkAppUpdate
    await user.click(within(drawer).getByRole('tab', { name: '免梯网络' }));
    await user.click(within(drawer).getByRole('radio', { name: '跟随本机系统代理' }));
    await waitFor(() => {
      expect(bridge.saveSettings).toHaveBeenCalled();
    });
    expect(checkAppUpdate).toHaveBeenCalledTimes(2);

    await act(async () => {
      firstCheckDef.resolve(null);
      await Promise.resolve();
    });
  }, 15000);

  it('preserves unedited localStorage copy sizer fields when editing one field before getRuntimeProfile resolves and switching tabs', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      COPY_SIZER_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        prefs: { capitalInput: '5000', copyRatio: 1.0, stopLossPctInput: '15' },
      }),
    );

    const profileDef = createDeferred<RuntimeProfileInfo>();
    const bridge: BcmBridge = {
      ...defaultBridge,
      getRuntimeProfile: vi.fn().mockImplementation(() => profileDef.promise),
    };

    render(<App bridge={bridge} />);

    // Before getRuntimeProfile resolves, edit ONLY capitalInput on futures tab
    const capitalInput = await screen.findByLabelText('我的参考本金');
    await user.clear(capitalInput);
    await user.type(capitalInput, '8888');

    // Switch away to copy tab before runtimeProfileLoaded becomes true
    await user.click(screen.getByRole('button', { name: '跟单交易' }));

    // Now getRuntimeProfile resolves
    await act(async () => {
      profileDef.resolve({
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.35',
        db_degraded: false,
      });
      await Promise.resolve();
    });

    // Switch back to futures tab
    await user.click(screen.getByRole('button', { name: '合约' }));

    await waitFor(() => {
      expect((screen.getByLabelText('我的参考本金') as HTMLInputElement).value).toBe('8888');
      expect(screen.getByRole('button', { name: '跟单比例 100%' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect((screen.getByLabelText('止损幅度假设') as HTMLInputElement).value).toBe('15');
    });

    expect(loadCopySizerPrefs(null)).toEqual({
      capitalInput: '8888',
      copyRatio: 1.0,
      stopLossPctInput: '15',
    });

    // Also verify staying on FuturesWorkspaceView while storageProfileReady transitions false -> true
    window.localStorage.setItem(
      COPY_SIZER_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        prefs: { capitalInput: '5000', copyRatio: 1.0, stopLossPctInput: '15' },
      }),
    );
    const baseSettings = await defaultBridge.getSettings();
    const { rerender } = render(
      <FuturesWorkspaceView
        bridge={defaultBridge}
        settings={baseSettings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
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
        storageProfile={null}
        storageProfileReady={false}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );
    const capitalInputs = screen.getAllByLabelText('我的参考本金');
    const inlineCapital = capitalInputs[capitalInputs.length - 1];
    await user.clear(inlineCapital);
    await user.type(inlineCapital, '7777');

    rerender(
      <FuturesWorkspaceView
        bridge={defaultBridge}
        settings={baseSettings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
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
        storageProfile={null}
        storageProfileReady={true}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(loadCopySizerPrefs(null)).toEqual({
        capitalInput: '7777',
        copyRatio: 1.0,
        stopLossPctInput: '15',
      });
    });
  }, 15000);

  it('shows read-only protection warning instead of quota error when copy sizer storage has a future schema version', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    window.localStorage.setItem(
      COPY_SIZER_STORAGE_KEY,
      JSON.stringify({
        version: 99,
        prefs: { capitalInput: '50000', copyRatio: 0.8, stopLossPctInput: '3.0' },
      }),
    );

    render(
      <FuturesWorkspaceView
        bridge={defaultBridge}
        settings={baseSettings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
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
        storageProfile={null}
        storageProfileReady={true}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/检测到高版本客户端写入的算仓偏好，已开启只读保护/)).toBeInTheDocument();
    });

    const capitalInput = screen.getByLabelText('我的参考本金');
    await user.clear(capitalInput);
    await user.type(capitalInput, '1234');

    expect(screen.getByText(/检测到高版本客户端写入的算仓偏好，已开启只读保护/)).toBeInTheDocument();
    expect(screen.queryByText(/存储空间受限或已禁用/)).not.toBeInTheDocument();
  }, 15000);

  it('protects deferred theme saveSettings with settingsSaveInFlightRef and resets settingsDirtyRef after theme save', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const diskDarkSettings: AppSettings = { ...baseSettings, theme: 'Dark' };

    const initialGetDef = createDeferred<AppSettings>();
    const deferredSaveDef = createDeferred<void>();
    const getSettings = vi
      .fn()
      .mockImplementationOnce(() => initialGetDef.promise)
      .mockResolvedValue(diskDarkSettings);
    const saveSettings = vi.fn().mockImplementation(() => deferredSaveDef.promise);

    const bridge: BcmBridge = {
      ...defaultBridge,
      getRuntimeProfile: vi.fn().mockResolvedValue({
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.35',
        db_degraded: true,
      }),
      retryOpenPersistentDb: vi.fn().mockResolvedValue({
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.35',
        db_degraded: false,
      }),
      getSettings,
      saveSettings,
    };

    render(<App bridge={bridge} />);

    // Toggle theme BEFORE getSettings() resolves -> queued in pendingThemeOverrideRef
    await user.click(screen.getByRole('button', { name: '切换主题' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Now initial getSettings resolves -> triggers deferred saveSettings(merged Light) which stays in-flight
    await act(async () => {
      initialGetDef.resolve(diskDarkSettings);
      await Promise.resolve();
    });
    expect(saveSettings).toHaveBeenCalledTimes(1);

    // While deferred saveSettings is still in-flight, user clicks retryOpenPersistentDb (forceDiskRefresh: true)
    const retryBtn = await screen.findByRole('button', { name: '重试打开磁盘库' });
    await user.click(retryBtn);

    // In-flight Light theme must NOT be overwritten by old diskDarkSettings!
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    await act(async () => {
      deferredSaveDef.resolve();
      await Promise.resolve();
    });

    // Part B: Verify handleToggleTheme resets settingsDirtyRef on success so subsequent non-force refresh works
    const bridge2: BcmBridge = {
      ...defaultBridge,
      getRuntimeProfile: vi.fn().mockResolvedValue({
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.35',
        db_degraded: true,
      }),
      retryOpenPersistentDb: vi.fn().mockResolvedValue({
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.35',
        db_degraded: true,
      }),
      getSettings: vi
        .fn()
        .mockResolvedValueOnce(diskDarkSettings)
        .mockResolvedValueOnce(diskDarkSettings),
      saveSettings: vi.fn().mockResolvedValue(undefined),
    };

    const view2 = render(<App bridge={bridge2} />);
    await waitFor(() => {
      expect(bridge2.getSettings).toHaveBeenCalledTimes(1);
    });
    await user.click(within(view2.container).getByRole('button', { name: '切换主题' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    await waitFor(() => {
      expect(bridge2.saveSettings).toHaveBeenCalledTimes(1);
    });
    // Retry DB returning db_degraded: true -> loadSettingsFromBridge({ forceDiskRefresh: false })
    // Must apply fresh getSettings() (diskDarkSettings) ONLY if settingsDirtyRef was cleared after theme save succeeded
    await user.click(within(view2.container).getByRole('button', { name: '重试打开磁盘库' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
  }, 15000);

  it('invalidates futures cache on online from non-futures tab, refreshes getInitialTicks on sleep wakeup, and cleans drag listeners on unmount', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const baseSnap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
    const baseDeriv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    const getFuturesMarketSnapshot = vi.fn().mockResolvedValue(baseSnap);
    const getDerivativesOverview = vi.fn().mockResolvedValue(baseDeriv);
    const getInitialTicks = vi.fn().mockResolvedValue([]);

    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot,
      getDerivativesOverview,
      getInitialTicks,
    };

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(getFuturesMarketSnapshot).toHaveBeenCalledTimes(1);
      expect(getInitialTicks).toHaveBeenCalledTimes(1);
    });

    // Switch to non-futures tab
    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    const snapCallsBeforeOnline = getFuturesMarketSnapshot.mock.calls.length;
    const derivCallsBeforeOnline = getDerivativesOverview.mock.calls.length;

    // Fire online while on non-futures tab -> must clear futures caches
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });

    // Switch back to futures -> must fetch fresh snapshot & derivatives rather than serving stale cache
    await user.click(screen.getByRole('button', { name: '合约' }));
    await waitFor(() => {
      expect(getFuturesMarketSnapshot.mock.calls.length).toBeGreaterThan(snapCallsBeforeOnline);
      expect(getDerivativesOverview.mock.calls.length).toBeGreaterThan(derivCallsBeforeOnline);
    });

    // Simulate 3-minute sleep wakeup via visibilitychange (no online event)
    const tickCallsBeforeWake = getInitialTicks.mock.calls.length;
    nowMs += 180_000;
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(getInitialTicks.mock.calls.length).toBeGreaterThan(tickCallsBeforeWake);
    });

    // Verify FuturesWorkspaceView cleans up window chart drag listeners on unmount
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { container, unmount } = render(
      <FuturesWorkspaceView
        bridge={defaultBridge}
        settings={baseSettings}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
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

    const chartStage = container.querySelector('.futures-chart-interactive') as HTMLElement | null;
    expect(chartStage).not.toBeNull();
    fireEvent.mouseDown(chartStage!, { button: 0, clientX: 120, clientY: 120 });

    removeSpy.mockClear();
    unmount();

    const removedEvents = removeSpy.mock.calls.map((c) => c[0]);
    expect(removedEvents).toContain('mousemove');
    expect(removedEvents).toContain('mouseup');
    expect(removedEvents).toContain('blur');
  }, 15000);
});
