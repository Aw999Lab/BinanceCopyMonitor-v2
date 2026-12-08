import type { SquareCoinTag, SquarePost } from '../../bridge/types';

export interface HotCoinTagSummary {
  code: string;
  futures_symbol: string;
  count: number;
}

const QUOTE_SUFFIXES = ['USDT', 'USDC', 'BUSD', 'FDUSD', 'TUSD'] as const;

export function normalizeSquareCoinCode(raw: string): string {
  const cleaned = raw.trim().replace(/^[$#]+/, '').replace(/\//g, '').toUpperCase();
  if (!cleaned || cleaned === '全部' || !/^[A-Z0-9]{1,16}$/.test(cleaned)) {
    return '';
  }
  for (const suffix of QUOTE_SUFFIXES) {
    if (cleaned.endsWith(suffix) && cleaned.length > suffix.length) {
      return cleaned.slice(0, -suffix.length);
    }
  }
  return cleaned;
}

function stripSymbolQuoteSuffix(raw: string): string {
  const up = raw.trim().replace(/^[$#]+/, '').replace(/\//g, '').toUpperCase();
  for (const suffix of QUOTE_SUFFIXES) {
    if (up.endsWith(suffix) && up.length > suffix.length) {
      return up.slice(0, -suffix.length);
    }
  }
  return up;
}

function symbolMatchesCoin(symbol: string, target: string): boolean {
  const base = stripSymbolQuoteSuffix(symbol);
  if (!base) return false;
  return (
    base === target ||
    base === `1000${target}` ||
    target === `1000${base}`
  );
}

function isAsciiAlnum(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}

function textContainsCoinToken(text: string, target: string): boolean {
  if (!text || !target) return false;
  const upper = text.toUpperCase();
  let start = 0;
  while (start <= upper.length - target.length) {
    const idx = upper.indexOf(target, start);
    if (idx === -1) break;
    const leftOk = idx === 0 || !isAsciiAlnum(upper[idx - 1]);
    if (leftOk) {
      const end = idx + target.length;
      if (end === upper.length || !isAsciiAlnum(upper[end])) {
        return true;
      }
      for (const suffix of QUOTE_SUFFIXES) {
        if (
          upper.startsWith(suffix, end) &&
          (end + suffix.length === upper.length || !isAsciiAlnum(upper[end + suffix.length]))
        ) {
          return true;
        }
      }
    }
    start = idx + 1;
  }
  return false;
}

export function postMatchesSquareCoin(post: SquarePost, coin: string): boolean {
  const trimmed = coin.trim();
  if (!trimmed || trimmed === '全部') return true;
  const target = normalizeSquareCoinCode(trimmed);
  if (!target) return false;
  if (
    post.coin_tags.some(
      (t) =>
        normalizeSquareCoinCode(t.code) === target ||
        symbolMatchesCoin(t.futures_symbol, target),
    )
  ) {
    return true;
  }
  if (post.futures_share && symbolMatchesCoin(post.futures_share.symbol, target)) {
    return true;
  }
  if (post.hashtags.some((h) => textContainsCoinToken(h, target))) {
    return true;
  }
  return (
    (post.title ? textContainsCoinToken(post.title, target) : false) ||
    textContainsCoinToken(post.body, target)
  );
}

function tagPriority(tag: SquareCoinTag, normCode: string): number {
  const hasMarket = tag.price !== null || tag.price_change_pct !== null ? 4 : 0;
  const usdtBonus = tag.futures_symbol.endsWith('USDT') ? 2 : 0;
  const multiplierBonus =
    tag.futures_symbol !== `${normCode}USDT` && tag.futures_symbol.endsWith('USDT') ? 1 : 0;
  return hasMarket + usdtBonus + multiplierBonus;
}

export function dedupePostCoinTags(tags: SquareCoinTag[]): SquareCoinTag[] {
  const byCode = new Map<string, SquareCoinTag>();
  for (const tag of tags) {
    const normCode = normalizeSquareCoinCode(tag.code);
    if (!normCode) continue;
    const existing = byCode.get(normCode);
    if (!existing || tagPriority(tag, normCode) > tagPriority(existing, normCode)) {
      byCode.set(normCode, { ...tag, code: normCode });
    }
  }
  return Array.from(byCode.values());
}

export function aggregateHotCoinTags(
  posts: SquarePost[],
  limit = 8,
): HotCoinTagSummary[] {
  const seenPostIds = new Set<string>();
  const counts = new Map<
    string,
    { code: string; futures_symbol: string; count: number; priority: number }
  >();

  for (const post of posts) {
    if (seenPostIds.has(post.id)) continue;
    seenPostIds.add(post.id);
    for (const tag of dedupePostCoinTags(post.coin_tags)) {
      const priority = tagPriority(tag, tag.code);
      const cur = counts.get(tag.code);
      if (cur) {
        cur.count += 1;
        if (priority > cur.priority) {
          cur.futures_symbol = tag.futures_symbol;
          cur.priority = priority;
        }
      } else {
        counts.set(tag.code, {
          code: tag.code,
          futures_symbol: tag.futures_symbol,
          count: 1,
          priority,
        });
      }
    }
  }

  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
    .slice(0, limit)
    .map(({ code, futures_symbol, count }) => ({ code, futures_symbol, count }));
}
