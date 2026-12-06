#!/usr/bin/env node
// 退回籌備預覽截圖：node dev-harness/cp-unpublish-shots.mjs <輸出資料夾> <http://localhost:5747> [screen,screen]
// 無頭 chromium（--noerrdialogs），擋掉所有非 localhost／127.0.0.1 的請求；PNG＋JPEG q70；量橫向溢出、介面文字斷行、console error。
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'cp-unpublish-shots');
const BASE = process.argv[3] || 'http://localhost:5747';
const ONLY = process.argv[4] ? process.argv[4].split(',') : null;
const ALL = ['entry-a', 'entry-b', 'sheet-unchecked', 'sheet-checked', 'sheet-locked', 'sheet-error', 'progress-auto', 'progress-continue', 'done', 'list', 'scorer-gate'];
const SCREENS = ONLY ?? ALL;
const SIZES = [[360, 780], [1280, 800]];
const THEMES = ['light', 'dark'];
// 介面文字（R-UI-027）：按鈕、選單項、勾選、確認框標題與條列、提示列、卡片遮罩、處理中卡
const SELECTORS = '.ui-button__label, [role="menuitem"], .ui-checkbox label, .ui-radio__text, dialog h2, .cps-ack-list li, dialog .cps-note, .cpm-ended, .cpm-reason, .cpl-draft-veil, .ui-toast, .d2-sb__st';

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], overflows: [], wraps: [] };
for (const name of SCREENS) {
  for (const [w, h] of SIZES) {
    for (const theme of THEMES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: w < 500 ? 2 : 1, colorScheme: theme });
      await ctx.route('**/*', (r) => {
        const url = r.request().url();
        if (url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
        const host = new URL(url).hostname;
        if (host === 'localhost' || host === '127.0.0.1') return r.continue();
        report.blocked.push(url);
        return r.abort();
      });
      const page = await ctx.newPage();
      const tag = `unp-${name}-${w}-${theme}`;
      page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
      page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: pageerror ${e.message}`));
      await page.goto(`${BASE}/dev-harness/cp-unpublish.html?screen=${name}&theme=${theme}`);
      try {
        await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 30000 });
      } catch {
        const st = await page.evaluate(() => ({ err: window.__CPS_ERROR ?? null, txt: document.body.innerText.slice(0, 120) })).catch(() => null);
        report.consoleErrors.push(`${tag}: 未就緒 ${JSON.stringify(st)}`);
        await ctx.close();
        continue;
      }
      await page.evaluate(() => document.fonts.ready);
      // 開彈窗時的程式聚焦外框不入鏡（正式行為不變）
      await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body && !document.querySelector('[role="menu"]')) document.activeElement.blur(); });
      await page.waitForTimeout(500);
      const wide = await page.evaluate(() => Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, document.body.scrollWidth - document.body.clientWidth));
      if (wide > 0) report.overflows.push(`${tag}: 橫向溢出 ${wide}px`);
      const wraps = await page.evaluate((sel) => {
        const out = [];
        for (const el of document.querySelectorAll(sel)) {
          if (el.getClientRects().length === 0) continue;
          const r = document.createRange();
          r.selectNodeContents(el);
          const tops = new Set([...r.getClientRects()].filter((q) => q.width > 0 && q.height > 0 && q.height < 40).map((q) => Math.round(q.top / 4)));
          const clipped = el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible';
          if (tops.size > 1 || clipped) out.push(`${tops.size > 1 ? '斷行' : '截斷'}：${(el.textContent || '').trim().slice(0, 40)}`);
        }
        return out;
      }, SELECTORS);
      for (const t of wraps) report.wraps.push(`${tag}: ${t}`);
      const png = join(OUT, `${tag}.png`);
      const jpg = join(OUT, `${tag}.jpg`);
      await page.screenshot({ path: png, type: 'png' });
      await page.screenshot({ path: jpg, type: 'jpeg', quality: 70 });
      report.shots.push(`${tag}.png`, `${tag}.jpg`);
      await ctx.close();
    }
  }
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(`截圖 ${report.shots.length} 張；console 錯誤 ${report.consoleErrors.length}；攔截 ${report.blocked.length}；溢出 ${report.overflows.length}；斷行／截斷 ${report.wraps.length}`);
for (const k of ['consoleErrors', 'blocked', 'overflows', 'wraps']) for (const l of report[k]) console.log(k, l);
