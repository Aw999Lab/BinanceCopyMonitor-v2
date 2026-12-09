/**
 * Sets the viewport vertical scroll offset to `(0, y)` across
 * `documentElement`, `body`, and `window.scrollTo`.
 */
export function setWindowScrollTop(y: number): void {
  const top = Number.isFinite(y) && y > 0 ? y : 0;
  if (typeof document !== 'undefined') {
    if (document.documentElement) {
      document.documentElement.scrollTop = top;
    }
    if (document.body) {
      document.body.scrollTop = top;
    }
  }
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo(0, top);
  }
}

/**
 * Resets the viewport vertical scroll offset to `(0, 0)`.
 */
export function resetWindowScrollTop(): void {
  setWindowScrollTop(0);
}
