// 站內搜尋預覽截圖台（只給本機截圖，不參與正式 build）。A 樣式照正式打包限定到 .legacy-ui。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.home-search.config.ts --port <空埠>
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath, URL } from 'node:url';
import { legacyCssScope } from '../scripts/legacy-css-scope.mjs';

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  // 優化快取放工作樹自己的資料夾，不寫進共用 node_modules（junction）。
  cacheDir: fileURLToPath(new URL('../.vite-harness-cache', import.meta.url)),
  plugins: [preact()],
  css: { postcss: { plugins: [legacyCssScope()] } },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
});
