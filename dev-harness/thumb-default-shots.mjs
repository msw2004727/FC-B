#!/usr/bin/env node
// 列表預設封面縮圖前後截圖（列表縮圖 A 案）：列表 390 淺色／深色、詳情與首頁下一場大圖 390 淺色，各拍 before／after；DPR 3；非 localhost 請求一律攔截。
// 用法：git show "HEAD~1:public/LOGO/Nocoverimage set.png" > dev-harness/.orig-nocover.png（改版前原檔，拍完刪除）
//       node node_modules/vite/bin/vite.js --config dev-harness/vite.harness.config.ts --port <空埠> --strictPort
//       node dev-harness/thumb-default-shots.mjs <輸出資料夾> http://localhost:<埠>
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'thumb-default-shots');
const BASE = process.argv[3] || 'http://localhost:5299';
const CASES = [['list', 'light'], ['list', 'dark'], ['big', 'light']];

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], failures: [] };
for (const [view, theme] of CASES) {
  for (const src of ['before', 'after']) {
    const tag = `${view}-390-${theme}-${src}`;
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: theme });
    const page = await ctx.newPage();
    const imgs = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('data:')) return route.continue();
      const u = new URL(url);
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') {
        if (route.request().resourceType() === 'image') imgs.push(u.pathname);
        return route.continue();
      }
      report.blocked.push(`${tag}: ${u.origin}`);
      return route.abort();
    });
    page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
    page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: ${e.message}`));
    try {
      await page.goto(`${BASE}/dev-harness/thumb-default.html?view=${view}&src=${src}&theme=${theme}`);
      await page.waitForFunction(() => window.__TD_READY === true || typeof window.__TD_ERROR === 'string', null, { timeout: 30000 });
      const err = await page.evaluate(() => window.__TD_ERROR ?? null);
      if (err) throw new Error(err);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(600); // img-loaded 淡入 .3s
      if (view === 'list') {
        const thumb = page.locator('.tl-event-thumb').first();
        await thumb.screenshot({ path: join(OUT, `${tag}-thumb48.png`) });
        const box = await page.locator('.tl-event-row').last().boundingBox();
        await page.screenshot({ path: join(OUT, `${tag}.png`), clip: { x: 0, y: 0, width: 390, height: box.y + box.height + 12 } });
        const thumbSrc = await page.locator('.tl-event-thumb img').first().getAttribute('src');
        report.shots.push({ tag, thumbSrc, imgs: [...new Set(imgs)] });
      } else {
        await page.locator('[data-shot="detail"]').screenshot({ path: join(OUT, `detail-390-${theme}-${src}.png`) });
        await page.locator('[data-shot="home"] .home-next-cover').screenshot({ path: join(OUT, `home-next-390-${theme}-${src}.png`) });
        report.shots.push({ tag, imgs: [...new Set(imgs)] });
      }
    } catch (error) {
      report.failures.push(`${tag}: ${error instanceof Error ? error.message : String(error)}`);
      try { await page.screenshot({ path: join(OUT, `${tag}-FAIL.png`) }); } catch { /* 拍不到就算了 */ }
    }
    await ctx.close();
  }
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ shots: report.shots.length, failures: report.failures.length, consoleErrors: report.consoleErrors.length, blocked: report.blocked.length }));
