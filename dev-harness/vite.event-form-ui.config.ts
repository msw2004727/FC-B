// 建立活動表單 harness 專用 vite 設定（只給本機截圖，不參與正式 build）。
// 同 vite.harness.config.ts，另掛正式站的 legacy-css-scope，讓 /legacy/ 底下的 CSS 跟正式打包一樣限定在 .legacy-ui 內
// （表單重排的覆寫規則要以正式選擇器權重驗證）。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.event-form-ui.config.ts --port <空埠>
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath, URL } from 'node:url';
import { legacyCssScope } from '../scripts/legacy-css-scope.mjs';

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [preact()],
  css: { postcss: { plugins: [legacyCssScope()] } },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
});
