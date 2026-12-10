import { describe, expect, it } from 'vitest';
import baseTokensCss from './base-tokens.css?raw';
import tokensCss from './tokens.css?raw';
const combinedTokensCss = `${baseTokensCss}\n${tokensCss}`;
import appTsx from '../App.tsx?raw';
import drawerTsx from '../features/settings/NotificationAndNetDrawer.tsx?raw';
import copyLobbyTsx from '../features/copy-trading/CopyTradingView.tsx?raw';
import copyDetailTsx from '../features/copy-trading/LeadTraderDetailView.tsx?raw';
import academyTsx from '../features/academy/AcademyView.tsx?raw';
import futuresTsx from '../features/futures/FuturesWorkspaceView.tsx?raw';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const [bright, dark] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (bright + 0.05) / (dark + 0.05);
}

function extractCssVar(block: string, varName: string): string {
  const match = block.match(new RegExp(`${varName}\\s*:\\s*(#[0-9a-fA-F]{6})`));
  if (!match) {
    throw new Error(`Missing CSS token ${varName}`);
  }
  return match[1];
}

describe('Correct-by-Construction UI Invariants', () => {
  it('enforces WCAG AA (>= 4.5:1) contrast for light-theme neutral body text tokens on #ffffff', () => {
    const lightBlockMatch = combinedTokensCss.match(/\[data-theme='light'\]\s*\{([\s\S]*?)\}/);
    expect(lightBlockMatch).not.toBeNull();
    const lightBlock = lightBlockMatch![1];
    const bg = extractCssVar(lightBlock, '--color-BasicBg');

    const neutralTextVars = ['--color-PrimaryText', '--color-SecondaryText'];

    for (const v of neutralTextVars) {
      const color = extractCssVar(lightBlock, v);
      const ratio = contrastRatio(color, bg);
      expect(
        ratio,
        `Light-theme token ${v} (${color}) on ${bg} has contrast ${ratio.toFixed(2)}:1 (< 4.5:1)`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('locks official Binance dark & light brand colors against WCAG over-darkening (Anti-Overcorrection Gate)', () => {
    // Never darken Binance official Buy (#2EBD85), Sell (#F6465D), or Gold (#C99400 / #F0B90B)
    // to chase generic 4.5:1 contrast on #ffffff; L1 Binance brand fidelity outranks generic WCAG heuristics.
    const darkBlockMatch = combinedTokensCss.match(/\[data-theme='dark'\]\s*\{([\s\S]*?)\}/);
    const lightBlockMatch = combinedTokensCss.match(/\[data-theme='light'\]\s*\{([\s\S]*?)\}/);
    expect(darkBlockMatch).not.toBeNull();
    expect(lightBlockMatch).not.toBeNull();

    const darkBlock = darkBlockMatch![1];
    const lightBlock = lightBlockMatch![1];

    expect(extractCssVar(darkBlock, '--color-BasicBg').toLowerCase()).toBe('#181a20');
    expect(extractCssVar(darkBlock, '--color-Buy').toLowerCase()).toBe('#2ebd85');
    expect(extractCssVar(darkBlock, '--color-Sell').toLowerCase()).toBe('#f6465d');
    expect(extractCssVar(darkBlock, '--color-PrimaryYellow').toLowerCase()).toBe('#f0b90b');
    expect(extractCssVar(darkBlock, '--color-BtnBg').toLowerCase()).toBe('#fcd535');

    expect(extractCssVar(lightBlock, '--color-BasicBg').toLowerCase()).toBe('#ffffff');
    expect(extractCssVar(lightBlock, '--color-Buy').toLowerCase()).toBe('#2ebd85');
    expect(extractCssVar(lightBlock, '--color-Sell').toLowerCase()).toBe('#f6465d');
    expect(extractCssVar(lightBlock, '--color-PrimaryYellow').toLowerCase()).toBe('#c99400');
    expect(extractCssVar(lightBlock, '--color-BtnBg').toLowerCase()).toBe('#fcd535');
  });

  it('enforces global slim themed scrollbars for both light and dark modes (#188)', () => {
    expect(combinedTokensCss).toMatch(/html,\s*body\s*\{[^}]*scrollbar-width:\s*thin;[^}]*scrollbar-color:\s*var\(--color-ScrollThumb\)\s+transparent;/s);
    expect(combinedTokensCss).toMatch(/html::-webkit-scrollbar,\s*body::-webkit-scrollbar\s*\{[^}]*width:\s*6px;/s);
    expect(combinedTokensCss).toMatch(/html::-webkit-scrollbar-thumb,\s*body::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*var\(--color-ScrollThumb\);/s);
    expect(combinedTokensCss).toMatch(/html::-webkit-scrollbar-thumb:hover,\s*body::-webkit-scrollbar-thumb:hover\s*\{[^}]*background:\s*var\(--color-ScrollThumbHover\);/s);
  });

  it('forbids leaking raw untranslated placeholder/system tokens in UI components', () => {
    const uiFiles: Array<[string, string]> = [
      ['src/App.tsx', appTsx],
      ['src/features/settings/NotificationAndNetDrawer.tsx', drawerTsx],
      ['src/features/copy-trading/CopyTradingView.tsx', copyLobbyTsx],
      ['src/features/copy-trading/LeadTraderDetailView.tsx', copyDetailTsx],
      ['src/features/academy/AcademyView.tsx', academyTsx],
      ['src/features/futures/FuturesWorkspaceView.tsx', futuresTsx],
    ];
    for (const [name, content] of uiFiles) {
      expect(content, `${name} must not expose raw "<empty>" placeholder`).not.toContain('<empty>');
      expect(content, `${name} must not expose English "Claimed by"`).not.toContain('Claimed by');
    }
  });
});
