#!/usr/bin/env node
// 成員晉升／降級確認框截圖：送出前／處理中 × 晉升／降級 × 390、1280 × 淺深色；非 localhost 請求一律攔截。
// 轉圈動畫不關（拍到轉動中的一格），只關過場。
// 用法：先 node node_modules/vite/bin/vite.js --config dev-harness/vite.harness.config.ts --port <空埠>
//       再 node dev-harness/role-confirm-shots.mjs <輸出資料夾> http://localhost:<埠>
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'role-confirm-shots');
const BASE = process.argv[3] || 'http://localhost:5299';
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [] };
for (const dir of ['promote', 'demote']) {
  for (const busy of ['0', '1']) {
    for (const [w, h] of [[390, 760], [1280, 800]]) {
      for (const theme of ['light', 'dark']) {
        const tag = `${dir}-${busy === '1' ? 'busy' : 'idle'}-${w}-${theme}`;
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme });
        const page = await ctx.newPage();
        await page.route('**/*', (route) => {
          const u = new URL(route.request().url());
          if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return route.continue();
          report.blocked.push(`${tag}: ${u.origin}`);
          return route.abort();
        });
        page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
        page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: ${e.message}`));
        await page.goto(`${BASE}/dev-harness/role-confirm.html?dir=${dir}&busy=${busy}&theme=${theme}`);
        await page.waitForFunction(() => window.__RC_READY === true, null, { timeout: 30000 });
        await page.waitForSelector('.td-role-confirm-box');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(500);
        const ok = page.locator('.app-confirm-ok');
        const info = await ok.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const sp = el.querySelector('.td-role-confirm-spinner');
          return {
            text: el.textContent, disabled: el.disabled, ariaBusy: el.getAttribute('aria-busy'),
            h: Math.round(r.height), w: Math.round(r.width),
            spinnerAnim: sp ? getComputedStyle(sp).animationName : null,
          };
        });
        const file = join(OUT, `${tag}.png`);
        await page.locator('.td-role-confirm-box').screenshot({ path: file });
        report.shots.push({ tag, ...info });
        await ctx.close();
      }
    }
  }
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ shots: report.shots.length, consoleErrors: report.consoleErrors.length, blocked: report.blocked.length }));
