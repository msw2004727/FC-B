#!/usr/bin/env node
// 線上支付預留畫面截圖（站長 12-02 預覽）：390 寬、深淺色；非 localhost 請求一律攔截。
// 檢查 console 錯誤、橫向溢出、按鈕／標籤文字被動斷行。輸出 JPEG q70。
// 用法：node dev-harness/online-pay-shots.mjs <輸出資料夾> http://localhost:<埠>
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'opay-shots');
const BASE = process.argv[3] || 'http://localhost:5197';
// [檔名, query, 截圖範圍]（施工版：全部走正式元件與 getOnlinePaySummary）
const SHOTS = [
  ['detail', 'screen=detail', 'zone'],
  ['detail-wait', 'screen=detail-wait', 'zone'],
  ['detail-free', 'screen=detail-free', 'zone'],
  ['form', 'screen=form', 'teaser'],
  ['modal-2', 'screen=modal&comp=2', 'modal'],
  ['modal-0', 'screen=modal&comp=0', 'modal'],
];
const THEMES = ['light', 'dark'];

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], overflows: [], wraps: [] };
for (const [name, q, area] of SHOTS) {
  for (const theme of THEMES) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, colorScheme: theme, locale: 'zh-TW' });
    await ctx.route('**/*', (r) => {
      const url = r.request().url();
      if (url.startsWith('data:')) return r.continue();
      const host = new URL(url).hostname;
      if (host === 'localhost' || host === '127.0.0.1') return r.continue();
      report.blocked.push(url);
      return r.abort();
    });
    const page = await ctx.newPage();
    const tag = `${name}-${theme}`;
    page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
    page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: pageerror ${e.message}`));
    await page.goto(`${BASE}/dev-harness/online-pay.html?${q}&theme=${theme}`);
    try {
      await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 25000 });
    } catch {
      report.consoleErrors.push(`${tag}: 未就緒`);
      await ctx.close();
      continue;
    }
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 0) report.overflows.push(`${tag}: 橫向溢出 ${wide}px`);
    const wraps = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('button, .opay-item-name, .opay-sum, .opay-note, .opay-pill, .ce-pay-item-label, .ce-pay-soon, .detail-late-cancel-hint')) {
        const r = document.createRange();
        r.selectNodeContents(el);
        const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0 && x.height > 0 && x.height < 40).map((x) => Math.round(x.top / 4)));
        if (tops.size > 1) out.push((el.textContent || '').trim().slice(0, 40));
      }
      return out;
    });
    for (const t of wraps) report.wraps.push(`${tag}: ${t}`);
    let clip;
    if (area === 'zone') {
      const b = await page.evaluate(() => {
        const a = document.querySelector('.evd-ticket').getBoundingClientRect();
        const z = document.querySelector('.detail-action-zone').getBoundingClientRect();
        return { top: a.top, bottom: z.bottom };
      });
      clip = { x: 0, y: Math.max(0, b.top - 8), width: 390, height: Math.min(844, b.bottom - b.top + 24) };
    } else if (area === 'teaser') {
      const b = await page.evaluate(() => document.getElementById('ce-pay-teaser').getBoundingClientRect().toJSON());
      clip = { x: 0, y: Math.max(0, b.top - 90), width: 390, height: b.height + 180 };
    } else {
      const b = await page.evaluate(() => document.querySelector('.opay-modal').getBoundingClientRect().toJSON());
      clip = { x: 0, y: Math.max(0, b.top - 30), width: 390, height: b.height + 60 };
    }
    const file = join(OUT, `${tag}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: 70, clip });
    report.shots.push(file);
    await ctx.close();
  }
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ shots: report.shots.length, consoleErrors: report.consoleErrors, blocked: report.blocked.length, overflows: report.overflows, wraps: report.wraps }, null, 2));
