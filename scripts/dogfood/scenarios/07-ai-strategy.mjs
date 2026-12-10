export const name = 'ai-strategy';

async function assertNoHorizontalOverflow(page, label) {
  const overflowPx = await page.evaluate(() => {
    const doc = document.documentElement;
    return Math.max(0, doc.scrollWidth - window.innerWidth);
  });
  if (overflowPx > 2) {
    throw new Error(`${label} horizontal overflow detected: ${overflowPx}px`);
  }
  return overflowPx;
}

export async function run(page, ctx) {
  await page.getByRole('button', { name: 'AI 策略', exact: true }).click();
  await page.locator('.as-container').waitFor({ state: 'visible', timeout: 10000 });
  await page
    .getByText('AI 量化回测 · 模拟盘 · 币安 Testnet 自动托管')
    .waitFor({ state: 'visible', timeout: 8000 });

  // Verify zero horizontal overflow on the AI Strategy workspace
  const overflowPx = await assertNoHorizontalOverflow(page, 'AutoStrategyView');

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

  // Verify SVG equity curve rendered when backtest table is present
  const svgCount = await page.locator('.as-container svg').count();
  if (svgCount < 1) {
    throw new Error('AutoStrategyView expected rendered SVG equity curve after backtest comparison');
  }

  // Exercise RiskGuard preset switching (EventDrivenAoying), API drawer toggle, and save
  const presetSelect = page.getByLabel('主执行策略预设');
  if (await presetSelect.isVisible().catch(() => false)) {
    await presetSelect.selectOption('EventDrivenAoying');
  }
  const apiToggleBtn = page.getByRole('button', { name: /配置 Testnet API 与 AI 过滤|收起 Testnet & AI 密钥配置/ });
  if (await apiToggleBtn.isVisible().catch(() => false)) {
    await apiToggleBtn.click();
    await apiToggleBtn.click();
  }
  const saveCfgBtn = page.getByRole('button', { name: '仅保存配置 / 停止托管' });
  if (await saveCfgBtn.isVisible().catch(() => false)) {
    await saveCfgBtn.click();
  }
  const killBtn = page.getByRole('button', { name: /紧急一键全平/ });
  await killBtn.waitFor({ state: 'visible', timeout: 5000 });

  const rowCount = await page.locator('.as-container table tbody tr').count();

  // Strictly enter On-Chain Meme Radar sub-tab (never silently skip if missing)
  const memeTabBtn = page.getByRole('button', { name: /链上 P 小将/ });
  await memeTabBtn.waitFor({ state: 'visible', timeout: 8000 });
  await memeTabBtn.click();
  await page.getByText(/链上 P 小将 · 枯坐抓金狗雷达/).first().waitFor({ state: 'visible', timeout: 8000 });
  const memeOverflowPx = await assertNoHorizontalOverflow(page, 'MemeRadarTab');

  // Trigger scan_golden_dogs_now and verify deterministic sandbox candidates + honeypot guard
  const scanNowBtn = page.getByRole('button', { name: '立即扫链', exact: true });
  await scanNowBtn.waitFor({ state: 'visible', timeout: 8000 });
  await scanNowBtn.click();

  const memeAlertEl = page.locator('.as-container [role="alert"]').first();
  if (await memeAlertEl.isVisible().catch(() => false)) {
    const errText = await memeAlertEl.innerText().catch(() => '');
    if (errText.trim()) {
      throw new Error(`MemeRadarTab surfaced error alert: ${errText.trim()}`);
    }
  }

  const snipeBtn = page.getByRole('button', { name: '模拟冲狗' }).first();
  await snipeBtn.waitFor({ state: 'visible', timeout: 10000 });
  const blockedRugBtn = page.getByRole('button', { name: '高危禁止冲' }).first();
  await blockedRugBtn.waitFor({ state: 'visible', timeout: 5000 });
  if (!(await blockedRugBtn.isDisabled())) {
    throw new Error('MemeRadarTab honeypot candidate button "高危禁止冲" must remain disabled');
  }

  await snipeBtn.click();
  const sellBtn = page.getByRole('button', { name: '立即模拟卖出' }).first();
  await sellBtn.waitFor({ state: 'visible', timeout: 8000 });
  await sellBtn.click();

  const saveMemeCfgBtn = page.getByRole('button', { name: '保存扫链配置' });
  await saveMemeCfgBtn.waitFor({ state: 'visible', timeout: 5000 });
  await saveMemeCfgBtn.click();

  const resetMemeBtn = page.getByRole('button', { name: '重置模拟盘' });
  await resetMemeBtn.waitFor({ state: 'visible', timeout: 5000 });
  await resetMemeBtn.click();

  // Switch back to Quant tab before screenshot
  await page.getByRole('button', { name: /合约量化/ }).click();
  await page
    .getByText('AI 量化回测 · 模拟盘 · 币安 Testnet 自动托管')
    .waitFor({ state: 'visible', timeout: 8000 });

  await ctx.screenshot('07-ai-strategy');
  return {
    backtestRows: rowCount,
    overflowPx: Math.max(overflowPx, memeOverflowPx),
    memeVerified: true,
  };
}
