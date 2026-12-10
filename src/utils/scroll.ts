/**
 * Reads the current viewport vertical scroll offset across
 * `window.scrollY`, `document.scrollingElement.scrollTop`, and `documentElement.scrollTop`.
 */
export function getWindowScrollTop(): number {
  if (typeof window !== 'undefined' && Number.isFinite(window.scrollY) && window.scrollY > 0) {
    return window.scrollY;
  }
  if (typeof document !== 'undefined') {
    const scrollingTop = document.scrollingElement?.scrollTop;
    if (typeof scrollingTop === 'number' && Number.isFinite(scrollingTop) && scrollingTop > 0) {
      return scrollingTop;
    }
    const docTop = document.documentElement?.scrollTop ?? 0;
    if (Number.isFinite(docTop) && docTop > 0) return docTop;
  }
  return 0;
}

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

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Smoothly scroll an item into view inside its scroll container without scrolling the window. */
export function scrollItemIntoContainerView(
  container: HTMLElement | null,
  item: HTMLElement | null,
  padding = 8,
): void {
  if (!container || !item) return;
  const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
  if (container.clientHeight > 0) {
    if (container.scrollHeight <= container.clientHeight) return;
    const cRect = container.getBoundingClientRect();
    const iRect = item.getBoundingClientRect();
    let nextTop: number | null = null;
    if (iRect.top < cRect.top + padding) {
      nextTop = Math.max(0, container.scrollTop + (iRect.top - (cRect.top + padding)));
    } else if (iRect.bottom > cRect.bottom - padding) {
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      nextTop = Math.min(maxScroll, container.scrollTop + (iRect.bottom - (cRect.bottom - padding)));
    }
    if (nextTop !== null) {
      if (typeof container.scrollTo === 'function') {
        container.scrollTo({ top: nextTop, behavior });
      } else {
        container.scrollTop = nextTop;
      }
    }
    return;
  }
  item.scrollIntoView?.({ block: 'nearest', behavior });
}
