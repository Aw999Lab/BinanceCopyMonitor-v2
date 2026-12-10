import { fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge } from '../../bridge/types';
import { AlertOverlayApp } from './AlertOverlayApp';
import { SignalToast } from './SignalToast';

describe('SignalToast theme contrast (#156) & Esc/overflow (#357)', () => {
  it('uses text-safe --color-PrimaryYellow instead of --color-BtnBg for CriticalPhone icon wrapper', () => {
    const { container } = render(
      <SignalToast
        event={{
          id: 'sig-156',
          category: 'TraderAction',
          severity: 'CriticalPhone',
          cooldown_key: 'test:BTCUSDT',
          title: 'BTCUSDT 重要告警',
          summary: '测试语音图标对比度',
          symbol: 'BTCUSDT',
          timestamp_ms: 1796426900000,
        }}
      />,
    );

    const iconSpan = container.querySelector('svg')?.parentElement;
    expect(iconSpan).not.toBeNull();
    expect(iconSpan).toHaveStyle({ color: 'var(--color-PrimaryYellow)' });
  });

  it('dismisses on Escape key and preserves overflowY: auto in standalone overlay (#357)', () => {
    const onDismiss = vi.fn();
    const { container } = render(
      <SignalToast
        standalone
        onDismiss={onDismiss}
        event={{
          id: 'sig-357',
          category: 'TraderAction',
          severity: 'Important',
          cooldown_key: 'test:ETHUSDT',
          title: 'ETHUSDT 突破提醒',
          summary: '长摘要溢出兜底校验',
          symbol: 'ETHUSDT',
          timestamp_ms: 1796426900000,
        }}
      />,
    );

    const alertEl = container.querySelector('[role="alert"]') as HTMLElement;
    expect(alertEl).toHaveStyle({ overflowY: 'auto', maxHeight: '100vh' });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('falls back to prefers-color-scheme in AlertOverlayApp when getOverlayTheme rejects (#357, #411)', async () => {
    const origMatchMedia = window.matchMedia;
    document.documentElement.removeAttribute('data-theme');
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('light'),
      media: q,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const getSettings = vi.fn().mockRejectedValue(new Error('forbidden'));
      const getOverlayTheme = vi.fn().mockRejectedValue(new Error('IPC unavailable'));
      const bridge: BcmBridge = {
        ...defaultBridge,
        getSettings,
        getOverlayTheme,
      };
      render(<AlertOverlayApp bridge={bridge} />);
      await waitFor(() => {
        expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      });
      expect(getOverlayTheme).toHaveBeenCalledTimes(1);
      expect(getSettings).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = origMatchMedia;
      document.documentElement.removeAttribute('data-theme');
    }
  });
});
