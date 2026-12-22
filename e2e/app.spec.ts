import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { asRis, synthetic } from '../scripts/synthetic.ts';
import { prismaSvg } from '../src/core/prisma.ts';
import {
  accessible,
  breakStorage,
  importFile,
  press,
  repairStorage,
  ris,
  saved,
  startReview,
  step,
  title,
} from './helpers.ts';

let problems: string[] = [];
const watch = (page: Page) => {
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('QuotaExceeded') && !m.text().includes('full'))
      problems.push(m.text());
  });
  page.on('request', (r) => {
    if (!/^(http:\/\/localhost:4211|blob:|data:)/.test(r.url()))
      problems.push(`request: ${r.url()}`);
  });
};
test.beforeEach(({ page }) => {
  problems = [];
  watch(page);
});
test.afterEach(() => expect(problems).toEqual([]));

test('two reviewers, from import to a settled report', async ({ page, browser }) => {
  // The lead reviewer opens the sample and works through the duplicates.
  await page.goto('/');
  await accessible(page);
  await page.getByRole('button', { name: 'Open sample review' }).click();
  await expect(page.getByText('114 records imported, 0 removed')).toBeVisible();
  await accessible(page);
  await step(page, 'Compare');
  await expect(page.getByText(/First check 16 possible duplicates/)).toBeVisible();
  await page.getByRole('button', { name: 'Check duplicates' }).click();
  await accessible(page);
  await page.getByRole('button', { name: 'Confirm these 9 at once' }).click();
  await expect(page.locator('.group')).toHaveCount(7);
  const lookalike = page.getByRole('region', { name: /Similar title/ });
  await expect(lookalike.locator('.differs').first()).toBeVisible();
  await lookalike.getByRole('button', { name: 'These are different' }).click();
  await expect(page.locator('.group')).toHaveCount(6);
  for (let left = 5; left >= 0; left--) {
    await page
      .getByRole('button', { name: /^Remove \d duplicate/ })
      .first()
      .click();
    await expect(page.locator('.group')).toHaveCount(left);
  }
  await expect(page.getByText('18 records removed as duplicate')).toBeVisible();

  // Package before the lead has screened, and again afterwards: it must not change.
  await step(page, 'Compare');
  await expect(page.locator('#decision-file')).toBeDisabled();
  await page.getByRole('button', { name: 'Save reviewer package' }).click();
  const pack = await saved(page, 'Fix the list and save the package');
  await step(page, 'Screen');
  await accessible(page);
  await page.keyboard.press('n');
  await page.keyboard.type('LEAD-SECRET');
  await page.keyboard.press('Escape');
  await press(page, '2');
  for (let i = 0; i < 94; i++) await press(page, i % 3 ? 'i' : '1');
  await page.keyboard.press('m');
  await expect(
    page.getByText('All 96 records are decided.', { exact: false }).first(),
  ).toBeVisible();
  await step(page, 'Compare');
  expect((await saved(page, 'Save the package again')).text).toBe(pack.text);
  expect(pack.text).not.toContain('LEAD-SECRET');
  expect(pack.text).not.toContain('Reviewer 1');

  // The second reviewer, in another browser profile.
  const other = await browser.newContext();
  const second = await other.newPage();
  watch(second);
  await second.goto('/');
  await second.locator('#open-file').setInputFiles(pack.file);
  await second.getByRole('dialog').getByLabel('Your name').fill('Ben');
  await second.getByRole('button', { name: 'Start screening' }).click();
  await expect(second.getByText('Record 1 of 96', { exact: true })).toBeVisible();
  await expect(second.locator('body')).not.toContainText(/LEAD-SECRET|Reviewer 1/);
  await expect(second.locator('.tally')).toContainText('0 include');
  const steps = second.getByRole('navigation', { name: 'Steps' }).getByRole('link');
  await expect(steps).toHaveText([/Screen/, /Hand over/]);
  // The report and records addresses lead nowhere for the second reviewer.
  await second.evaluate(() => (location.hash = location.hash.replace('screen', 'report')));
  await expect(title(second)).toBeVisible();
  await expect(second.getByText('PRISMA')).toHaveCount(0);

  await second.keyboard.press('n');
  await second.keyboard.type('Population is clear from the title.');
  await second.keyboard.press('Escape');
  await press(second, 'i'); // Conflict: the lead excluded this one.
  for (let i = 0; i < 94; i++) await press(second, i % 3 ? 'i' : i < 3 ? 'm' : '1');
  await second.keyboard.press('e');
  await second.keyboard.press('e');
  await expect(second.locator('.finished')).toBeVisible();
  await second.getByRole('button', { name: 'Next: hand over' }).click();
  await accessible(second);
  const decisions = await saved(second, 'Save decision file');
  await other.close();

  // Merge. A wrong file is refused first.
  await page.locator('#decision-file').setInputFiles(pack.file);
  await expect(page.getByRole('alert')).toContainText('reviewer package, not a decision file');
  await page.locator('#decision-file').setInputFiles(decisions.file);
  await expect(page.getByRole('dialog')).toContainText('The file is complete.');
  await page.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(page.getByText('Conflict 1 of 3', { exact: true })).toBeVisible();
  await expect(page.getByText('LEAD-SECRET')).toBeVisible();
  await expect(page.getByText('Population is clear from the title.')).toBeVisible();
  await expect(page.locator('.agreement')).toContainText('96.9%');
  await accessible(page);
  const kappa = await page.locator('.figures').textContent();

  await step(page, 'Report');
  await expect(page.locator('.figure')).toContainText('DRAFT: 3 records are not settled yet');
  await step(page, 'Compare');
  await page.locator('#resolution-note').fill('Agreed in our meeting.');
  await page.keyboard.press('Escape');
  await page.keyboard.press('i');
  await expect(page.getByText('Conflict 2 of 3', { exact: true })).toBeVisible();
  await page.keyboard.press('e');
  await page.keyboard.press('3');
  await expect(page.getByText('Conflict 3 of 3', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('2 settled, 1 open')).toBeVisible();
  await page.getByRole('button', { name: /Include/ }).click();
  await expect(page.getByText('Every conflict is settled.', { exact: true })).toBeVisible();
  expect(await page.locator('.figures').textContent()).toBe(kappa);

  // The first decisions are final now.
  await step(page, 'Screen');
  await expect(page.getByText('these are final')).toBeVisible();
  await expect(page.getByRole('button', { name: /Include/ })).toBeDisabled();

  await step(page, 'Report');
  await expect(page.locator('.figure')).not.toContainText('DRAFT');
  await accessible(page);
  const text = (await page.locator('.figure').textContent())!;
  const count = (label: string) => Number(new RegExp(`${label} \\(n = (\\d+)\\)`).exec(text)![1]);
  expect(count('Databases') + count('Registers')).toBe(114);
  expect(count('Duplicate records removed')).toBe(18);
  expect(count('Records screened')).toBe(96);
  expect(count('Records excluded') + count('Reports sought for retrieval')).toBe(96);
  const sought = count('Reports sought for retrieval');
  const risFile = await saved(page, `Included records, RIS (${sought})`);
  expect(risFile.text.match(/^TY {2}- /gm)).toHaveLength(sought);
  const csv = await saved(page, `Included records, CSV (${sought})`);
  expect(csv.text.split('\r\n')).toHaveLength(sought + 2);
  const all = await saved(page, 'All records with decisions, CSV (114)');
  expect(all.text).toContain('Agreed in our meeting.');
  expect((await saved(page, 'Save diagram (SVG)')).text).toContain(`Records screened (n = 96)`);

  // A backup opens as a separate, complete copy.
  const backup = await saved(page, 'Save backup');
  await page.getByRole('link', { name: 'All reviews' }).click();
  expect(backup.name).toContain('private-backup');
  await page.locator('#open-file').setInputFiles(backup.file);
  await expect(page.getByRole('dialog')).toContainText('you are no longer blind');
  await accessible(page);
  await page.getByRole('button', { name: 'I am Reviewer 1, open it' }).click();
  await step(page, 'Report');
  expect(await page.locator('.figure').textContent()).toBe(text);
  await page.getByRole('link', { name: 'All reviews' }).click();
  await expect(page.locator('.reviews li')).toHaveCount(2);
});

test('nothing is lost by reloading right after a key press', async ({ page }) => {
  await startReview(page, 6);
  await step(page, 'Screen');
  for (const key of ['i', 'm', '2']) {
    await press(page, key);
    await page.reload();
  }
  await expect(page.getByText('Record 4 of 6', { exact: true })).toBeVisible();
  await expect(page.locator('.tally')).toHaveText(/1 include\s*1 maybe\s*1 exclude\s*3 to go/);
  await page.keyboard.press('n');
  await page.keyboard.type('Half a sentence, then the browser clo');
  await expect(page.getByText('Note saved')).toBeVisible();
  await page.reload();
  await expect(page.locator('#note')).toHaveValue('Half a sentence, then the browser clo');
  // Leaving without any pause also keeps the note.
  await page.locator('#note').fill('Changed');
  await page.keyboard.press('Escape');
  await press(page, 'j');
  await press(page, 'k');
  await expect(page.locator('#note')).toHaveValue('Changed');
});

test('a failed write keeps the decision on screen until it is saved', async ({ page }) => {
  await startReview(page, 3);
  await step(page, 'Screen');
  await breakStorage(page);
  await page.keyboard.press('2');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('NOT saved: “Exclude: Wrong intervention”.');
  await expect(alert).toContainText('no storage left');
  await expect(page.getByText('Record 1 of 3', { exact: true })).toBeVisible();
  await accessible(page);
  // Other keys cannot walk away from it.
  await page.keyboard.press('i');
  await page.keyboard.press('j');
  await expect(page.getByText('Record 1 of 3', { exact: true })).toBeVisible();
  const backup = await saved(page, 'Save a backup file with it');
  const mine = (JSON.parse(backup.text) as { mine: { decision: string; reason: string }[] }).mine;
  expect(mine).toMatchObject([{ decision: 'exclude', reason: 'Wrong intervention' }]);
  await page.locator('.alert').evaluate((e) => (e.id = 'first-alert'));
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#first-alert')).toHaveCount(0);
  await expect(alert).toContainText('NOT saved');
  await repairStorage(page);
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Record 2 of 3', { exact: true })).toBeVisible();
  await expect(page.locator('.alert')).toHaveCount(0);

  await breakStorage(page);
  await page.keyboard.press('n');
  await page.keyboard.type('keep me');
  await expect(alert).toContainText('NOT saved: your note');
  await expect(page.locator('.alert')).toBeVisible();
  await page.locator('.alert').evaluate((e) => (e.id = 'first-alert'));
  await page.getByRole('link', { name: 'Report' }).click();
  await expect(page.locator('#first-alert')).toHaveCount(0);
  await expect(alert).toContainText('NOT saved: your note');
  await expect(page.locator('#note')).toHaveValue('keep me');
  await expect(page).toHaveURL(/\/screen$/);
  await repairStorage(page);
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.alert')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#note')).toHaveValue('keep me');
});

for (const recovered of [false, true])
  test(`a note cannot hide a failed decision (storage ${recovered ? 'back' : 'still broken'})`, async ({
    page,
  }) => {
    await startReview(page, 3);
    await step(page, 'Screen');
    await breakStorage(page);
    await page.keyboard.press('2');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('NOT saved: “Exclude: Wrong intervention”.');
    if (recovered) await repairStorage(page);
    await page.locator('#note').fill('typed later');
    if (recovered) await expect(page.getByText('Note saved')).toBeVisible();
    else await expect(alert).toContainText('“Exclude: Wrong intervention” and your note.');
    await expect(alert).toContainText('NOT saved: “Exclude: Wrong intervention”');
    const backup = await saved(page, 'Save a backup file with it');
    expect((JSON.parse(backup.text) as { mine: unknown[] }).mine).toMatchObject([
      { decision: 'exclude', reason: 'Wrong intervention', note: 'typed later' },
    ]);
    if (!recovered) await repairStorage(page);
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('Record 2 of 3', { exact: true })).toBeVisible();
    await page.reload();
    await press(page, 'k');
    await expect(page.locator('.verdict')).toContainText('Exclude: Wrong intervention');
    await expect(page.locator('#note')).toHaveValue('typed later');
  });

test('a double click acts once', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Title of the review').fill('Balance review');
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Start review' }).dblclick();
  await page.locator('#import-file').setInputFiles({
    name: 'search.ris',
    mimeType: 'text/plain',
    buffer: Buffer.from(ris(300)),
  });
  await page.getByRole('button', { name: 'Add 300 records' }).evaluate((b: HTMLButtonElement) => {
    b.click();
    b.click();
    b.form!.requestSubmit();
  });
  await expect(page.getByText('300 records imported, 0 removed')).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('link', { name: 'All reviews' }).click();
  await expect(page.locator('.reviews li')).toHaveCount(1);
});

test('two tabs never overwrite each other', async ({ page, context }) => {
  await startReview(page, 4);
  await step(page, 'Screen');
  const tab = await context.newPage();
  watch(tab);
  await tab.goto(page.url());
  await expect(tab.getByText('Record 1 of 4', { exact: true })).toBeVisible();

  // Normally the other tab is told at once.
  await press(page, 'i');
  await expect(tab.locator('.verdict')).toContainText('Include');
  await expect(tab.locator('.tally')).toContainText('1 include');

  // If the message does not arrive, the check inside the transaction still holds.
  await press(tab, 'j');
  await page.evaluate(() => (BroadcastChannel.prototype.postMessage = () => undefined));
  await press(page, 'i');
  await tab.keyboard.press('1');
  await expect(tab.getByRole('alert')).toContainText('Another tab already recorded “Include”');
  await expect(tab.locator('.verdict')).toContainText('Include');
  await press(tab, '1');
  await tab.reload();
  await expect(tab.locator('.tally')).toHaveText(/1 include\s*0 maybe\s*1 exclude\s*2 to go/);

  // Notes written in both tabs on one record are both kept.
  await expect(tab.getByText('Record 3 of 4', { exact: true })).toBeVisible();
  await expect(page.getByText('Record 3 of 4', { exact: true })).toBeVisible();
  await page.locator('#note').fill('from the first tab');
  await expect(page.getByText('Note saved')).toBeVisible();
  await tab.locator('#note').fill('from the second tab');
  await expect(tab.getByText('Note saved')).toBeVisible();
  await tab.reload();
  await expect(tab.locator('#note')).toHaveValue('from the first tab\nfrom the second tab');
});

test('the keyboard does what the list says and nothing by accident', async ({ page }) => {
  await startReview(page, 5);
  await step(page, 'Screen');
  await expect(title(page)).toBeFocused();
  // Holding a key decides one record, not a row of them.
  await page.keyboard.down('i');
  for (let i = 0; i < 5; i++) await page.keyboard.down('i');
  await page.keyboard.up('i');
  await expect(page.getByText('Record 2 of 5', { exact: true })).toBeVisible();
  await expect(page.locator('.tally')).toContainText('1 include');
  // Browser shortcuts are left alone.
  await page.keyboard.press('Control+i');
  await expect(page.locator('.tally')).toContainText('1 include');
  // E waits for a reason; Esc cancels.
  await page.keyboard.press('e');
  await expect(page.locator('.bar')).toHaveClass(/armed/);
  await page.keyboard.press('Escape');
  await expect(page.locator('.bar')).not.toHaveClass(/armed/);
  await page.keyboard.press('e');
  await press(page, '3');
  await expect(title(page)).toBeFocused();
  // Undo goes back to the record and clears it.
  await press(page, 'u');
  await expect(page.getByText('Record 2 of 5', { exact: true })).toBeVisible();
  await expect(page.locator('.verdict')).toContainText('Not decided');
  await press(page, 'm');
  // Letters in the note are text.
  await page.keyboard.press('n');
  await page.keyboard.type('i e m 1');
  await page.keyboard.press('Escape');
  await expect(title(page)).toBeFocused();
  await expect(page.locator('.tally')).toHaveText(/1 include\s*1 maybe\s*0 exclude\s*3 to go/);
  // Single-key shortcuts can be switched off, and stay off.
  await page.keyboard.press('?');
  await accessible(page);
  await page.getByLabel('Use single-key shortcuts').uncheck();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await page.keyboard.press('i');
  await expect(page.locator('.tally')).toContainText('1 include');
  await page.getByRole('button', { name: 'Include', exact: true }).click();
  await expect(page.locator('.tally')).toContainText('2 include');
});

test('import shows what it read and lets the encoding be corrected', async ({ page }) => {
  await startReview(page, 1);
  const input = page.locator('#import-file');
  await input.setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b') });
  await expect(page.getByRole('alert')).toContainText('No RIS, PubMed or BibTeX records');
  const mac = Buffer.concat([
    Buffer.from('TY  - JOUR\nTI  - Pr'),
    Buffer.from([0x8e]), // é in Mac OS Roman
    Buffer.from('vention <img src=x onerror=alert(1)>\n'),
  ]);
  await input.setInputFiles({ name: 'old.ris', mimeType: 'text/plain', buffer: mac });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('has no end marker');
  await dialog.getByLabel('Text encoding').selectOption('macintosh');
  await expect(dialog.locator('.titles')).toContainText('Prévention <img src=x onerror=alert(1)>');
  await accessible(page);
  await dialog.getByLabel('Kind of source').selectOption('register');
  await dialog.getByRole('button', { name: 'Add 1 record' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await step(page, 'Screen');
  await press(page, 'j');
  await expect(title(page)).toHaveText('Prévention <img src=x onerror=alert(1)>');
  await expect(title(page).locator('img')).toHaveCount(0);
  await press(page, 'i');
  await step(page, 'Records');
  await page.getByRole('button', { name: 'Remove old' }).click();
  await expect(page.getByRole('alert')).toContainText('already screened 1 record');
});

test('5,000 records stay responsive', async ({ page }) => {
  await startReview(page, 1);
  const started = Date.now();
  await importFile(page, 'big.ris', asRis(synthetic(4999)), 4999);
  console.log(`import of 4,999 records: ${Date.now() - started} ms`);
  await expect(page.getByRole('button', { name: /^Next: / })).toBeVisible();
  await step(page, 'Screen');
  await expect(page.getByText('Record 1 of 5,000', { exact: true })).toBeVisible();
  // Time from the key press until the next record has been painted, measured inside the page.
  const times = await page.evaluate(async () => {
    const out: number[] = [];
    const position = () => document.querySelector('.position')?.textContent;
    for (let i = 0; i < 40; i++) {
      const before = position();
      const start = performance.now();
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: i % 2 ? 'i' : '1', bubbles: true }),
      );
      while (position() === before) await new Promise((r) => setTimeout(r));
      await new Promise((r) => requestAnimationFrame(r));
      out.push(performance.now() - start);
      await new Promise((r) => setTimeout(r, 5));
    }
    return out.sort((a, b) => a - b);
  });
  const [median, slowest] = [times[20]!, times.at(-1)!];
  console.log(
    `5,000 records, key press to next record: median ${median.toFixed(0)} ms, slowest ${slowest.toFixed(0)} ms`,
  );
  expect(median).toBeLessThan(process.env.CI ? 1500 : 150);
  await page.reload();
  await expect(page.getByText('Record 41 of 5,000', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show list' }).click();
  const wanted = synthetic(4320).at(-1)!.title;
  await page.getByLabel('Search').fill(wanted);
  await expect(page.locator('.rows li')).toHaveCount(1);
  await accessible(page);
  await page.locator('.rows button').click();
  await expect(page.getByText('Record 4,321 of 5,000', { exact: true })).toBeVisible();
});

test('opens without a network and sends nothing', async ({ page, context }) => {
  await startReview(page, 3);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.reload();
  await step(page, 'Screen');
  await press(page, 'i');
  await page.reload();
  await expect(page.getByText('Record 2 of 3', { exact: true })).toBeVisible();
  await page.goto('/');
  await page.getByRole('button', { name: 'Open sample review' }).click();
  await expect(page.getByText('114 records imported')).toBeVisible();
  await context.setOffline(false);
  const blocked = await page.evaluate(() =>
    fetch('/icon.svg').then(
      () => 'allowed',
      () => 'blocked',
    ),
  );
  expect(blocked).toBe('blocked');
  problems = problems.filter((p) => !p.includes('Content Security Policy'));
});

test('works on a phone and in dark colours', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  watch(page);
  const fits = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  await page.goto('/');
  await fits();
  await page.getByRole('button', { name: 'Open sample review' }).tap();
  await expect(page.getByText('114 records imported')).toBeVisible();
  await fits();
  await step(page, 'Duplicates');
  await expect(page.locator('.group').first()).toBeVisible();
  await fits();
  await step(page, 'Screen');
  await fits();
  await accessible(page);
  await expect(page.getByRole('button', { name: 'Include', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: 'Exclude', exact: true }).tap();
  const reason = page.getByRole('button', { name: 'Wrong outcome' });
  await expect(reason).toBeInViewport();
  await reason.tap();
  await expect(page.getByText('Record 2 of 114', { exact: true })).toBeVisible();
  await step(page, 'Report');
  await expect(page.locator('.figure')).toBeVisible();
  await fits();
  await accessible(page);
  await context.close();
});

test('says so when the browser has no storage to offer', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('denied', 'SecurityError');
    };
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('may be turned off in private windows');
  problems = problems.filter((p) => !p.includes('denied'));
});

test('a review can be deleted after asking, and its address then explains itself', async ({
  page,
}) => {
  await startReview(page, 2);
  const address = page.url();
  await page.getByRole('link', { name: 'All reviews' }).click();
  await page.getByRole('button', { name: 'Delete Balance review' }).click();
  await page.getByRole('button', { name: 'Keep it' }).click();
  await expect(page.locator('.reviews li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Delete Balance review' }).click();
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByText('No reviews in this browser yet')).toBeVisible();
  await page.goto(address);
  await expect(page.getByRole('alert')).toContainText('not in this browser');
});

for (const told of [true, false])
  test(`undo leaves a newer decision from another tab alone (${told ? 'told' : 'not told'})`, async ({
    page,
    context,
  }) => {
    await startReview(page, 4);
    await step(page, 'Screen');
    await press(page, 'i');
    const tab = await context.newPage();
    watch(tab);
    await tab.goto(page.url());
    await expect(tab.getByText('Record 2 of 4', { exact: true })).toBeVisible();
    if (!told) await tab.evaluate(() => (BroadcastChannel.prototype.postMessage = () => undefined));
    await press(tab, 'k');
    await press(tab, '2');
    if (told) await expect(page.locator('.tally')).toContainText('1 exclude');
    await page.keyboard.press('u');
    await expect(page.getByRole('alert')).toContainText(
      'Nothing was undone. Another tab changed this record later, to “Exclude: Wrong intervention”.',
    );
    await page.reload();
    await expect(page.locator('.tally')).toHaveText(/0 include\s*0 maybe\s*1 exclude\s*3 to go/);
  });

test('a failed undo can be tried again or dropped', async ({ page }) => {
  await startReview(page, 3);
  await step(page, 'Screen');
  await press(page, 'i');
  const alert = page.getByRole('alert');
  for (const way of ['Drop it', 'Try again']) {
    await breakStorage(page);
    await page.keyboard.press('u');
    await expect(alert).toContainText('NOT saved: the undone decision');
    await repairStorage(page);
    await alert.getByRole('button', { name: way }).click();
    await expect(page.locator('.alert')).toHaveCount(0);
  }
  await expect(page.locator('.tally')).toContainText('0 include');
  await page.reload();
  await expect(page.locator('.tally')).toContainText('0 include');
});

test('agreement stays fixed when the other reviewer changes a decision later', async ({
  page,
  browser,
}) => {
  await startReview(page, 4);
  await step(page, 'Compare');
  await page.getByRole('button', { name: 'Save reviewer package' }).click();
  const pack = await saved(page, 'Fix the list and save the package');
  await step(page, 'Screen');
  for (const key of ['i', 'i', '1']) await press(page, key);
  await page.keyboard.press('1');
  await expect(page.locator('.finished')).toBeVisible();

  const other = await browser.newContext();
  const second = await other.newPage();
  await second.goto('/');
  await second.locator('#open-file').setInputFiles(pack.file);
  await second.getByRole('dialog').getByLabel('Your name').fill('Ben');
  await second.getByRole('button', { name: 'Start screening' }).click();
  for (const key of ['i', '1', '1']) await press(second, key);
  await second.keyboard.press('2');
  await expect(second.locator('.finished')).toBeVisible();
  await step(second, 'Hand over');
  const first = await saved(second, 'Save decision file');
  await step(second, 'Screen');
  while (!(await second.locator('.position').textContent())?.includes('Record 2 of 4'))
    await press(second, 'k');
  await press(second, 'i');
  await step(second, 'Hand over');
  const changed = await saved(second, 'Save decision file');
  await other.close();

  await step(page, 'Compare');
  await page.locator('#decision-file').setInputFiles(first.file);
  await page.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(page.locator('.figures')).toContainText('75.0%');
  const figures = await page.locator('.figures').textContent();
  await page.keyboard.press('i');
  await expect(page.getByText('Every conflict is settled.', { exact: true })).toBeVisible();
  await page.getByText('A newer decision file from Ben').click();
  await page.locator('#decision-file').setInputFiles(changed.file);
  await expect(page.getByRole('dialog')).toContainText('1 decision changed, 0 reasons');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  const mark = 'a newer file from Ben changed 1 decision and added 0';
  await expect(page.locator('.agreement')).toContainText(mark);
  expect(await page.locator('.figures').textContent()).toBe(figures);
  await accessible(page);
  await step(page, 'Report');
  await expect(page.locator('.agreed')).toContainText('75.0% of 4 records');
  await expect(page.locator('.agreed')).toContainText(mark);
});

test('no backup is offered that would not open again', async ({ page }) => {
  await startReview(page, 2);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('tandem-screen');
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction('records', 'readwrite');
    const store = tx.objectStore('records');
    store.getAll().onsuccess = (event) => {
      const row = (event.target as IDBRequest<{ year: unknown }[]>).result[0]!;
      store.put({ ...row, year: 'damaged' });
    };
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  });
  await page.reload();
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.getByRole('button', { name: 'Save backup' }).click();
  await expect(page.getByRole('dialog')).toContainText('could not be opened again');
  await accessible(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('No backup yet')).toBeVisible();
  expect(downloads).toBe(0);
});

test('doubtful duplicates are shown but not ticked', async ({ page }) => {
  await startReview(page, 1);
  const entry = (title: string, more = '') =>
    `TY  - JOUR\nTI  - ${title}\nPY  - 2020\n${more}ER  - \n`;
  const text =
    entry('Balance training for older people, part 1', 'AD  - Oslo\n') +
    entry('Balance training for older people, part 2') +
    entry('Editorial').repeat(25);
  await page.locator('#import-file').setInputFiles({
    name: 'more.ris',
    mimeType: 'text/plain',
    buffer: Buffer.from(text),
  });
  await page.getByText('1 field will not be kept').click();
  await expect(page.getByRole('dialog')).toContainText('AD (1 record).');
  await page.getByRole('button', { name: 'Add 27 records' }).click();
  await step(page, 'Duplicates');
  await expect(page.locator('.group')).toHaveCount(1);
  await expect(page.getByText(/^25 records have a title/)).toContainText('“Editorial”');
  const box = page.getByRole('checkbox', { name: 'Same record as the kept one' });
  await expect(box).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Tick the records' })).toBeDisabled();
  await accessible(page);
  await box.check();
  await page.getByRole('button', { name: 'Remove 1 duplicate' }).click();
  await expect(page.getByText('1 record removed as duplicate')).toBeVisible();
});

test('offers a new version and changes to it only when asked', async ({ page, context }) => {
  const file = 'dist/sw.js';
  const other = await context.newPage();
  watch(other);
  await other.goto('/');
  const before = readFileSync(file, 'utf8');
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect(page.locator('.update')).toHaveCount(0);
  try {
    writeFileSync(file, before.replace(/tandem-screen-[\da-f]{12}/, 'tandem-screen-000000000000'));
    appendFileSync(file, '\n');
    // What happens when someone comes back to a tab that stayed open.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.locator('.update')).toContainText('A new version');
    await expect(other.locator('.update')).toContainText('A new version');
    await accessible(page);
    const caches = () => page.evaluate(() => window.caches.keys());
    expect(await caches()).toHaveLength(2);
    await Promise.all([
      page.waitForEvent('load'),
      page.getByRole('button', { name: 'Reload and use it' }).click(),
    ]);
    await expect(page.locator('.update')).toHaveCount(0);
    await expect.poll(caches).toEqual(['tandem-screen-000000000000']);
    // The other tab was left alone, and its button still works.
    await Promise.all([
      other.waitForEvent('load'),
      other.getByRole('button', { name: 'Reload and use it' }).click(),
    ]);
    await expect(other.locator('.update')).toHaveCount(0);
  } finally {
    writeFileSync(file, before);
  }
});

for (const font of ['Arial', 'Verdana, "DejaVu Sans"'])
  test(`the text of the flow diagram fits its boxes in ${font}`, async ({ page }) => {
    const source = { name: 'Cochrane Central Register of Controlled Trials', count: 20000 };
    const n = 20000;
    const svg = prismaSvg({
      sources: [
        { ...source, kind: 'database' },
        { ...source, kind: 'register' },
      ],
      databases: n,
      registers: n,
      identified: n,
      duplicates: n,
      screened: n,
      excluded: n,
      sought: n,
      pending: n,
      conflicts: 0,
    });
    await page.setContent(svg.replace(/font-family="[^"]*"/, `font-family='${font}'`));
    const outside = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll('rect[stroke][fill="#fff"]')].map((r) =>
        (r as SVGRectElement).getBBox(),
      );
      const whole = document.querySelector('svg')!.viewBox.baseVal;
      return [...document.querySelectorAll('text:not([transform])')].flatMap((t) => {
        const b = (t as SVGTextElement).getBBox();
        const box = boxes.find(
          (r) => b.x >= r.x && b.x < r.x + r.width && b.y >= r.y && b.y < r.y + r.height,
        );
        const right = (box ?? whole).x + (box ?? whole).width - 6;
        return b.x + b.width > right
          ? [`${t.textContent}: ${Math.round(b.x + b.width - right)}`]
          : [];
      });
    });
    expect(outside).toEqual([]);
  });

test('leaving a page before its slow work starts shows no error', async ({ page }) => {
  await startReview(page, 3);
  const records = page.url();
  await step(page, 'Screen');
  await page.evaluate(async (address) => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('tandem-screen');
      request.onsuccess = () => resolve(request.result);
    });
    location.hash = new URL(address).hash;
    while (!document.querySelector('main.records')) await new Promise((r) => setTimeout(r));
    // Keeps the list of reviews waiting, so that the old page is still there when its timer fires.
    const store = db.transaction('projects', 'readwrite').objectStore('projects');
    const until = performance.now() + 200;
    const hold = () => {
      if (performance.now() < until) store.count().onsuccess = hold;
    };
    hold();
    location.hash = '#/';
  }, records);
  await expect(page.getByRole('heading', { name: 'Your reviews' })).toBeVisible();
  await expect(page.locator('.alert')).toHaveCount(0);
});
