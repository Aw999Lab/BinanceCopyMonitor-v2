import type {} from '@testing-library/jest-dom/vitest';
import * as matchers from '@testing-library/jest-dom/matchers';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { setActiveRuntimeStorageProfile } from './utils/storageNamespace';

// Extend the local Vitest instance explicitly so junction-linked .worktrees/* share the same expect registry.
expect.extend(matchers);

configure({ asyncUtilTimeout: 5000 });

// Reset DOM, timers, mocks, and storage per test so tests never leak state within a file.
beforeEach(() => {
  if (typeof window !== 'undefined') {
    window.localStorage?.clear();
    window.sessionStorage?.clear();
  }
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setActiveRuntimeStorageProfile(null);
  if (typeof document !== 'undefined') {
    document.documentElement.removeAttribute('data-theme');
    document.body.removeAttribute('data-section');
    document.body.style.overflow = '';
  }
});

if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
}

if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'scrollTo', {
    value: (xOrOpts?: number | ScrollToOptions, y?: number) => {
      const nextY = xOrOpts !== null && typeof xOrOpts === 'object' ? (xOrOpts.top ?? 0) : (y ?? 0);
      if (document.documentElement) {
        document.documentElement.scrollTop = nextY;
      }
    },
    configurable: true,
    writable: true,
  });
}
