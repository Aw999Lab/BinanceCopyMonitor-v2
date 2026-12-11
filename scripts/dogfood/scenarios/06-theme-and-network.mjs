export const name = 'theme-and-network';

const EXPECTED_DARK_BG = 'rgb(24, 26, 32)';
const EXPECTED_LIGHT_BG = 'rgb(255, 255, 255)';

export async function run(page, ctx) {
  const initialTheme = await page.evaluate(
    () => document.documentElement.getAttribute('data-theme') || 'dark',
  );
  const themeBtn = page.locator('button[aria-label="切换主题"]');

  try {
    // Toggle once and verify exact #181A20 / #FFFFFF token color on .bn-header
    await themeBtn.click();
    const expectedNext = initialTheme === 'light' ? 'dark' : 'light';
    await page.waitForFunction(
      (t) => document.documentElement.getAttribute('data-theme') === t,
      expectedNext,
      { timeout: 5000 },
    );

    const toggledHeaderBg = await page.evaluate(() =>
      getComputedStyle(document.querySelector('.bn-header')).backgroundColor,
    );
    const expectedBg = expectedNext === 'light' ? EXPECTED_LIGHT_BG : EXPECTED_DARK_BG;
    if (toggledHeaderBg !== expectedBg) {
      throw new Error(`Theme '${expectedNext}' header background mismatch: got '${toggledHeaderBg}', expected '${expectedBg}'`);
    }
    await ctx.screenshot(`06-theme-${expectedNext}`);
  } finally {
    // Restore original theme so we don't mutate user preference
    const currentTheme = await page.evaluate(
      () => document.documentElement.getAttribute('data-theme') || 'dark',
    );
    if (currentTheme !== initialTheme) {
      await themeBtn.click();
      await page.waitForFunction(
        (t) => document.documentElement.getAttribute('data-theme') === t,
        initialTheme,
        { timeout: 5000 },
      );
    }
  }

  // Open Network & Notification drawer -> Network tab -> run endpoint probe (NEVER touch Notify/Secrets/API)
  await page.locator('button[aria-label="通知与语音电话配置"], button[aria-label*="通知"][aria-label*="网络"]').first().click();
  const drawer = page.locator('aside[aria-label="通知与网络配置抽屉"]');
  await drawer.waitFor({ state: 'visible', timeout: 5000 });

  const netTabRole = drawer.getByRole('tab', { name: '免梯网络', exact: true });
  const netBtnRole = drawer.getByRole('button', { name: '免梯网络', exact: true });
  const netTab = typeof netTabRole.or === 'function' ? netTabRole.or(netBtnRole).first() : netBtnRole;
  await netTab.click();
  await drawer.getByRole('button', { name: /立即测速|立即并发重测|测速中/ }).click();

  await page.waitForFunction(
    () => {
      const rows = Array.from(document.querySelectorAll('aside[aria-label="通知与网络配置抽屉"] tbody tr'));
      return rows.some((r) => /免梯直连|代理连通/.test(r.textContent || ''));
    },
    null,
    { timeout: 20000 },
  );

  const healthyCount = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('aside[aria-label="通知与网络配置抽屉"] tbody tr'));
    return rows.filter((r) => /免梯直连|代理连通/.test(r.textContent || '')).length;
  });

  await ctx.screenshot('06-network-drawer');
  await drawer.getByRole('button', { name: '关闭', exact: true }).click();
  await drawer.waitFor({ state: 'hidden', timeout: 5000 });

  return { initialTheme, healthyEndpoints: healthyCount };
}
