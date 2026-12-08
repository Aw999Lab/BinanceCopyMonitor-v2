import { useEffect, useRef, useState } from 'react';

interface HelpTipProps {
  label: string;
  text: string;
}

/** Compact inline `?` button that reveals a concise Binance-styled plain-language explanation. */
export function HelpTip({ label, text }: HelpTipProps) {
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const open = pinned || hovered;

  const updatePosition = () => {
    const el = btnRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const width = 250;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, vw - width - 8));
    const placeBelow = rect.bottom + 8 + 110 <= vh || rect.top < 120;
    const top = placeBelow ? rect.bottom + 6 : Math.max(8, rect.top - 96);
    setCoords({ top, left });
  };

  useEffect(() => {
    if (!pinned) return;
    const onDocDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setPinned(false);
      setHovered(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setPinned(false);
        setHovered(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [pinned]);

  return (
    <span className="bn-help-tip-wrap">
      <button
        ref={btnRef}
        type="button"
        className="bn-help-tip-btn"
        aria-label={`解释：${label}`}
        aria-expanded={open}
        title={text}
        onMouseEnter={() => {
          updatePosition();
          setHovered(true);
        }}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => {
          updatePosition();
          setHovered(true);
        }}
        onBlur={() => setHovered(false)}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (pinned) {
            setPinned(false);
            setHovered(false);
          } else {
            updatePosition();
            setPinned(true);
          }
        }}
      >
        ?
      </button>
      {open && (
        <div
          ref={popRef}
          role="tooltip"
          className="bn-help-tip-pop"
          style={{ top: coords.top, left: coords.left }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <div className="bn-help-tip-title">{label}</div>
          <div>{text}</div>
        </div>
      )}
    </span>
  );
}
