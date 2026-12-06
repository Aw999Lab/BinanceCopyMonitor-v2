export const name = 'square';

export async function run(page, ctx) {
  await page.getByRole('button', { name: '广场', exact: true }).click();
  await page.locator('.sq-shell').waitFor({ state: 'visible', timeout: 10000 });

  await page.locator('.sq-post-card').first().waitFor({ state: 'visible', timeout: 20000 });
  const cardCount = await page.locator('.sq-post-card').count();
  if (cardCount === 0) {
    throw new Error('Square feed rendered 0 posts');
  }

  // Open first post detail by clicking top-left header area (avoids hitting embedded image lightbox)
  try {
    await page.locator('.sq-post-card').first().click({ position: { x: 40, y: 24 } });
    await page.getByRole('button', { name: '← 返回广场' }).waitFor({ state: 'visible', timeout: 8000 });
    await page.locator('section[aria-label="公开评论与回复区"]').waitFor({ state: 'visible', timeout: 10000 });

    // Wait briefly for comments request to settle
    await page.waitForFunction(
      () => {
        const sec = document.querySelector('section[aria-label="公开评论与回复区"]');
        return Boolean(sec && !sec.textContent?.includes('加载中...'));
      },
      null,
      { timeout: 15000 },
    ).catch(() => {});

    await ctx.screenshot('04-square-detail');
  } finally {
    const lightboxClose = page.locator('.sq-lightbox-backdrop button', { hasText: '关闭' });
    if (await lightboxClose.isVisible().catch(() => false)) {
      await lightboxClose.click().catch(() => {});
    }
    const backBtn = page.getByRole('button', { name: '← 返回广场' });
    if (await backBtn.isVisible().catch(() => false)) {
      await backBtn.click().catch(() => {});
    }
  }
  await page.locator('.sq-post-card').first().waitFor({ state: 'visible', timeout: 8000 });

  return { feedPostCount: cardCount };
}
