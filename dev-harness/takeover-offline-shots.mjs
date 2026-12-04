#!/usr/bin/env node
// 記分接手離線截圖（TAKEOVER-OFFLINE）：入口鈕正常、離線等待連線、已換手後被搶走三種狀態，390 淺色＋1280 深色；非 localhost 請求一律攔截。
// 用法：先 node node_modules/vite/bin/vite.js --config dev-harness/vite.harness.config.ts --port <空埠> --strictPort
//       再 node dev-harness/takeover-offline-shots.mjs <輸出資料夾> http://localhost:<埠>
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'takeover-offline-shots');
const BASE = process.argv[3] || 'http://localhost:5299';
const COMBOS = [[390, 844, 'light'], [1280, 800, 'dark']];
const SCREENS = ['normal', 'waiting', 'grabbed'];

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], failures: [] };
for (const name of SCREENS) {
  for (const [w, h, theme] of COMBOS) {
    const tag = `${name}-${w}-${theme}`;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme });
    const page = await ctx.newPage();
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('data:')) return route.continue();
      const u = new URL(url);
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return route.continue();
      report.blocked.push(`${tag}: ${u.origin}`);
      return route.abort();
    });
    page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
    page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: ${e.message}`));
    try {
      await page.goto(`${BASE}/dev-harness/takeover-offline.html?screen=${name}&theme=${theme}`);
      await page.waitForFunction(() => window.__TKO_READY === true || typeof window.__TKO_ERROR === 'string', null, { timeout: 30000 });
      const err = await page.evaluate(() => window.__TKO_ERROR ?? null);
      if (err) throw new Error(err);
      await page.evaluate(() => document.fonts.ready);
      if (name !== 'normal') {
        await page.locator('.s4-block .ui-button').click();
        await page.waitForTimeout(700);
        await page.getByRole('button', { name: '接手記分', exact: true }).click();
        await page.waitForTimeout(400);
      }
      const btn = page.locator('.s4-block .ui-button').first();
      await btn.waitFor({ state: 'visible', timeout: 8000 });
      const state = await btn.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const label = el.querySelector('.ui-button__label, span') ?? el;
        const lh = parseFloat(getComputedStyle(label).lineHeight) || 20;
        return {
          text: (el.textContent ?? '').trim(),
          ariaDisabled: el.getAttribute('aria-disabled'),
          ariaBusy: el.getAttribute('aria-busy'),
          spinner: !!el.querySelector('.ui-button__spinner'),
          w: Math.round(r.width),
          h: Math.round(r.height),
          labelLines: Math.round(label.getBoundingClientRect().height / lh),
          overflow: el.scrollWidth > el.clientWidth,
        };
      });
      const file = join(OUT, `${tag}.png`);
      const box = await page.locator('.s4-block').first().boundingBox();
      const pad = 24;
      await page.screenshot({
        path: file,
        clip: { x: 0, y: Math.max(0, box.y - pad), width: w, height: box.height + pad * 2 },
      });
      await page.screenshot({ path: join(OUT, `${tag}-full.png`) });
      report.shots.push({ tag, file, state });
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
