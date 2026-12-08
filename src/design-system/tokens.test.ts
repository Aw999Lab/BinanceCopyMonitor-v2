import { describe, expect, it } from 'vitest';
import './tokens.css';

describe('Binance design-system layout tokens', () => {
  it('aligns desktop futures right sizing panel to 300px, bottom padding to 32px, and footer height to 28px (#45)', () => {
    const workspace = document.createElement('main');
    workspace.className = 'futures-workspace';
    const footer = document.createElement('footer');
    footer.className = 'bn-footer';
    document.body.append(workspace, footer);

    try {
      const wsStyle = getComputedStyle(workspace);
      const footerStyle = getComputedStyle(footer);
      expect(wsStyle.gridTemplateColumns).toBe('1fr 260px 300px');
      expect(wsStyle.paddingBottom).toBe('32px');
      expect(footerStyle.height).toBe('28px');
    } finally {
      workspace.remove();
      footer.remove();
    }
  });

  it('aligns copy-trading desktop container maxWidth to 1248px (#43)', () => {
    const container = document.createElement('div');
    container.className = 'ct-container';
    document.body.append(container);

    try {
      expect(getComputedStyle(container).maxWidth).toBe('1248px');
    } finally {
      container.remove();
    }
  });

  it('compacts mobile Square & Copy-Trading chrome without desktop cascade overrides (#44)', () => {
    const css = Array.from(document.querySelectorAll('style'))
      .map((s) => s.textContent ?? '')
      .join('\n');

    // Mobile Square collapses redundant mid-header and keeps filters collapsed until .open
    expect(css).toMatch(/\.sq-mid-header\s*\{\s*display:\s*none;/);
    expect(css).toMatch(/\.sq-mobile-filters\s*\{\s*display:\s*none;\s*\}/);
    expect(css).toMatch(/\.sq-mobile-filters\.open\s*\{\s*display:\s*flex;/);

    // Desktop .ct-container base rule must precede mobile override so mobile padding is not clobbered
    const desktopCtIdx = css.indexOf('.ct-container {\n  max-width: 1248px;');
    const desktopCtIdxCrlf = css.indexOf('.ct-container {\r\n  max-width: 1248px;');
    const baseCtPos = Math.max(desktopCtIdx, desktopCtIdxCrlf);
    expect(baseCtPos).toBeGreaterThan(-1);

    const mobileOverrideIdx = css.indexOf('.ct-hero-sub {\n    display: none;');
    const mobileOverrideIdxCrlf = css.indexOf('.ct-hero-sub {\r\n    display: none;');
    expect(Math.max(mobileOverrideIdx, mobileOverrideIdxCrlf)).toBeGreaterThan(baseCtPos);
    expect(css.slice(baseCtPos + 1)).toMatch(/\.ct-container\s*\{[^}]*padding:\s*10px\s+12px/s);
  });

  it('prevents micro-badge wrapping and configures mobile 390px sym-header wrap + hidden scrollbars (#63)', () => {
    const badge = document.createElement('span');
    badge.className = 'micro-badge';
    badge.textContent = '永续';
    document.body.append(badge);

    try {
      const badgeStyle = getComputedStyle(badge);
      expect(badgeStyle.whiteSpace).toBe('nowrap');
      expect(badgeStyle.flexShrink).toBe('0');
    } finally {
      badge.remove();
    }

    const css = Array.from(document.querySelectorAll('style'))
      .map((s) => s.textContent ?? '')
      .join('\n');

    const mobileIdx = css.indexOf('@media (max-width: 767px)');
    expect(mobileIdx).toBeGreaterThan(-1);
    const mobileCss = css.slice(mobileIdx);

    // Mobile sym-header stacks pair row above price+stats row without clipping latest price
    expect(mobileCss).toMatch(/\.sym-header\s*\{[^}]*height:\s*auto;[^}]*flex-wrap:\s*wrap;/s);
    expect(mobileCss).toMatch(/\.sym-header-pair\s*\{[^}]*flex:\s*1\s+1\s+100%/s);
    expect(mobileCss).toMatch(/\.sym-header-price\s*\{[^}]*flex-shrink:\s*0/s);
    expect(mobileCss).toMatch(/\.sym-header-stats\s*\{[^}]*overflow-x:\s*auto/s);

    // Mobile horizontal strips hide native scrollbars while preserving touch scroll
    expect(mobileCss).toMatch(/\.ticker-tape[\s\S]*scrollbar-width:\s*none;/);
    expect(mobileCss).toMatch(/\.ticker-tape::-webkit-scrollbar[\s\S]*display:\s*none;/);
    expect(mobileCss).toMatch(/\.sym-header-stats::-webkit-scrollbar[\s\S]*display:\s*none;/);
  });

  it('prevents desktop 1440px sym-header scrollbar overflow, sets dark color-scheme, and avoids sticky header clipping on futures (#82)', () => {
    const css = Array.from(document.querySelectorAll('style'))
      .map((s) => s.textContent ?? '')
      .join('\n');

    expect(css).toMatch(/\[data-theme='dark'\][\s\S]*?color-scheme:\s*dark;/);
    expect(css).toMatch(/\.sym-header\s*\{[^}]*overflow:\s*hidden;/s);
    expect(css).toMatch(/\.sym-header-stats\s*\{[^}]*min-width:\s*0;[^}]*scrollbar-width:\s*none;/s);
    expect(css).toMatch(/\.sym-header-stats::-webkit-scrollbar[\s\S]*display:\s*none;/);
    expect(css).toMatch(/body\[data-section='futures'\]\s+\.bn-header\s*\{[^}]*position:\s*static;/s);
  });
});
