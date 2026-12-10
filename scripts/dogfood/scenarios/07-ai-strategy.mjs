export const name = 'ai-strategy';

export async function run(page, ctx) {
  await page.getByRole('button', { name: 'AI 策略', exact: true }).click();
  await page.locator('.as-container').waitFor({ state: 'visible', timeout: 10000 });
  await page
    .getByText('AI 量化回测 · 模拟盘 · 币安 Testnet 自动托管')
    .waitFor({ state: 'visible', timeout: 8000 });

  // Verify zero horizontal overflow on the AI Strategy workspace
  const overflowPx = await page.evaluate(() => {
    const doc = document.documentElement;
    return Math.max(0, doc.scrollWidth - window.innerWidth);
  });
  if (overflowPx > 2) {
    throw new Error(`AutoStrategyView horizontal overflow detected: ${overflowPx}px`);
  }

  // Trigger multi-preset backtest comparison and wait for calculation to settle
  const compareBtn = page.getByRole('button', {
    name: /拉取币安实盘 K 线并对比 [45] 套策略/,
  });
  await compareBtn.waitFor({ state: 'visible', timeout: 8000 });
  await compareBtn.click();

  await page.waitForFunction(
    () => {
      const container = document.querySelector('.as-container');
      if (!container) return false;
      const hasBacktestTable =
        container.querySelectorAll('table thead th').length >= 6 &&
        container.querySelectorAll('table tbody tr').length >= 4;
      const hasAlert = Boolean(container.querySelector('[role="alert"]'));
      return hasBacktestTable || hasAlert;
    },
    null,
    { timeout: 25000 },
  );

  // Verify RiskGuard form & Paper portfolio status remain visible without error alerts
  const alertEl = page.locator('.as-container [role="alert"]').first();
  if (await alertEl.isVisible().catch(() => false)) {
    const errText = await alertEl.innerText().catch(() => '');
    if (errText.trim()) {
      throw new Error(`AutoStrategyView surfaced error alert: ${errText.trim()}`);
    }
  }

  // Toggle sub-tab to On-Chain Meme Radar and back to Quant
  const memeTabBtn = page.getByRole('button', { name: /链上 P 小将/ });
  if (await memeTabBtn.isVisible().catch(() => false)) {
    await memeTabBtn.click();
    await page.getByText(/金狗|Meme|链上/).first().waitFor({ state: 'visible', timeout: 8000 });
    await page.getByRole('button', { name: /合约量化/ }).click();
    await page
      .getByText('AI 量化回测 · 模拟盘 · 币安 Testnet 自动托管')
      .waitFor({ state: 'visible', timeout: 8000 });
  }

  await ctx.screenshot('07-ai-strategy');
  const rowCount = await page.locator('.as-container table tbody tr').count();
  return { backtestRows: rowCount, overflowPx };
}
