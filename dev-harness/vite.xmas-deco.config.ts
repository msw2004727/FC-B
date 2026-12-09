// 聖誕上下邊條＋系統公告管理頁截圖台（只給本機截圖，不參與正式 build）。
// 連線入口、Firestore SDK、目前檢視者換成 src/dev/xmas-stubs 的假資料，不連 Firestore；截圖腳本另擋所有非本機請求。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.xmas-deco.config.ts --port <空埠>
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath, URL } from 'node:url';
import { legacyCssScope } from '../scripts/legacy-css-scope.mjs';

const src = (p: string): string => fileURLToPath(new URL(`../src/${p}`, import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../.vite-harness-cache', import.meta.url)),
  plugins: [preact()],
  css: { postcss: { plugins: [legacyCssScope()] } },
  resolve: {
    alias: [
      { find: /^@\/data\/firebase$/, replacement: src('dev/xmas-stubs/firebase.ts') },
      { find: /^@\/data\/firestore-sdk$/, replacement: src('dev/xmas-stubs/firestore-sdk.ts') },
      { find: /^@\/features\/profile\/data\/viewer$/, replacement: src('dev/xmas-stubs/viewer.ts') },
      { find: /^@\/features\/admin-users\/data\/viewer-ready$/, replacement: src('dev/xmas-stubs/viewer-ready.ts') },
      { find: '@', replacement: fileURLToPath(new URL('../src', import.meta.url)) },
    ],
  },
});
