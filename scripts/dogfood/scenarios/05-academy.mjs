export const name = 'academy';

export async function run(page, ctx) {
  await page.getByRole('button', { name: '学院', exact: true }).click();
  await page.locator('.ac-container').waitFor({ state: 'visible', timeout: 10000 });

  const lessonItems = page.locator('.ac-lesson-item');
  const count = await lessonItems.count();
  if (count !== 12) {
    throw new Error(`Expected 12 offline academy lessons, found ${count}`);
  }

  const firstTitle = await page.locator('.ac-reader h2').innerText();
  await lessonItems.nth(1).click();
  await page.waitForFunction(
    (prev) => {
      const h2 = document.querySelector('.ac-reader h2');
      return Boolean(h2 && h2.textContent && h2.textContent.trim() !== prev);
    },
    firstTitle,
    { timeout: 5000 },
  );
  const secondTitle = await page.locator('.ac-reader h2').innerText();

  await ctx.screenshot('05-academy');
  return { lessonCount: count, switchedTo: secondTitle };
}
