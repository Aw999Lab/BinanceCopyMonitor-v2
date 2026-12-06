import { describe, expect, it } from 'vitest';
import {
  formatSquareText,
  parseSquareTextSegments,
  truncateSquareSegments,
} from './formatSquareText';

describe('formatSquareText', () => {
  it('converts Binance Square profile markdown links (including line-wrapped links) to @mentions', () => {
    const raw =
      'Two traders, @Athu and [Ivan Labrie]\n(https://www.binance.com/en/square/profile/ivan_labrie) go head-to-head.';
    const segments = parseSquareTextSegments(raw);
    expect(segments).toEqual([
      { kind: 'text', text: 'Two traders, @Athu and ' },
      { kind: 'mention', text: '@Ivan Labrie' },
      { kind: 'text', text: ' go head-to-head.' },
    ]);
    expect(formatSquareText(raw)).toBe(
      'Two traders, @Athu and @Ivan Labrie go head-to-head.',
    );
  });

  it('does not double-prefix @ when profile link text already starts with @', () => {
    expect(
      formatSquareText('[@Athu](https://www.binance.com/zh-CN/square/profile/athu?ref=1)'),
    ).toBe('@Athu');
  });

  it('strips markdown URL syntax from non-profile links while keeping readable label and balanced parens', () => {
    const raw =
      'See [Dec FOMC Briefing](https://www.binance.com/en/square/post/999 "title") and [Wiki](https://en.wikipedia.org/wiki/Bitcoin_(disambiguation)).';
    const segments = parseSquareTextSegments(raw);
    expect(segments).toEqual([
      { kind: 'text', text: 'See ' },
      {
        kind: 'link',
        text: 'Dec FOMC Briefing',
        url: 'https://www.binance.com/en/square/post/999',
      },
      { kind: 'text', text: ' and ' },
      {
        kind: 'link',
        text: 'Wiki',
        url: 'https://en.wikipedia.org/wiki/Bitcoin_(disambiguation)',
      },
      { kind: 'text', text: '.' },
    ]);
    expect(formatSquareText(raw)).toBe('See Dec FOMC Briefing and Wiki.');
  });

  it('preserves ordinary prose brackets that are not URLs', () => {
    const raw = '[BTC] (看多结构未破坏)';
    expect(formatSquareText(raw)).toBe('[BTC] (看多结构未破坏)');
  });

  it('strips markdown image syntax cleanly and handles truncation by visible chars', () => {
    const raw = 'First line\n\n![image](https://cdn.example.com/a.png)\n\n![走势图](https://cdn.example.com/b.png)\n\nTail';
    expect(formatSquareText(raw)).toBe('First line\n\n[图片: 走势图]\n\nTail');

    const longPost =
      'Lead ' +
      '[Ivan Labrie](https://www.binance.com/en/square/profile/ivan_labrie) ' +
      'A'.repeat(20);
    const { segments, truncated } = truncateSquareSegments(
      parseSquareTextSegments(longPost),
      20,
    );
    expect(truncated).toBe(true);
    expect(segments.map((s) => s.text).join('')).toBe('Lead @Ivan Labrie AA…');
  });
});
