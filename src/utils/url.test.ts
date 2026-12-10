import { describe, expect, it } from 'vitest';
import { normalizeSafeHttpUrl, normalizeSquareImageUrl } from './url';

describe('URL sanitization utilities (#273)', () => {
  it('accepts valid https URLs and normalizes protocol-relative // URLs', () => {
    expect(normalizeSquareImageUrl('https://public.bnbstatic.com/image/kline.png')).toBe(
      'https://public.bnbstatic.com/image/kline.png',
    );
    expect(normalizeSquareImageUrl('  //bin.bnbstatic.com/logo.webp  ')).toBe(
      'https://bin.bnbstatic.com/logo.webp',
    );
  });

  it('rejects javascript:, http:, data:, embedded credentials, localhost, and whitespace/control chars for Square images', () => {
    expect(normalizeSquareImageUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeSquareImageUrl('http://public.bnbstatic.com/plain.png')).toBeNull();
    expect(normalizeSquareImageUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(normalizeSquareImageUrl('data:image/png;base64,AAAA')).toBeNull();
    expect(normalizeSquareImageUrl('https://user:pass@public.bnbstatic.com/a.png')).toBeNull();
    expect(normalizeSquareImageUrl('https://localhost/a.png')).toBeNull();
    expect(normalizeSquareImageUrl('https://public.bnbstatic.com/a\nb.png')).toBeNull();
    expect(
      normalizeSquareImageUrl(
        'https://bin.bnbstatic.com/static/content/static-sources/square-default-avatar.png',
      ),
    ).toBeNull();
  });

  it('allows raster data:image/* only when allowDataImage is explicitly enabled, while rejecting SVG data URIs', () => {
    expect(
      normalizeSafeHttpUrl('data:image/png;base64,iVBORw0KGgo=', { allowDataImage: true }),
    ).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(
      normalizeSafeHttpUrl('data:image/svg+xml;base64,PHN2Zz4=', { allowDataImage: true }),
    ).toBeNull();
  });
});
