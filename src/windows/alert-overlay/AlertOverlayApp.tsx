import { useEffect, useState } from 'react';
import { defaultBridge } from '../../bridge/client';
import type { AlertEvent, BcmBridge } from '../../bridge/types';
import '../../design-system/base-tokens.css';
import { SignalToast } from './SignalToast';

/**
 * Lightweight standalone window entry for `#alert-overlay`.
 * Isolated from main terminal feature modules so the overlay window never parses or loads them.
 */
export function AlertOverlayApp({ bridge = defaultBridge }: { bridge?: BcmBridge }) {
  const [activeToast, setActiveToast] = useState<AlertEvent | null>(null);

  useEffect(() => {
    let mounted = true;
    let settingsEventReceived = false;
    let unlistenAlerts: (() => void) | undefined;
    let unlistenSilentAlerts: (() => void) | undefined;
    let unlistenSettingsUpdated: (() => void) | undefined;

    const loadTheme = bridge.getOverlayTheme
      ? bridge.getOverlayTheme()
      : bridge.getSettings().then((s) => s.theme);

    void loadTheme
      .then((theme) => {
        if (!mounted || settingsEventReceived) return;
        document.documentElement.setAttribute(
          'data-theme',
          theme === 'Light' ? 'light' : 'dark',
        );
      })
      .catch((err) => {
        console.warn('[bcm] alert-overlay getOverlayTheme failed:', err);
        if (!mounted || settingsEventReceived) return;
        const prefersLight =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-color-scheme: light)').matches;
        document.documentElement.setAttribute('data-theme', prefersLight ? 'light' : 'dark');
      });

    void bridge
      .onSettingsUpdated?.((s) => {
        if (!mounted) return;
        settingsEventReceived = true;
        document.documentElement.setAttribute(
          'data-theme',
          s.theme === 'Light' ? 'light' : 'dark',
        );
      })
      ?.then(
        (fn) => {
          if (!mounted) {
            fn();
          } else {
            unlistenSettingsUpdated = fn;
          }
        },
        (err) => {
          console.warn('[bcm] alert-overlay onSettingsUpdated subscribe failed:', err);
        },
      );

    void bridge
      .onAlertEvent((ev) => {
        if (mounted) setActiveToast(ev);
      })
      .then(
        (fn) => {
          if (!mounted) {
            fn();
          } else {
            unlistenAlerts = fn;
          }
        },
        (err) => {
          console.warn('[bcm] alert-overlay onAlertEvent subscribe failed:', err);
        },
      );

    void bridge
      .onAlertToastSilentUpdate((ev) => {
        if (mounted) setActiveToast(ev);
      })
      .then(
        (fn) => {
          if (!mounted) {
            fn();
          } else {
            unlistenSilentAlerts = fn;
          }
        },
        (err) => {
          console.warn('[bcm] alert-overlay onAlertToastSilentUpdate subscribe failed:', err);
        },
      );

    return () => {
      mounted = false;
      unlistenSettingsUpdated?.();
      unlistenAlerts?.();
      unlistenSilentAlerts?.();
    };
  }, [bridge]);

  const fallbackAlert: AlertEvent = activeToast ?? {
    id: 'overlay-ready',
    category: 'SystemTest',
    severity: 'CriticalPhone',
    cooldown_key: 'ready',
    title: '置顶信号悬浮窗已就绪',
    summary: '监控到带单员开平仓或短线精灵异动时将毫秒级置顶弹出。',
    symbol: 'BTCUSDT',
    timestamp_ms: Date.now(),
  };

  return (
    <SignalToast
      event={fallbackAlert}
      standalone
      onDismiss={() =>
        void bridge.dismissOverlay().catch((err) => {
          console.warn('[bcm] alert-overlay dismissOverlay failed:', err);
        })
      }
    />
  );
}
