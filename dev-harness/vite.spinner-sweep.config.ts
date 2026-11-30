// 送出中轉圈截圖台（只給本機截圖，不參與正式 build）：只有 preact 與 @ 別名，另把成員管理動作換成假模組（剔除永遠不結束）。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.spinner-sweep.config.ts --port <空埠> --strictPort
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath, URL } from 'node:url';

const FAKE = fileURLToPath(new URL('../src/dev/spinner-sweep-actions-fake.ts', import.meta.url));
const norm = (p: string): string => p.split(String.fromCharCode(92)).join('/');

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [
    {
      name: 'spinner-sweep-fakes',
      enforce: 'pre',
      async resolveId(source, importer, options) {
        // 假模組自己 import 原模組時不換（否則循環）
        if (!importer || norm(importer).endsWith('/src/dev/spinner-sweep-actions-fake.ts')) return null;
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (!resolved) return null;
        const id = norm(resolved.id).split('?')[0] ?? '';
        if (id.endsWith('/src/features/clubs/components/legacy/member-management-actions.ts')) return FAKE;
        return null;
      },
    },
    preact(),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
});
