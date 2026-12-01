#!/usr/bin/env node
// 抽屜賽事管理預覽截圖：360／390／1280、深淺色。非 localhost 一律攔截。檢查 console 錯誤、橫向溢出、按鈕文字被動斷行。
// 用法：node dev-harness/cp-manage-shots.mjs <輸出資料夾> <前綴 before|after> http://localhost:<埠> <screen,screen,...>
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const PREFIX = process.argv[3];
const BASE = process.argv[4];
const SCREENS = process.argv[5].split(',');
const SIZES = [[360, 780], [390, 844], [1280, 800]];
const THEMES = ['light', 'dark'];
const VIEWPORT = new Set(['drawer-admin', 'drawer-host', 'drawer-player']);

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], overflows: [], wraps: [] };
for (const name of SCREENS) {
  for (const [w, h] of SIZES) {
    for (const theme of THEMES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: theme });
      await ctx.route('**/*', (r) => {
        const url = r.request().url();
        if (url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
        const host = new URL(url).hostname;
        if (host === 'localhost' || host === '127.0.0.1') return r.continue();
        report.blocked.push(url);
        return r.abort();
      });
      const page = await ctx.newPage();
      const tag = `${PREFIX}-${name}-${w}-${theme}`;
      page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
      page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: pageerror ${e.message}`));
      await page.goto(`${BASE}/dev-harness/cp-manage.html?screen=${name}&theme=${theme}`);
      try {
        await page.waitForFunction(() => window.__CPM_READY === true || !!window.__CPM_ERROR, null, { timeout: 40000 });
      } catch { /* 下面一起報 */ }
      const err = await page.evaluate(() => window.__CPM_ERROR ?? (window.__CPM_READY ? null : '逾時'));
      if (err) {
        report.consoleErrors.push(`${tag}: 未就緒 ${err}`);
        await ctx.close();
        continue;
      }
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 0) report.overflows.push(`${tag}: 橫向溢出 ${wide}px`);
      const wraps = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('button, .tab, .banner-manage-status, .msg-manage-title, .drawer-menu-item, [data-wrapcheck]')) {
          const r = document.createRange();
          r.selectNodeContents(el);
          const tops = new Set([...r.getClientRects()].filter((q) => q.width > 0 && q.height > 0 && q.height < 40).map((q) => Math.round(q.top / 4)));
          if (tops.size > 1) out.push((el.textContent || '').trim().slice(0, 30));
        }
        return out;
      });
      for (const t of wraps) report.wraps.push(`${tag}: ${t}`);
      if (!VIEWPORT.has(name)) {
        const full = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
        if (full > h) {
          await page.setViewportSize({ width: w, height: full });
          await page.waitForTimeout(250);
        }
      }
      await page.screenshot({ path: join(OUT, `${tag}.png`), fullPage: false });
      report.shots.push(`${tag}.png`);
      await ctx.close();
    }
  }
}
await browser.close();
await writeFile(join(OUT, `report-${PREFIX}-${SCREENS[0]}.json`), JSON.stringify(report, null, 2), 'utf8');
console.log(`截圖 ${report.shots.length} 張；console 錯誤 ${report.consoleErrors.length}；攔截 ${report.blocked.length}；溢出 ${report.overflows.length}；斷行 ${report.wraps.length}`);
for (const k of ['consoleErrors', 'blocked', 'overflows', 'wraps']) for (const l of report[k]) console.log(k, l);
