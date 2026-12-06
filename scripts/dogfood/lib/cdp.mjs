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

export async function getRenderedSummary(page) {
  return page.evaluate(() => {
    const root = document.getElementById('root');
    const text = root ? root.innerText.trim() : '';
    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    const bg = getComputedStyle(document.body).backgroundColor;
    const headerBg = document.querySelector('.bn-header')
      ? getComputedStyle(document.querySelector('.bn-header')).backgroundColor
      : '';
    return {
      url: window.location.href,
      title: document.title,
      theme,
      bodyBg: bg,
      headerBg,
      rootTextLength: text.length,
      preview: text.slice(0, 120),
    };
  });
}
