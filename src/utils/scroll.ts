/** Reset the main document viewport scroll position to the top-left corner. */
export function resetWindowScrollTop(): void {
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }
  if (typeof document !== 'undefined') {
    if (document.documentElement) document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
  }
}

/** Smoothly scroll an item into view inside its scroll container without scrolling the window. */
export function scrollItemIntoContainerView(
  container: HTMLElement | null,
  item: HTMLElement | null,
  padding = 8,
): void {
  if (!container || !item) return;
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
        container.scrollTo({ top: nextTop, behavior: 'smooth' });
      } else {
        container.scrollTop = nextTop;
      }
    }
    return;
  }
  item.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
}
