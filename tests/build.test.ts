import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { build } from 'vite';
import config, { serviceWorker } from '../vite.config.ts';

const root = resolve(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'tandem-build-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const PARTS = ['index.html', 'src', 'public', 'samples'];
async function worker(change?: (folder: string) => void) {
  for (const part of PARTS) cpSync(join(root, part), join(work, part), { recursive: true });
  change?.(work);
  await build({ ...config, configFile: false, root: work, logLevel: 'silent' });
  const text = readFileSync(join(work, 'dist', 'sw.js'), 'utf8');
  return { version: /tandem-screen-([\da-f]{12})/.exec(text)![1]!, text };
}
const append = (file: string, text: string) => (folder: string) =>
  writeFileSync(join(folder, file), readFileSync(join(folder, file), 'utf8') + text);

it('gives a new offline version for a change in any shipped file', async () => {
  const { version, text } = await worker();
  for (const file of ['./', 'icon.svg', 'manifest.webmanifest', '.js', '.css'])
    expect(text).toContain(`${file}"`);
  expect((await worker()).version).toBe(version);
  const changed = [
    append('index.html', '<!-- x -->'),
    append('public/icon.svg', ' '),
    append('public/manifest.webmanifest', ' '),
    // The same length, so that only the content differs.
    (folder: string) => {
      const file = join(folder, 'public/icon.svg');
      writeFileSync(file, readFileSync(file, 'utf8').replace('<svg', '<SVG'));
    },
    append('src/style.css', '.x{color:red}'),
    append('src/main.ts', "\nconsole.log('x');"),
    // The page policy ends up in index.html, like this:
    (folder: string) => {
      const file = join(folder, 'index.html');
      writeFileSync(file, readFileSync(file, 'utf8').replace('<title>', '<title>New '));
    },
  ];
  for (const change of changed) expect((await worker(change)).version).not.toBe(version);
  const folder = join(work, 'dist');
  const [a, b] = ['', '//'].map((x) => serviceWorker(folder, `__VERSION__${x}`).slice(0, 12));
  expect(a).not.toBe(b);
}, 120_000);
