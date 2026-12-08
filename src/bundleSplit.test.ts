/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import mainSrc from './main.tsx?raw';
import appSrc from './App.tsx?raw';
import clientSrc from './bridge/client.ts?raw';
import viteCfg from '../vite.config.ts?raw';

describe('Bundle splitting and entry isolation (#124)', () => {
  it('isolates #alert-overlay from main App business views in main.tsx and lazy-loads non-initial routes in App.tsx', () => {
    // main.tsx must branch on #alert-overlay before loading ./App so overlay window skips main app bundle
    expect(mainSrc).toContain('#alert-overlay');
    expect(mainSrc).toMatch(/import\(['"]\.\/windows\/alert-overlay\/AlertOverlayApp['"]\)/);
    expect(mainSrc).toMatch(/import\(['"]\.\/App['"]\)/);

    // App.tsx must not have runtime (non-type) static imports of secondary feature views or settings drawer
    const runtimeStaticImports = appSrc
      .split(/\r?\n/)
      .filter(
        (line: string) =>
          /^\s*import\b/.test(line) &&
          !/^\s*import\s+type\b/.test(line) &&
          /\bfrom\s+['"]/.test(line),
      )
      .join('\n');

    for (const featurePath of [
      './features/copy-trading/CopyTradingView',
      './features/anomaly-radar/AnomalyRadarView',
      './features/square/SquareView',
      './features/academy/AcademyView',
      './features/strategy/AutoStrategyView',
      './features/settings/NotificationAndNetDrawer',
    ]) {
      expect(runtimeStaticImports).not.toContain(featurePath);
    }
    expect(appSrc).toContain('lazy(');
    expect(appSrc).toContain('Suspense');
  });

  it('dynamically imports demoFixtures only for non-Tauri preview fallback in bridge/client.ts', () => {
    expect(clientSrc).not.toMatch(/^import\s+[\s\S]*?from\s+['"]\.\/demoFixtures['"]/m);
    expect(clientSrc).toMatch(/import\(['"]\.\/demoFixtures['"]\)/);
  });

  it('configures manualChunks in vite.config.ts to separate react-vendor', () => {
    expect(viteCfg).toContain('manualChunks');
    expect(viteCfg).toContain('react-vendor');
  });
});
