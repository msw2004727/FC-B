// 俱樂部成員放大卡賽事數據 harness 專用 vite 設定（只給本機截圖，不參與正式 build）。
// 比 vite.harness.config.ts 多掛 legacyCssScope：舊版 CSS 照正式站限定在 .legacy-ui 內，
// 否則全域的舊版 .modal（fixed、left/right 0）會把掛在 body 的放大卡擠到右邊，跟正式站不同。
// 另把 club-comp-members 讀取換成 src/dev/fake-club-comp-members.ts（假資料，不連 Firebase）。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.club-hex.config.ts --port 5763 --strictPort --host 127.0.0.1
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath, URL } from 'node:url';
// @ts-expect-error 純 JS 建置工具，無型別宣告
import { legacyCssScope } from '../scripts/legacy-css-scope.mjs';

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [preact()],
  resolve: {
    alias: [
      // 成員賽事數據讀取換成假資料（不連 Firebase）
      { find: /^.*\/data\/club-comp-members$/, replacement: fileURLToPath(new URL('../src/dev/fake-club-comp-members.ts', import.meta.url)) },
      { find: '@', replacement: fileURLToPath(new URL('../src', import.meta.url)) },
    ],
  },
  css: { postcss: { plugins: [legacyCssScope()] } },
});
