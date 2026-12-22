import { readFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Download, type Page } from '@playwright/test';

export const ris = (n: number, from = 1) =>
  Array.from(
    { length: n },
    (_, i) =>
      `TY  - JOUR\r\nTI  - ${WORDS[(from + i) % WORDS.length]} study number ${from + i} about topic ${(from + i) * 7919}\r\nPY  - 2020\r\nAB  - Abstract of record ${from + i}.\r\nER  - \r\n`,
  ).join('');
const WORDS = ['Balance', 'Walking', 'Swimming', 'Reading', 'Cycling', 'Dancing', 'Rowing'];

export async function startReview(page: Page, records: number, name = 'Ana') {
  await page.goto('/');
  await page.getByLabel('Title of the review').fill('Balance review');
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start review' }).click();
  await importFile(page, 'search.ris', ris(records), records);
}

export async function importFile(page: Page, name: string, text: string | Buffer, records: number) {
  await page.locator('#import-file').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(text),
  });
  await page
    .getByRole('button', {
      name: `Add ${records.toLocaleString('en')} record${records === 1 ? '' : 's'}`,
    })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

export async function step(page: Page, name: string) {
  const link = page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name });
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page');
}

export const title = (page: Page) => page.locator('#record-title');

/** Presses a key and waits until the page shows another record. */
export async function press(page: Page, key: string) {
  const before = await page.locator('.position').textContent();
  await page.keyboard.press(key);
  await expect(page.locator('.position')).not.toHaveText(before!);
}

export async function saved(page: Page, button: string) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button }).click(),
  ]);
  return read(download);
}

export async function read(download: Download) {
  const text = readFileSync(await download.path(), 'utf8');
  return {
    text,
    name: download.suggestedFilename(),
    file: {
      name: download.suggestedFilename(),
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    },
  };
}

export async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  expect(
    result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`),
  ).toEqual([]);
}

/** Makes every write of one kind fail, the way a full disk does. */
export const breakStorage = (page: Page) =>
  page.evaluate(() => {
    const proto = IDBObjectStore.prototype as unknown as { put: unknown; realPut?: unknown };
    proto.realPut = proto.put;
    proto.put = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
export const repairStorage = (page: Page) =>
  page.evaluate(() => {
    const proto = IDBObjectStore.prototype as unknown as { put: unknown; realPut?: unknown };
    proto.put = proto.realPut;
  });
