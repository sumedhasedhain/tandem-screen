// Regenerates docs/screenshots from the running app: npm run screenshots
import { expect, test, type Page } from '@playwright/test';
import { synthetic } from '../scripts/synthetic.ts';
import { press, saved, step, title } from './helpers.ts';

const shot = (page: Page, name: string, fullPage = false) =>
  page.screenshot({ path: `docs/screenshots/${name}.png`, fullPage });
const studies = synthetic(96);

/** Decides like a careful reader, apart from some records where this reviewer sees it otherwise. */
async function screen(page: Page, count: number, differs: (n: number) => boolean) {
  for (let i = 0; i < count; i++) {
    const text = (await title(page).textContent())!.replace(/[.\W]+/g, ' ');
    const study = studies.find((s) => s.title.replace(/[.\W]+/g, ' ').trim() === text.trim());
    let choice = study?.fits ?? 'exclude';
    if (differs(i)) choice = choice === 'exclude' ? 'maybe' : 'exclude';
    const reason = /protocol|survey|review/.test(text) ? '5' : /athletes/.test(text) ? '1' : '2';
    const key = { include: 'i', maybe: 'm', exclude: reason }[choice];
    if (i === count - 1) await page.keyboard.press(key);
    else await press(page, key);
  }
}

test('screenshots', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open sample review' }).click();
  await step(page, 'Duplicates');
  await expect(page.locator('.group').first()).toBeVisible();
  await shot(page, 'duplicates');
  await page.getByRole('button', { name: /at once/ }).click();
  await page
    .getByRole('region', { name: /Similar title/ })
    .getByRole('button', { name: /different/ })
    .click();
  for (let left = 5; left >= 0; left--) {
    await page
      .getByRole('button', { name: /^Remove \d/ })
      .first()
      .click();
    await expect(page.locator('.group')).toHaveCount(left);
  }
  await step(page, 'Compare');
  await page.getByRole('button', { name: 'Save reviewer package' }).click();
  const pack = await saved(page, 'Fix the list and save the package');
  await step(page, 'Screen');
  await screen(page, 38, (n) => n % 13 === 5);
  await expect(page.getByText('Record 39 of 96', { exact: true })).toBeVisible();
  await shot(page, 'screening');
  await screen(page, 58, (n) => n % 17 === 3);

  const other = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  const second = await other.newPage();
  await second.goto('/');
  await second.locator('#open-file').setInputFiles(pack.file);
  await second.getByRole('dialog').getByLabel('Your name').fill('Reviewer 2');
  await second.getByRole('button', { name: 'Start screening' }).click();
  await screen(second, 12, (n) => n === 7);
  await expect(second.getByText('Record 13 of 96', { exact: true })).toBeAttached();
  await second.evaluate(() => window.scrollTo(0, 0));
  await second.getByRole('button', { name: 'Exclude', exact: true }).tap();
  await second.waitForTimeout(200);
  await shot(second, 'mobile');
  await second.keyboard.press('Escape');
  await screen(second, 84, (n) => n % 19 === 4);
  await step(second, 'Hand over');
  const decisions = await saved(second, 'Save decision file');
  await other.close();

  await step(page, 'Compare');
  await page.locator('#decision-file').setInputFiles(decisions.file);
  await page.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(page.locator('.opinions')).toBeVisible();
  await expect(page.locator('.status.shown')).toHaveCount(0, { timeout: 20_000 });
  await shot(page, 'compare');
  await page.locator('.agreement').screenshot({ path: 'docs/screenshots/agreement.png' });
  while (
    await page
      .locator('.desk')
      .getByText(/[1-9]\d* open/)
      .count()
  ) {
    const before = await page.locator('.desk .muted').first().textContent();
    await page.keyboard.press('i');
    await expect(page.locator('.desk .muted').first()).not.toHaveText(before!);
  }
  await step(page, 'Report');
  await shot(page, 'report', true);
  await page.getByRole('link', { name: 'All reviews' }).click();
  await expect(page.locator('.reviews li')).toHaveCount(1);
  await shot(page, 'reviews');
  await page.getByRole('link', { name: /Sample/ }).click();
  await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save backup' }).click(),
  ]);
  await page.screenshot({ path: 'test-results/backup-message.png' });
});
