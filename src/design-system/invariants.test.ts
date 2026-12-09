import { describe, expect, it } from 'vitest';
import tokensCss from './tokens.css?raw';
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
  it('enforces WCAG AA (>= 4.5:1) contrast for light-theme semantic text tokens on #ffffff (#156)', () => {
    const lightBlockMatch = tokensCss.match(/\[data-theme='light'\]\s*\{([\s\S]*?)\}/);
    expect(lightBlockMatch).not.toBeNull();
    const lightBlock = lightBlockMatch![1];
    const bg = extractCssVar(lightBlock, '--color-BasicBg');

    const semanticTextVars = [
      '--color-PrimaryText',
      '--color-SecondaryText',
      '--color-PrimaryYellow',
      '--color-Buy',
      '--color-Sell',
      '--color-EmphasizeText',
    ];

    for (const v of semanticTextVars) {
      const color = extractCssVar(lightBlock, v);
      const ratio = contrastRatio(color, bg);
      expect(
        ratio,
        `Light-theme token ${v} (${color}) on ${bg} has contrast ${ratio.toFixed(2)}:1 (< 4.5:1)`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('enforces global slim themed scrollbars for both light and dark modes (#188)', () => {
    expect(tokensCss).toMatch(/html,\s*body\s*\{[^}]*scrollbar-width:\s*thin;[^}]*scrollbar-color:\s*var\(--color-ScrollThumb\)\s+transparent;/s);
    expect(tokensCss).toMatch(/html::-webkit-scrollbar,\s*body::-webkit-scrollbar\s*\{[^}]*width:\s*6px;/s);
    expect(tokensCss).toMatch(/html::-webkit-scrollbar-thumb,\s*body::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*var\(--color-ScrollThumb\);/s);
    expect(tokensCss).toMatch(/html::-webkit-scrollbar-thumb:hover,\s*body::-webkit-scrollbar-thumb:hover\s*\{[^}]*background:\s*var\(--color-ScrollThumbHover\);/s);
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
