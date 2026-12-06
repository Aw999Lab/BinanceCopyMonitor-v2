export const name = 'futures-kline';

export async function run(page, ctx) {
  await page.getByRole('button', { name: '合约', exact: true }).click();
  await page.locator('.futures-workspace').waitFor({ state: 'visible', timeout: 10000 });

  // Wait for kline canvas and live price/bars
  const canvas = page.locator('.chart-body canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  const box = await canvas.boundingBox();
  if (!box || box.width < 100 || box.height < 100) {
    throw new Error(`Chart canvas dimensions invalid: ${JSON.stringify(box)}`);
  }

  // Wait for real klines count badge
  await page.locator('text=/\\d+根实盘K线/').waitFor({ state: 'visible', timeout: 15000 });
  const klineBadge = await page.locator('text=/\\d+根实盘K线/').first().innerText();

  // Check price ticks change within 10s
  const priceSamples = new Set();
  const start = Date.now();
  while (Date.now() - start < 10000) {
    const sample = await page.evaluate(() => {
      const symPrice = document.querySelector('.sym-header > div:nth-child(2) > div:first-child')?.textContent?.trim() || '';
      const tape = Array.from(document.querySelectorAll('.ticker-tape-btn')).map((el) => el.textContent?.trim() || '').join('|');
      return `${symPrice}::${tape}`;
    });
    if (sample && !sample.startsWith('--::')) {
      priceSamples.add(sample);
      if (priceSamples.size >= 2) break;
    }
    await page.waitForTimeout(500);
  }

  if (priceSamples.size === 0) {
    throw new Error('Futures header and ticker tape remained "--" with no live price');
  }
  if (priceSamples.size < 2) {
    throw new Error(`Ticker price did not tick within 10s (single snapshot: ${Array.from(priceSamples)[0].slice(0, 80)})`);
  }

  // Switch timeframe 15m -> 1h -> 15m
  await page.locator('.chart-tf-bar button.tf-btn', { hasText: /^1h$/ }).click();
  await page.waitForFunction(
    () => document.querySelector('.chart-tf-bar button.tf-btn.active')?.textContent?.trim() === '1h',
    null,
    { timeout: 5000 },
  );
  await page.locator('text=/\\d+根实盘K线/').waitFor({ state: 'visible', timeout: 15000 });

  await page.locator('.chart-tf-bar button.tf-btn', { hasText: /^15m$/ }).click();
  await page.waitForFunction(
    () => document.querySelector('.chart-tf-bar button.tf-btn.active')?.textContent?.trim() === '15m',
    null,
    { timeout: 5000 },
  );

  await ctx.screenshot('01-futures-kline');
  return { klineBadge, distinctPriceTicksObserved: priceSamples.size };
}
