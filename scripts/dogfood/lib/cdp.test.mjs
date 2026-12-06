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
});
