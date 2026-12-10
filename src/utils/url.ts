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

/** Official Binance CDN domains aligned with `tauri.conf.json` `img-src` CSP. */
export const TRUSTED_BINANCE_MEDIA_DOMAINS = [
  'bnbstatic.com',
  'binance.com',
  'binance.info',
  'binance.vision',
  'binance.org',
  'binancecnt.com',
  'bsimg.net',
  'nftstatic.com',
] as const;

/** Exact CDN hostnames allowed in `tauri.conf.json` `img-src` CSP without subdomain wildcards. */
export const TRUSTED_BINANCE_MEDIA_EXACT_HOSTS = [
  'public-1306379396.file.myqcloud.com',
] as const;

function isDomainOrSubdomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * Returns true when `rawHostname` matches the official Binance media CDN allowlist.
 */
export function isTrustedBinanceMediaHost(rawHostname: string): boolean {
  const host = rawHostname.trim().replace(/\.+$/, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    return false;
  }
  return (
    TRUSTED_BINANCE_MEDIA_DOMAINS.some((domain) => isDomainOrSubdomain(host, domain)) ||
    TRUSTED_BINANCE_MEDIA_EXACT_HOSTS.some((exact) => host === exact)
  );
}

/**
 * Validates and normalizes remote Binance media/avatar URLs (`https://` + CSP-aligned CDN allowlist,
 * plus safe raster `data:image/*` when `allowDataImage` is enabled) and strips generic placeholder icons.
 */
export function normalizeTrustedMediaUrl(
  rawUrl: string | null | undefined,
  options: { allowDataImage?: boolean } = {},
): string | null {
  const safe = normalizeSafeHttpUrl(rawUrl, {
    allowHttp: false,
    allowDataImage: Boolean(options.allowDataImage),
  });
  if (!safe) return null;
  if (/\/square-default-avatar\./i.test(safe)) {
    return null;
  }
  if (safe.startsWith('data:')) {
    return safe;
  }
  try {
    const host = new URL(safe).hostname;
    if (!isTrustedBinanceMediaHost(host)) {
      return null;
    }
  } catch {
    return null;
  }
  return safe;
}

/**
 * Validates Binance Square remote image URLs (`https://` + trusted Binance CDN allowlist only).
 */
export function normalizeSquareImageUrl(url: string | null | undefined): string | null {
  return normalizeTrustedMediaUrl(url, { allowDataImage: false });
}
