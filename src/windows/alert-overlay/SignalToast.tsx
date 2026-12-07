import type { AlertEvent } from '../../bridge/types';
import { PhoneWaveIcon } from '../../design-system/icons';

interface SignalToastProps {
  event: AlertEvent;
  onDismiss?: () => void;
  standalone?: boolean;
}

export function SignalToast({ event, onDismiss, standalone = false }: SignalToastProps) {
  const accentColor =
    event.severity === 'CriticalPhone'
      ? 'var(--color-Sell)'
      : event.severity === 'Important'
        ? 'var(--color-PrimaryYellow)'
        : 'var(--color-Buy)';

  const timeStr = new Date(event.timestamp_ms).toLocaleTimeString('zh-CN', {
    hour12: false,
  });

  return (
    <div
      role="alert"
      style={{
        position: standalone ? 'relative' : 'fixed',
        ...(standalone ? { top: 0, right: 0 } : { bottom: 24, right: 16 }),
        width: standalone ? '100%' : 368,
        height: standalone ? '100vh' : undefined,
        background: 'var(--color-CardBg)',
        border: '1px solid var(--color-Line)',
        borderLeft: `4px solid ${accentColor}`,
        borderRadius: standalone ? 0 : 8,
        padding: '12px 14px',
        boxShadow: standalone ? 'none' : '0 12px 32px rgba(0, 0, 0, 0.55)',
        zIndex: 120,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {event.severity === 'CriticalPhone' && (
            <span style={{ color: 'var(--color-BtnBg)', display: 'inline-flex' }}>
              <PhoneWaveIcon size={14} />
            </span>
          )}
          <span className="micro-badge" style={{ color: accentColor, fontWeight: 700 }}>
            {event.symbol ?? 'SIGNAL'}
          </span>
          <span className="num" style={{ color: 'var(--color-TertiaryText)', fontSize: 11 }}>
            {timeStr}
          </span>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="关闭提醒"
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--color-TertiaryText)',
              cursor: 'pointer',
              fontSize: 14,
            }}
          >
            ✕
          </button>
        )}
      </div>
      <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-PrimaryText)' }}>
        {event.title}
      </div>
      <div style={{ fontSize: 12, color: 'var(--color-SecondaryText)', lineHeight: '18px' }}>
        {event.summary}
      </div>
    </div>
  );
}
