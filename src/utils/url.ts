export interface SafeUrlOptions {
  /** Allow `http://` in addition to `https://` (default: `false`). */
  allowHttp?: boolean;
  /** Allow safe raster `data:image/*;base64,...` URIs (default: `false`). */
  allowDataImage?: boolean;
}

const SAFE_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i;

/**
 * Validates and normalizes a remote media/navigation URL against an explicit scheme allowlist.
 * Rejects `javascript:`, `vbscript:`, `file:`, `data:image/svg+xml`, embedded credentials,
 * whitespace/control characters, and loopback hosts.
 */
export function normalizeSafeHttpUrl(
  rawUrl: string | null | undefined,
  options: SafeUrlOptions = {},
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }

  if (options.allowDataImage && SAFE_DATA_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }

  const normalized =
    trimmed.startsWith('//') && !trimmed.startsWith('///')
      ? `https:${trimmed}`
      : trimmed;

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }

  const protocolAllowed =
    parsed.protocol === 'https:' || (Boolean(options.allowHttp) && parsed.protocol === 'http:');
  if (!protocolAllowed) {
    return null;
  }

  if (parsed.username || parsed.password) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    return null;
  }

  return parsed.toString();
}

/**
 * Validates Binance Square remote image URLs (`https://` only, no `data:` or `http://`).
 */
export function normalizeSquareImageUrl(url: string | null | undefined): string | null {
  const safe = normalizeSafeHttpUrl(url, { allowHttp: false, allowDataImage: false });
  if (!safe) return null;
  if (/\/square-default-avatar\./i.test(safe)) {
    return null;
  }
  return safe;
}
