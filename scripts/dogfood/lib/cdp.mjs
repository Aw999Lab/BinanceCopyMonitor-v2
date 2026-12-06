import { chromium } from 'playwright-core';

export async function connectMainPage(port = 9333, timeoutMs = 15000) {
  const endpoint = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;

  while (Date.now() < deadline) {
    try {
      const browser = await chromium.connectOverCDP(endpoint, { timeout: 5000 });
      const pages = browser.contexts().flatMap((ctx) => ctx.pages());
      const mainPage =
        pages.find((p) => {
          const u = p.url();
          return !u.includes('#alert-overlay') && (u.includes('localhost') || u.includes('tauri') || u.includes('index.html'));
        }) || pages.find((p) => !p.url().includes('#alert-overlay'));

      if (mainPage) {
        await mainPage.bringToFront().catch(() => {});
        await mainPage.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
        const hasRoot = await mainPage
          .evaluate(() => {
            const root = document.getElementById('root');
            return Boolean(root && root.innerText && root.innerText.trim().length > 0);
          })
          .catch(() => false);
        if (hasRoot) {
          return { browser, page: mainPage };
        }
      }
      await browser.close().catch(() => {});
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  throw new Error(
    `Failed to attach to WebView2 main page over CDP (${endpoint}) within ${timeoutMs}ms: ${lastErr ? String(lastErr) : 'main page #root empty or not found'}`,
  );
}

export async function prepareScenarioPage(page) {
  if (!page) return;
  await page.bringToFront().catch(() => {});

  const drawer = page.locator('aside[aria-label="通知与网络配置抽屉"]');
  if (await drawer.isVisible().catch(() => false)) {
    const closeBtn = drawer.getByRole('button', { name: '关闭', exact: true });
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click().catch(() => {});
    } else {
      await page.keyboard.press('Escape').catch(() => {});
    }
  }

  await page
    .evaluate(() => {
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo(0, 0);
      }
    })
    .catch(() => {});
}

export async function getRenderedSummary(page) {
  return page.evaluate(() => {
    const root = document.getElementById('root');
    const text = root ? root.innerText.trim() : '';
    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    const bg = getComputedStyle(document.body).backgroundColor;
    const headerBg = document.querySelector('.bn-header')
      ? getComputedStyle(document.querySelector('.bn-header')).backgroundColor
      : '';
    const hasSandboxBadge = Boolean(
      Array.from(document.querySelectorAll('.bn-h-right .micro-badge')).find(
        (el) => el.textContent?.trim() === '试用分身',
      ),
    );
    return {
      url: window.location.href,
      title: document.title,
      theme,
      bodyBg: bg,
      headerBg,
      hasSandboxBadge,
      rootTextLength: text.length,
      preview: text.slice(0, 120),
    };
  });
}
