import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

type KeyboardLikeEvent = {
  isComposing?: boolean;
  keyCode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
};

/** Returns true while an IME composition session is active (e.g. Chinese/Japanese candidate selection). */
export function isImeComposing(ev: KeyboardLikeEvent): boolean {
  return Boolean(
    ev.isComposing ||
      ev.nativeEvent?.isComposing ||
      ev.keyCode === 229 ||
      ev.nativeEvent?.keyCode === 229,
  );
}

/** Returns true when Ctrl/Meta/Alt modifiers are held so browser/OS shortcuts are not hijacked. */
export function hasModifierKey(ev: KeyboardLikeEvent): boolean {
  return Boolean(ev.ctrlKey || ev.metaKey || ev.altKey);
}

/**
 * Builds keyboard and accessibility props for clickable data-table rows so pure keyboard users
 * can focus the row (`Tab`) and activate it (`Enter` / `Space`) without altering table layout.
 */
export function interactiveRowProps(label: string, onActivate: () => void) {
  return {
    tabIndex: 0,
    className: 'bn-tbl-row-interactive',
    'aria-label': label,
    onClick: onActivate,
    onKeyDown: (ev: ReactKeyboardEvent<HTMLTableRowElement>) => {
      if (ev.target !== ev.currentTarget) return;
      if (isImeComposing(ev) || hasModifierKey(ev)) return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        onActivate();
      }
    },
  };
}

/**
 * Builds keyboard and accessibility props for clickable cards so keyboard users
 * can tab to the card, see `:focus-visible` outlines, and activate it via Enter/Space
 * without intercepting nested interactive buttons inside the card.
 */
export function interactiveCardProps(label: string, onActivate: () => void) {
  return {
    tabIndex: 0,
    role: 'button' as const,
    'aria-label': label,
    onClick: onActivate,
    onKeyDown: (ev: ReactKeyboardEvent<HTMLElement>) => {
      if (ev.target !== ev.currentTarget) return;
      if (isImeComposing(ev) || hasModifierKey(ev)) return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        onActivate();
      }
    },
  };
}

/**
 * Handles WAI-ARIA tablist arrow/Home/End keyboard navigation and activates the focused tab.
 */
export function handleTablistKeyDown(
  ev: ReactKeyboardEvent<HTMLElement>,
  options: { orientation?: 'horizontal' | 'vertical' } = {},
): void {
  if (isImeComposing(ev) || hasModifierKey(ev)) return;
  const orientation = options.orientation ?? 'horizontal';
  const nextKeys = orientation === 'vertical' ? ['ArrowDown', 'ArrowRight'] : ['ArrowRight'];
  const prevKeys = orientation === 'vertical' ? ['ArrowUp', 'ArrowLeft'] : ['ArrowLeft'];
  if (![...nextKeys, ...prevKeys, 'Home', 'End'].includes(ev.key)) {
    return;
  }

  const tabs = Array.from(
    ev.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled]):not([aria-disabled="true"])'),
  );
  if (tabs.length === 0) return;

  const activeEl = ev.currentTarget.ownerDocument.activeElement as HTMLElement | null;
  const idx = activeEl ? tabs.indexOf(activeEl) : -1;
  if (idx === -1) return;

  let nextIdx = idx;
  if (nextKeys.includes(ev.key)) {
    nextIdx = (idx + 1) % tabs.length;
  } else if (prevKeys.includes(ev.key)) {
    nextIdx = (idx - 1 + tabs.length) % tabs.length;
  } else if (ev.key === 'Home') {
    nextIdx = 0;
  } else if (ev.key === 'End') {
    nextIdx = tabs.length - 1;
  }

  ev.preventDefault();
  const target = tabs[nextIdx];
  target.focus();
  target.click();
}

const FOCUSABLE_SELECTOR = [
  'button:not(:disabled):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  'input:not([type="hidden"]):not(:disabled):not([tabindex="-1"])',
  'select:not(:disabled):not([tabindex="-1"])',
  'textarea:not(:disabled):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Collects visible, enabled focusable descendants inside a modal/drawer container.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.closest('[hidden], [aria-hidden="true"]'),
  );
}

/**
 * Traps `Tab` / `Shift+Tab` keyboard focus inside an open modal dialog/drawer.
 */
export function trapFocusKeyDown(
  ev: KeyboardEvent,
  container: HTMLElement,
  extraContainers: HTMLElement[] = [],
): void {
  if (ev.key !== 'Tab') return;
  const containers = [container, ...extraContainers];
  const focusables = containers.flatMap((c) => getFocusableElements(c));
  if (focusables.length === 0) {
    ev.preventDefault();
    container.focus();
    return;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = container.ownerDocument.activeElement as HTMLElement | null;

  if (!active || !containers.some((c) => c.contains(active))) {
    ev.preventDefault();
    (ev.shiftKey ? last : first).focus();
    return;
  }

  if (ev.shiftKey && active === first) {
    ev.preventDefault();
    last.focus();
  } else if (!ev.shiftKey && active === last) {
    ev.preventDefault();
    first.focus();
  }
}
