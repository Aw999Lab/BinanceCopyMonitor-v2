import { describe, expect, it } from 'vitest';
import type { SquarePost } from '../../bridge/types';
import {
  aggregateHotCoinTags,
  dedupePostCoinTags,
  normalizeSquareCoinCode,
  postMatchesSquareCoin,
} from './squareCoinFilter';

function makePost(overrides: Partial<SquarePost> = {}): SquarePost {
  return {
    id: 'p-1',
    card_type: 'BUZZ_SHORT',
    is_long_article: false,
    title: null,
    body: '',
    author_id: 'a-1',
    username: 'user1',
    author_name: 'Author 1',
    author_avatar: null,
    author_verified: false,
    author_verification_type: 0,
    published_at_sec: 1796539000,
    images: [],
    coin_tags: [],
    hashtags: [],
    futures_share: null,
    quote_post: null,
    like_count: 0,
    comment_count: 0,
    quote_count: 0,
    share_count: 0,
    view_count: 0,
    web_link: null,
    ...overrides,
  };
}

describe('squareCoinFilter', () => {
  it('normalizes coin codes and avoids false-positive substring matches', () => {
    expect(normalizeSquareCoinCode('$btcUsdt')).toBe('BTC');
    expect(normalizeSquareCoinCode('#$btc')).toBe('BTC');
    expect(normalizeSquareCoinCode('BTC/USDT')).toBe('BTC');
    expect(normalizeSquareCoinCode('LUNCUSDC')).toBe('LUNC');
    expect(normalizeSquareCoinCode('#eth')).toBe('ETH');

    const zetaPost = makePost({
      id: 'p-zeta',
      body: '#ZETA/USDT solution Ethereum',
      coin_tags: [{ code: 'ZETA', futures_symbol: 'ZETAUSDT', price: null, price_change_pct: null, logo_url: null }],
    });
    expect(postMatchesSquareCoin(zetaPost, 'BTC')).toBe(false);
    expect(postMatchesSquareCoin(zetaPost, 'BTC/USDT')).toBe(false);
    expect(postMatchesSquareCoin(zetaPost, 'invalid!!')).toBe(false);
    expect(postMatchesSquareCoin(zetaPost, 'SOL')).toBe(false);
    expect(postMatchesSquareCoin(zetaPost, 'ETH')).toBe(false);
    expect(postMatchesSquareCoin(zetaPost, 'ZETA')).toBe(true);

    const luncPost = makePost({
      id: 'p-lunc',
      body: 'LUNC setup',
      coin_tags: [{ code: 'LUNC', futures_symbol: '1000LUNCUSDT', price: null, price_change_pct: null, logo_url: null }],
    });
    expect(postMatchesSquareCoin(luncPost, 'LUNCUSDC')).toBe(true);
    expect(postMatchesSquareCoin(luncPost, '#$lunc')).toBe(true);

    const btcFuturesShare = makePost({
      id: 'p-share',
      body: '实盘记录',
      futures_share: {
        symbol: 'BTCUSDT',
        position_side: 'LONG',
        leverage: 10,
        entry_price: '95000',
        mark_price: '96000',
        pnl: '500',
        return_rate_pct: 10,
      },
    });
    expect(postMatchesSquareCoin(btcFuturesShare, 'BTC')).toBe(true);
  });

  it('deduplicates coin tags by code with consistent priority and aggregates unique posts in hotCoinTags', () => {
    const p1 = makePost({
      id: 'p-lunc-1',
      coin_tags: [
        { code: 'LUNC', futures_symbol: 'LUNCUSDT', price: null, price_change_pct: null, logo_url: null },
        { code: 'LUNC', futures_symbol: '1000LUNCUSDT', price: null, price_change_pct: null, logo_url: null },
      ],
    });
    const p2 = makePost({
      id: 'p-lunc-2',
      coin_tags: [
        { code: 'LUNC', futures_symbol: '1000LUNCUSDT', price: '0.00012', price_change_pct: 3.1, logo_url: null },
      ],
    });

    expect(dedupePostCoinTags(p1.coin_tags)).toHaveLength(1);
    expect(dedupePostCoinTags(p1.coin_tags)[0].futures_symbol).toBe('1000LUNCUSDT');

    // Duplicate p1 (e.g., present in both feedPosts and cachedPosts) must only count once
    const hot = aggregateHotCoinTags([p1, p2, p1], 8);
    expect(hot).toEqual([{ code: 'LUNC', futures_symbol: '1000LUNCUSDT', count: 2 }]);
  });
});
