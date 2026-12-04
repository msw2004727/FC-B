// 站長賽事回饋第 1、4、6、9 項：截圖 harness 打包（不含主站 index.html 外掛，不連 Firebase）。
// 用法：node node_modules/vite/bin/vite.js build --config dev-harness/vite.cp-nine.build.config.ts --outDir <打包資料夾>
import { defineConfig, mergeConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';
import base from './vite.harness.config';
import { legacyCssScope } from '../scripts/legacy-css-scope.mjs';

export default mergeConfig(base, defineConfig({
  base: './',
  css: { postcss: { plugins: [legacyCssScope()] } },
  build: {
    emptyOutDir: true,
    rollupOptions: { input: {
      main: fileURLToPath(new URL('./cp-nine.html', import.meta.url)),
    } },
  },
}));
