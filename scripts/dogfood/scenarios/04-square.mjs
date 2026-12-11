export const name = 'square';

async function dismissLightboxIfOpen(page) {
  const lightboxClose = page.locator('.sq-lightbox-backdrop button', { hasText: '关闭' });
  if (await lightboxClose.isVisible().catch(() => false)) {
    await lightboxClose.click({ timeout: 5000 });
  }
}

async function exitDetailIfOpen(page) {
  const backBtn = page.getByRole('button', { name: '← 返回广场' });
  if (await backBtn.isVisible().catch(() => false)) {
    await backBtn.click({ timeout: 5000 });
  }
}

export async function run(page, ctx) {
  // Dismiss any residual z-index:120 lightbox backdrop before clicking top-level nav
  await dismissLightboxIfOpen(page);
  await page.getByRole('button', { name: '广场', exact: true }).click();
  await page.locator('.sq-shell').waitFor({ state: 'visible', timeout: 10000 });

  // Reset residual post detail left open by a prior session before waiting for feed cards
  await exitDetailIfOpen(page);

  // Wait for feed fetch to settle even when cached posts render immediately, and fail fast on API error banners
  await page.waitForFunction(
    () => {
      const mid = document.querySelector('.sq-mid');
      if (!mid) return false;
      const text = mid.textContent || '';
      if (text.includes('拉取广场动态失败：')) return true;
      const midRefreshBtn = mid.querySelector('.sq-mid-header button');
      const mobileRefreshBtn = document.querySelector('button[aria-label="刷新广场动态"]');
      const stillLoading =
        text.includes('正在直连拉取币安广场实时内容...') ||
        Boolean(midRefreshBtn && midRefreshBtn.textContent?.includes('刷新中...')) ||
        Boolean(mobileRefreshBtn && mobileRefreshBtn.hasAttribute('disabled'));
      return !stillLoading;
    },
    null,
    { timeout: 20000 },
  );

  const midText = await page.locator('.sq-mid').innerText();
  if (midText.includes('拉取广场动态失败：')) {
    throw new Error(`Square feed failed to load: ${midText.slice(0, 200)}`);
  }

  await page.locator('.sq-post-card').first().waitFor({ state: 'visible', timeout: 20000 });
  const cardCount = await page.locator('.sq-post-card').count();
  if (cardCount === 0) {
    throw new Error('Square feed rendered 0 posts');
  }

  // Open first post detail by clicking top-left header area (avoids hitting embedded image lightbox)
  try {
    await page.locator('.sq-post-card').first().click({ position: { x: 40, y: 24 } });
    const backBtn = page.getByRole('button', { name: '← 返回广场' });
    await backBtn.waitFor({ state: 'visible', timeout: 8000 });
    const commentsSection = page.locator('section[aria-label="公开评论与回复区"]');
    await commentsSection.waitFor({ state: 'visible', timeout: 10000 });

    // Wait for comments header button to settle (avoids false timeout if comment body text mentions "加载中...")
    await page.waitForFunction(
      () => {
        const sec = document.querySelector('section[aria-label="公开评论与回复区"]');
        const refreshBtn = sec?.querySelector('button');
        return Boolean(sec && refreshBtn && !refreshBtn.textContent?.includes('加载中...'));
      },
      null,
      { timeout: 15000 },
    );

    const commentsText = await commentsSection.innerText();
    if (commentsText.includes('拉取公开评论失败：')) {
      throw new Error(`Square comments failed to load: ${commentsText.slice(0, 200)}`);
    }

    await ctx.screenshot('04-square-detail');

    await dismissLightboxIfOpen(page);
    await backBtn.click({ timeout: 8000 });
    await page.locator('.sq-post-card').first().waitFor({ state: 'visible', timeout: 8000 });
  } finally {
    await dismissLightboxIfOpen(page).catch((err) => {
      console.warn(`[04-square] finally dismissLightboxIfOpen failed: ${err instanceof Error ? err.message : String(err)}`);
    });
    await exitDetailIfOpen(page).catch((err) => {
      console.warn(`[04-square] finally exitDetailIfOpen failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  return { feedPostCount: cardCount };
}
