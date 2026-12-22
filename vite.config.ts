import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

function offline(): Plugin {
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
    generateBundle(_, bundle) {
      const files = ['./', 'icon.svg', 'manifest.webmanifest', ...Object.keys(bundle)].filter(
        (f) => f !== 'index.html',
      );
      const hash = createHash('sha256');
      for (const file of Object.values(bundle))
        hash.update(file.type === 'chunk' ? file.code : file.source);
      const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__FILES__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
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
