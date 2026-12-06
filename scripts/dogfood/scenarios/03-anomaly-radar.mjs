export const name = 'anomaly-radar';

export async function run(page, ctx) {
  await page.getByRole('button', { name: '数据与异动', exact: true }).click();
  await page.locator('.ar-container').waitFor({ state: 'visible', timeout: 10000 });
  await page.getByText('衍生品筹码与短线精灵').waitFor({ state: 'visible', timeout: 8000 });

  // Wait for OI KPI to resolve from '--'
  await page.waitForFunction(
    () => {
      const card = document.querySelector('.ar-kpi-card b');
      return Boolean(card && card.textContent && card.textContent.trim() !== '--');
    },
    null,
    { timeout: 15000 },
  );

  // Switch symbol to ETHUSDT & period to 15m and verify no error banner
  await page.locator('.ar-container button.bn-pill-tab', { hasText: /^ETHUSDT$/ }).click();
  await page.locator('.ar-container button.bn-pill-tab', { hasText: /^15m$/ }).click();
  await page.waitForTimeout(1500);

  const errVisible = await page.locator('.ar-container', { hasText: /拉取 .* 衍生品指标失败/ }).isVisible().catch(() => false);
  if (errVisible) {
    throw new Error('AnomalyRadarView displayed derivatives fetch failure banner');
  }

  const kpiText = await page.locator('.ar-kpi-card').first().innerText();
  await ctx.screenshot('03-anomaly-radar');
  return { kpiPreview: kpiText.replace(/\s+/g, ' ').trim() };
}
