import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { formatFundingCountdown } from '../utils/timeFormat';

export interface FundingCountdownProps {
  nextFundingTimeMs: number | null | undefined;
  prefix?: string;
  style?: CSSProperties;
}

/**
 * Self-contained 1s funding settlement countdown.
 * Leaves React JSX children empty and writes `spanRef.current.textContent` directly so React
 * never commits every second nor diverges with a detached Text node when `document.hidden` is true.
 */
export function FundingCountdown({
  nextFundingTimeMs,
  prefix = '',
  style,
}: FundingCountdownProps) {
  const validTarget =
    typeof nextFundingTimeMs === 'number' &&
    Number.isFinite(nextFundingTimeMs) &&
    nextFundingTimeMs > 0;
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!validTarget) return;
    const writeText = () => {
      if (spanRef.current) {
        spanRef.current.textContent = `${prefix}${formatFundingCountdown(nextFundingTimeMs, Date.now())}`;
      }
    };
    writeText();
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      writeText();
    }, 1000);
    const onVisibility = () => {
      if (!document.hidden) {
        writeText();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      window.clearInterval(id);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [validTarget, nextFundingTimeMs, prefix]);

  if (!validTarget) return null;

  return (
    <span
      ref={spanRef}
      className="num"
      title="距下次资金费率结算倒计时"
      aria-label="距下次资金费率结算倒计时"
      style={style}
    />
  );
}
