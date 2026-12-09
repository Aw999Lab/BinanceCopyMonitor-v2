import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SignalToast } from './SignalToast';

describe('SignalToast theme contrast (#156)', () => {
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
});
