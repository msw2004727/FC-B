// 賽事首頁「主辦方／協辦方／指導單位／贊助商」預覽專用（站長 12-08）：dev 模式，掛 legacyCssScope 同正式。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.cp-orgs.config.ts --port 5311
import { defineConfig, mergeConfig } from 'vite';
import base from './vite.harness.config';
import { legacyCssScope } from '../scripts/legacy-css-scope.mjs';

export default mergeConfig(base, defineConfig({ css: { postcss: { plugins: [legacyCssScope()] } } }));
