import { describe, expect, it, vi } from 'vitest';
import * as cdp from './cdp.mjs';

describe('dogfood cdp scenario preparation', () => {
  it('brings the WebView2 page to front and closes any leftover settings drawer', async () => {
    const bringToFront = vi.fn().mockResolvedValue(undefined);
    const closeBtnClick = vi.fn().mockResolvedValue(undefined);
    const closeBtn = {
      isVisible: vi.fn().mockResolvedValue(true),
      click: closeBtnClick,
    };
    const drawer = {
      isVisible: vi.fn().mockResolvedValue(true),
      getByRole: vi.fn().mockReturnValue(closeBtn),
    };
    const page = {
      bringToFront,
      locator: vi.fn((selector) => {
        if (selector === 'aside[aria-label="通知与网络配置抽屉"]') return drawer;
        return { isVisible: vi.fn().mockResolvedValue(false) };
      }),
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
      evaluate: vi.fn().mockResolvedValue(undefined),
    };

    expect(typeof cdp.prepareScenarioPage).toBe('function');
    await cdp.prepareScenarioPage(page);

    expect(bringToFront).toHaveBeenCalledTimes(1);
    expect(closeBtnClick).toHaveBeenCalledTimes(1);
    expect(page.evaluate).toHaveBeenCalledTimes(1);
  });

  it('still succeeds when bringToFront rejects or drawer is absent', async () => {
    const page = {
      bringToFront: vi.fn().mockRejectedValue(new Error('not supported')),
      locator: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }),
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
      evaluate: vi.fn().mockResolvedValue(undefined),
    };

    await expect(cdp.prepareScenarioPage(page)).resolves.toBeUndefined();
    expect(page.bringToFront).toHaveBeenCalledTimes(1);
  });

  it('closes lingering image lightbox, dismisses generic dialogs with Escape, and keeps 1440x900 CDP session alive across calls', async () => {
    const lightboxCloseClick = vi.fn().mockResolvedValue(undefined);
    const lightboxCloseBtn = {
      isVisible: vi.fn().mockResolvedValue(true),
      click: lightboxCloseClick,
    };
    const genericDialog = {
      isVisible: vi.fn().mockResolvedValue(true),
      getByRole: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }),
    };
    const cdpSend = vi.fn().mockResolvedValue(undefined);
    const cdpDetach = vi.fn().mockResolvedValue(undefined);
    const newCDPSession = vi.fn().mockResolvedValue({ send: cdpSend, detach: cdpDetach });
    const keyboardPress = vi.fn().mockResolvedValue(undefined);

    const page = {
      bringToFront: vi.fn().mockResolvedValue(undefined),
      context: vi.fn().mockReturnValue({ newCDPSession }),
      locator: vi.fn((selector) => {
        if (selector === '.sq-lightbox-backdrop button') return lightboxCloseBtn;
        if (selector === '[role="dialog"]:visible, [aria-modal="true"]:visible') return genericDialog;
        return { isVisible: vi.fn().mockResolvedValue(false) };
      }),
      keyboard: { press: keyboardPress },
      evaluate: vi.fn().mockResolvedValue(undefined),
    };

    await cdp.prepareScenarioPage(page);
    await cdp.prepareScenarioPage(page);

    expect(lightboxCloseClick).toHaveBeenCalledWith({ timeout: 5000 });
    expect(keyboardPress).toHaveBeenCalledWith('Escape');
    // Reused across scenarios and NOT detached immediately (detaching reverts device metrics override)
    expect(newCDPSession).toHaveBeenCalledTimes(1);
    expect(cdpSend).toHaveBeenCalledWith('Emulation.clearDeviceMetricsOverride');
    expect(cdpSend).toHaveBeenCalledWith('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    expect(cdpDetach).not.toHaveBeenCalled();
  });

  it('detaches failed CDP session and falls back to page.setViewportSize(1440x900)', async () => {
    const setViewportSize = vi.fn().mockResolvedValue(undefined);
    const cdpDetach = vi.fn().mockResolvedValue(undefined);
    const cdpSend = vi.fn().mockRejectedValue(new Error('CDP override failed'));
    const newCDPSession = vi.fn().mockResolvedValue({ send: cdpSend, detach: cdpDetach });
    const page = {
      bringToFront: vi.fn().mockResolvedValue(undefined),
      context: vi.fn().mockReturnValue({ newCDPSession }),
      setViewportSize,
      locator: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }),
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
      evaluate: vi.fn().mockResolvedValue(undefined),
    };

    await cdp.prepareScenarioPage(page);

    expect(cdpDetach).toHaveBeenCalledTimes(1);
    expect(setViewportSize).toHaveBeenCalledWith({ width: 1440, height: 900 });
  });

  it('falls back to page.setViewportSize(1440x900) when CDP session is unavailable', async () => {
    const setViewportSize = vi.fn().mockResolvedValue(undefined);
    const page = {
      bringToFront: vi.fn().mockResolvedValue(undefined),
      setViewportSize,
      locator: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }),
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
      evaluate: vi.fn().mockResolvedValue(undefined),
    };

    await cdp.prepareScenarioPage(page);

    expect(setViewportSize).toHaveBeenCalledWith({ width: 1440, height: 900 });
  });

  it('throws explicitly when both CDP override and setViewportSize fail instead of silently leaving mobile viewport (#308)', async () => {
    const cdpDetach = vi.fn().mockResolvedValue(undefined);
    const cdpSend = vi.fn().mockRejectedValue(new Error('CDP failed'));
    const newCDPSession = vi.fn().mockResolvedValue({ send: cdpSend, detach: cdpDetach });
    const page = {
      bringToFront: vi.fn().mockResolvedValue(undefined),
      context: vi.fn().mockReturnValue({ newCDPSession }),
      setViewportSize: vi.fn().mockRejectedValue(new Error('setViewportSize failed')),
      locator: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }),
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
      evaluate: vi.fn().mockResolvedValue(undefined),
    };

    await expect(cdp.prepareScenarioPage(page)).rejects.toThrow(/desktop viewport/i);
  });

  it('throws when innerWidth remains below 1200 after viewport restoration (#308)', async () => {
    const cdpSend = vi.fn().mockResolvedValue(undefined);
    const newCDPSession = vi.fn().mockResolvedValue({ send: cdpSend, detach: vi.fn().mockResolvedValue(undefined) });
    const page = {
      bringToFront: vi.fn().mockResolvedValue(undefined),
      context: vi.fn().mockReturnValue({ newCDPSession }),
      setViewportSize: vi.fn().mockResolvedValue(undefined),
      locator: vi.fn().mockReturnValue({ isVisible: vi.fn().mockResolvedValue(false) }),
      keyboard: { press: vi.fn().mockResolvedValue(undefined) },
      evaluate: vi.fn().mockImplementation((fn) => {
        const src = String(fn);
        if (src.includes('innerWidth')) return Promise.resolve(390);
        return Promise.resolve(undefined);
      }),
    };

    await expect(cdp.prepareScenarioPage(page)).rejects.toThrow(/390/);
  });

  it('returns early without touching a closed page (#410)', async () => {
    const bringToFront = vi.fn();
    const evaluate = vi.fn();
    const page = {
      isClosed: () => true,
      bringToFront,
      evaluate,
    };
    await expect(cdp.prepareScenarioPage(page)).resolves.toBeUndefined();
    expect(bringToFront).not.toHaveBeenCalled();
    expect(evaluate).not.toHaveBeenCalled();
  });
});
