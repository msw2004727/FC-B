// 運動喜好截圖台（只給本機截圖，不參與正式 build）：沿用網頁推播截圖台設定，Callable 走 mock。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.sport-fav.config.ts --port <空埠>
import { defineConfig, mergeConfig } from 'vite';
import base from './vite.webpush-w5.config';

export default mergeConfig(base, defineConfig({
  // 優化快取可指到工作樹外，不寫進共用 node_modules（捷徑）
  ...(process.env.SF_VITE_CACHE ? { cacheDir: process.env.SF_VITE_CACHE } : {}),
  define: { 'import.meta.env.VITE_CALLABLE_MODE': JSON.stringify('mock') },
}));
