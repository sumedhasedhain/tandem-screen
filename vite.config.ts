import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Production page policy: scripts and styles from this site only, and no connections at all.
 * It is added at build time because the development server needs a socket for reloading.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * The worker for a finished build. Its cache version covers the name and content of every file that
 * is shipped, so any change, also one to the page policy or the icon, reaches people who have an
 * older copy.
 */
export function serviceWorker(folder: string, template: string): string {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) =>
      join(f.parentPath, f.name)
        .slice(folder.length + 1)
        .replaceAll('\\', '/'),
    )
    .filter((f) => f !== 'sw.js')
    .sort();
  const hash = createHash('sha256').update(template);
  for (const f of files) {
    const content = readFileSync(join(folder, f));
    hash.update(`${f}\0${content.length}\0`).update(content);
  }
  return template
    .replace('__VERSION__', hash.digest('hex').slice(0, 12))
    .replace('__FILES__', JSON.stringify(files.map((f) => (f === 'index.html' ? './' : f))));
}

function offline(): Plugin {
  let folder = '';
  return {
    name: 'offline',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
        injectTo: 'head-prepend',
      },
    ],
    configResolved(config) {
      folder = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const template = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8');
      writeFileSync(join(folder, 'sw.js'), serviceWorker(folder, template));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [offline()],
  build: { target: 'es2023', modulePreload: false },
  server: { port: 4111, strictPort: true },
  preview: { port: 4111, strictPort: true },
});
