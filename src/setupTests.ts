import type {} from '@testing-library/jest-dom/vitest';
import * as matchers from '@testing-library/jest-dom/matchers';
import { expect } from 'vitest';
import { configure } from '@testing-library/react';

// Extend the local Vitest instance explicitly so junction-linked .worktrees/* share the same expect registry.
expect.extend(matchers);

configure({ asyncUtilTimeout: 5000 });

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

