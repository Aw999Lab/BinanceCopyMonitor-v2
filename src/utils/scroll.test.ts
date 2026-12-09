import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWindowScrollTop, resetWindowScrollTop, setWindowScrollTop } from './scroll';

describe('scroll utilities', () => {
  const origScrollTo = window.scrollTo;

  afterEach(() => {
    Object.defineProperty(window, 'scrollTo', {
      value: origScrollTo,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, 'scrollY', {
      value: 0,
      configurable: true,
      writable: true,
    });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  });

  it('reads scroll offset from window.scrollY, document.scrollingElement, or documentElement.scrollTop', () => {
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true });
    document.documentElement.scrollTop = 760;
    expect(getWindowScrollTop()).toBe(760);

    document.documentElement.scrollTop = 0;
    const origScrollingElement = Object.getOwnPropertyDescriptor(document, 'scrollingElement');
    Object.defineProperty(document, 'scrollingElement', {
      value: document.body,
      configurable: true,
    });
    document.body.scrollTop = 420;
    expect(getWindowScrollTop()).toBe(420);
    if (origScrollingElement) {
      Object.defineProperty(document, 'scrollingElement', origScrollingElement);
    } else {
      delete (document as { scrollingElement?: Element | null }).scrollingElement;
    }

    Object.defineProperty(window, 'scrollY', { value: 892, configurable: true, writable: true });
    expect(getWindowScrollTop()).toBe(892);

    for (const invalid of [-50, Number.NaN, Number.POSITIVE_INFINITY]) {
      Object.defineProperty(window, 'scrollY', { value: invalid, configurable: true, writable: true });
      document.documentElement.scrollTop = invalid;
      expect(getWindowScrollTop()).toBe(0);
    }
  });

  it('sets and resets vertical scroll across documentElement, body, and window.scrollTo', () => {
    const scrollToSpy = vi.fn();
    Object.defineProperty(window, 'scrollTo', {
      value: scrollToSpy,
      configurable: true,
      writable: true,
    });

    setWindowScrollTop(640);
    expect(document.documentElement.scrollTop).toBe(640);
    expect(document.body.scrollTop).toBe(640);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 640);

    for (const invalid of [-10, Number.NaN, Number.POSITIVE_INFINITY]) {
      setWindowScrollTop(invalid);
      expect(document.documentElement.scrollTop).toBe(0);
      expect(document.body.scrollTop).toBe(0);
      expect(scrollToSpy).toHaveBeenLastCalledWith(0, 0);
    }

    resetWindowScrollTop();
    expect(document.documentElement.scrollTop).toBe(0);
    expect(document.body.scrollTop).toBe(0);
    expect(scrollToSpy).toHaveBeenLastCalledWith(0, 0);
  });
});
