// 後台兩頁拆分截圖台（只給本機，不參與正式 build）。Firebase 換成假模組：不登入、不連 Firestore。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.dash-split.config.ts --port <空埠> --strictPort
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath, URL } from 'node:url';
import { legacyCssScope } from '../scripts/legacy-css-scope.mjs';

const FAKE = fileURLToPath(new URL('../src/dev/ops-w6-firebase-fake.ts', import.meta.url));
const norm = (p: string): string => p.split(String.fromCharCode(92)).join('/');

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../.vite/dash-split', import.meta.url)),
  plugins: [
    {
      name: 'dash-split-no-firebase',
      enforce: 'pre',
      async resolveId(source, importer, options) {
        if (!importer || norm(importer).endsWith('/ops-w6-firebase-fake.ts')) return null;
        const hit = await this.resolve(source, importer, { ...options, skipSelf: true });
        return hit && norm(hit.id).split('?')[0]?.endsWith('/src/data/firebase.ts') ? FAKE : null;
      },
    },
    preact(),
  ],
  css: { postcss: { plugins: [legacyCssScope()] } },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
});
