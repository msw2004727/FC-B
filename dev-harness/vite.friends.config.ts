// 好友／關注截圖台（只給本機截圖，不參與正式 build）：firebase、firestore、callFn、登入、viewer、收件匣資料流、活動清單換成假模組，
// 不登入、不連 Firestore、不呼叫 Functions。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.friends.config.ts --port <空埠>
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath, URL } from 'node:url';
import { legacyCssScope } from '../scripts/legacy-css-scope.mjs';

const dev = (file: string): string => fileURLToPath(new URL(`../src/dev/friends-harness/${file}`, import.meta.url));
const norm = (p: string): string => p.split(String.fromCharCode(92)).join('/');
const SWAPS: readonly [RegExp, string][] = [
  [/\/src\/data\/firebase\.ts$/, dev('firebase-fake.ts')],
  [/\/src\/data\/auth\.ts$/, dev('auth-fake.ts')],
  [/\/src\/data\/callables\.ts$/, dev('callables-fake.ts')],
  [/\/src\/features\/profile\/data\/viewer\.ts$/, dev('viewer-fake.ts')],
  [/\/src\/features\/inbox\/data\/inbox-store\.ts$/, dev('inbox-store-fake.ts')],
  [/\/src\/features\/events\/data\/events-repo\.ts$/, dev('events-repo-fake.ts')],
];
const FIRESTORE_FAKE = dev('firestore-fake.ts');

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [
    {
      name: 'friends-fakes',
      enforce: 'pre',
      async resolveId(source, importer, options) {
        if (!importer) return null;
        const from = norm(importer);
        // 假模組自己 import 原模組／原套件時不換（否則循環）。
        if (/\/src\/dev\/friends-harness\/[a-z-]+-fake\.ts$/.test(from)) return null;
        if (source === 'firebase/firestore') return FIRESTORE_FAKE;
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (!resolved) return null;
        const id = norm(resolved.id).split('?')[0] ?? '';
        for (const [re, target] of SWAPS) if (re.test(id)) return target;
        return null;
      },
    },
    preact(),
  ],
  css: { postcss: { plugins: [legacyCssScope()] } },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  optimizeDeps: { exclude: ['firebase'] },
});
