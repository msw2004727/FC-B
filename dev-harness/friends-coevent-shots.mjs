#!/usr/bin/env node
// 好友列表「一起」欄預覽截圖（站長 12-09 做法 C＋定義甲）：同一支程式內起 vite（截完就關）＋無頭 Chromium。
// 360／1280 × 淺深色：全部／依「一起」排序／橫向捲動；記 console 錯誤、橫向溢出。非 localhost 請求一律攔截。
// 用法：node dev-harness/friends-coevent-shots.mjs <輸出資料夾>
import { createServer } from 'vite';
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(process.argv[2] || 'friends-coevent-shots');
const server = await createServer({
  configFile: fileURLToPath(new URL('./vite.friends.config.ts', import.meta.url)),
  server: { port: 0, strictPort: false, host: '127.0.0.1' },
  logLevel: 'error',
});
await server.listen();
const addr = server.httpServer.address();
const BASE = `http://127.0.0.1:${addr.port}`;
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], overflows: [], cells: {} };

try {
  for (const w of [360, 1280]) {
    for (const theme of ['light', 'dark']) {
      const sfx = `-${w}-${theme}`;
      const ctx = await browser.newContext({ viewport: { width: w, height: w > 800 ? 900 : 780 }, deviceScaleFactor: w > 800 ? 1 : 2, colorScheme: theme });
      await ctx.route('**/*', (r) => {
        const url = r.request().url();
        if (url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
        const host = new URL(url).hostname;
        if (host === 'localhost' || host === '127.0.0.1') return r.continue();
        report.blocked.push(url);
        return r.abort();
      });
      const page = await ctx.newPage();
      page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${sfx}: ${m.text().slice(0, 300)}`); });
      page.on('pageerror', (e) => report.consoleErrors.push(`${sfx}: pageerror ${e.message}`));
      await page.goto(`${BASE}/dev-harness/friends.html?scene=profile&theme=${theme}&lang=zh-TW`);
      await page.waitForFunction(() => window.__CPS_READY === true || window.__CPS_ERROR, null, { timeout: 90000 });
      await page.waitForSelector('#profile-quick-btn-friends', { timeout: 30000 });
      await page.click('#profile-quick-btn-friends');
      await page.waitForSelector('.ff-table tbody .ff-row', { timeout: 30000 });
      await page.waitForTimeout(900);
      const shot = async (tag) => {
        const r = await page.evaluate(() => {
          const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
          const els = ['#profile-quick-btn-friends', '#profile-quick-panel'].map((s) => document.querySelector(s)).filter(Boolean);
          const rs = els.map((e) => e.getBoundingClientRect());
          const top = Math.max(0, Math.min(...rs.map((x) => x.top)) - 8 + scrollY);
          const bottom = Math.max(...rs.map((x) => x.bottom)) + 8 + scrollY;
          const cells = [...document.querySelectorAll('.ff-table tbody .ff-row')].map((tr) => {
            const name = tr.querySelector('.ff-tag')?.textContent?.trim() ?? '';
            const co = tr.querySelector('.ff-col-co')?.textContent?.trim() ?? '';
            return `${name}=${co}`;
          });
          return { wide, clip: { x: 0, y: top, width: document.documentElement.clientWidth, height: Math.min(bottom - top, 2400) }, cells };
        });
        if (r.wide > 0) report.overflows.push(`${tag}: 橫向溢出 ${r.wide}px`);
        report.cells[tag] = r.cells;
        await page.screenshot({ path: join(OUT, `${tag}.jpg`), type: 'jpeg', quality: 72, clip: r.clip, fullPage: true });
        report.shots.push(tag);
      };
      await shot(`01-all${sfx}`);
      // 依「一起」排序（第一次點：多到少）
      await page.locator('.ff-sort').nth(1).click();
      await page.waitForTimeout(600);
      await shot(`02-sort-co${sfx}`);
      if (w === 360) {
        await page.evaluate(() => { const s = document.querySelector('.ff-scroll'); if (s) { s.scrollLeft = 400; s.dispatchEvent(new Event('scroll')); } });
        await page.waitForTimeout(400);
        await shot(`03-scrolled${sfx}`);
      }
      await ctx.close();
    }
  }
} finally {
  await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
  await server.close();
}
console.log(JSON.stringify({ shots: report.shots.length, consoleErrors: report.consoleErrors, overflows: report.overflows, blocked: report.blocked.length }));
