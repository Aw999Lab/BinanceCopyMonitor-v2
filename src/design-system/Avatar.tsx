import { useState } from 'react';
import { prefersReducedMotion } from '../utils/scroll';
import { normalizeSafeHttpUrl } from '../utils/url';

const AVATAR_PALETTES = [
  { bg: 'linear-gradient(135deg, #2B3544 0%, #1E242E 100%)', fg: '#FCD535' },
  { bg: 'linear-gradient(135deg, #16382E 0%, #182026 100%)', fg: '#2EBD85' },
  { bg: 'linear-gradient(135deg, #23304A 0%, #181D26 100%)', fg: '#78B6FF' },
  { bg: 'linear-gradient(135deg, #3A2A1A 0%, #1E1A18 100%)', fg: '#F0B90B' },
  { bg: 'linear-gradient(135deg, #36222E 0%, #1D1820 100%)', fg: '#F6788A' },
  { bg: 'linear-gradient(135deg, #2B2842 0%, #191A24 100%)', fg: '#B9A6FF' },
] as const;

function pickAvatarPalette(name: string) {
  let hash = 0;
  for (const ch of name.trim()) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return AVATAR_PALETTES[hash % AVATAR_PALETTES.length];
}

/** Normalizes remote avatar URLs (`https://` or safe raster `data:image/*`, no plaintext `http://`) and filters out generic placeholder icons. */
export function normalizeAvatarUrl(url: string | null | undefined): string | null {
  const safe = normalizeSafeHttpUrl(url, { allowHttp: false, allowDataImage: true });
  if (!safe) return null;
  if (/\/square-default-avatar\./i.test(safe)) {
    return null;
  }
  return safe;
}

interface AvatarProps {
  name: string;
  url: string | null | undefined;
  size?: number;
  borderWidth?: number;
  borderColor?: string;
  loadedBorderColor?: string;
}

type AvatarLoadStatus = 'idle' | 'loaded' | 'failed';

/** Renders a circular avatar with an immediate initial-character fallback until remote image load succeeds. */
export function Avatar({
  name,
  url,
  size = 44,
  borderWidth = 1.5,
  borderColor = '#D89F00',
  loadedBorderColor,
}: AvatarProps) {
  const normalizedUrl = normalizeAvatarUrl(url);
  const [loadState, setLoadState] = useState<{ url: string | null; status: AvatarLoadStatus }>({
    url: normalizedUrl,
    status: 'idle',
  });

  const effectiveStatus: AvatarLoadStatus =
    loadState.url === normalizedUrl ? loadState.status : 'idle';

  const chars = Array.from(name.trim());
  const initial = chars.length > 0 ? chars[0].toUpperCase() : 'B';
  const palette = pickAvatarPalette(name);
  const reduceMotion = prefersReducedMotion();
  const showImage = Boolean(normalizedUrl && effectiveStatus !== 'failed');
  const showFallback = !normalizedUrl || effectiveStatus !== 'loaded';
  const activeBorderColor =
    effectiveStatus === 'loaded' && loadedBorderColor ? loadedBorderColor : borderColor;

  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        borderRadius: '50%',
        background: palette.bg,
        border: `${borderWidth}px solid ${activeBorderColor}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontWeight: 700,
        fontSize: Math.max(12, Math.round(size * 0.4)),
        color: palette.fg,
        overflow: 'hidden',
        flexShrink: 0,
        userSelect: 'none',
      }}
    >
      {showFallback && <span style={{ lineHeight: 1 }}>{initial}</span>}
      {showImage && normalizedUrl && (
        <img
          key={normalizedUrl}
          src={normalizedUrl}
          alt={name}
          width={size}
          height={size}
          referrerPolicy="no-referrer"
          onLoad={() => setLoadState({ url: normalizedUrl, status: 'loaded' })}
          onError={() => setLoadState({ url: normalizedUrl, status: 'failed' })}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: effectiveStatus === 'loaded' ? 1 : 0,
            transition: reduceMotion ? 'none' : 'opacity 150ms linear',
          }}
        />
      )}
    </div>
  );
}
