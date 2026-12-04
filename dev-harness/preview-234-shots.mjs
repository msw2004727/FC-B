#!/usr/bin/env node
// 站長 11-30 第 2、3、4 項預覽截圖（只給站長看預覽，不進正式 build）：寬度 × 深淺色；非 localhost 一律攔截。
// 用法：node dev-harness/preview-234-shots.mjs <輸出資料夾> http://localhost:<埠> '<JSON：[{name, path, action?, full?, crop?}]>' [寬度,寬度…]
// path 例：/dev-harness/cp-nine.html?screen=host-live　/dev-harness/event-form-ui.html?mode=create
// crop：CSS 選擇器，只拍該元素（上下各留 12px）。
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3];
const SCREENS = JSON.parse(process.argv[4]);
const WIDTHS = (process.argv[5] || '360,390,1280').split(',').map(Number);
const HEIGHT = { 360: 780, 390: 844, 1280: 800 };
const THEMES = ['light', 'dark'];

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], overflows: [], wraps: [] };

async function act(page, action) {
  if (!action) return;
  for (const step of action.split(',')) {
    if (step === 'openAddon') await page.evaluate(() => { const d = document.getElementById('ce-value-section'); if (d) d.open = true; });
    if (step === 'scrollAddon') await page.evaluate(() => document.getElementById('ce-value-section')?.scrollIntoView({ block: 'center' }));
    if (step === 'scrollType') await page.evaluate(() => document.getElementById('ce-type-row')?.scrollIntoView({ block: 'center' }));
    if (step.startsWith('pickType:')) await page.click(`#ce-type-row [data-type="${step.slice(9)}"]`);
    await page.waitForTimeout(200);
  }
}

for (const { name, path, action, full = false, crop } of SCREENS) {
  for (const w of WIDTHS) {
    for (const theme of THEMES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: HEIGHT[w] ?? 800 }, deviceScaleFactor: 1.5, colorScheme: theme, locale: 'zh-TW' });
      await ctx.route('**/*', (r) => {
        const url = r.request().url();
        if (url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
        const host = new URL(url).hostname;
        if (host === 'localhost' || host === '127.0.0.1') return r.continue();
        report.blocked.push(url);
        return r.abort();
      });
      const page = await ctx.newPage();
      const tag = `${name}-${w}-${theme}`;
      page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
      page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: pageerror ${e.message}`));
      await page.goto(`${BASE}${path}${path.includes('?') ? '&' : '?'}theme=${theme}`);
      try {
        await page.waitForFunction(() => window.__CPS_READY === true || !!window.__CPS_ERROR, null, { timeout: 30000 });
      } catch { /* 下面報 */ }
      const err = await page.evaluate(() => window.__CPS_ERROR ?? (window.__CPS_READY ? null : '逾時'));
      if (err) { report.consoleErrors.push(`${tag}: 未就緒 ${err}`); await ctx.close(); continue; }
      await page.evaluate(() => document.fonts.ready);
      await act(page, action);
      await page.waitForTimeout(350);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 0) report.overflows.push(`${tag}: 橫向溢出 ${wide}px`);
      const wraps = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('button, summary, label, [role="radio"], h2, h3, em, .cps-card a')) {
          if (el.closest('[hidden]') || el.getClientRects().length === 0) continue;
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (!(n.textContent || '').trim()) continue;
            const r = document.createRange();
            r.selectNodeContents(n);
            const tops = new Set([...r.getClientRects()].filter((q) => q.width > 0 && q.height > 0).map((q) => Math.round(q.top / 4)));
            if (tops.size > 1) out.push((n.textContent || '').trim().slice(0, 30));
          }
        }
        return out;
      });
      for (const t of wraps) report.wraps.push(`${tag}: ${t}`);
      const file = join(OUT, `${tag}.png`);
      if (full) {
        const isForm = await page.evaluate(() => !!document.getElementById('create-event-modal'));
        if (isForm) {
          const totalH = await page.evaluate(() => {
            const modal = document.getElementById('create-event-modal');
            const body = modal.querySelector('.modal-body');
            return Math.ceil(body.scrollHeight + modal.querySelector('.modal-header').offsetHeight + modal.querySelector('.modal-actions').offsetHeight + 40);
          });
          await page.setViewportSize({ width: w, height: Math.min(totalH, 7000) });
          await page.addStyleTag({ content: '.legacy-ui #create-event-modal.ce-v2-enabled{top:0!important;bottom:auto!important;height:auto!important;max-height:none!important;overflow:visible!important}.legacy-ui #create-event-modal.ce-v2-enabled>.modal-body{overflow:visible!important;max-height:none!important;flex:none!important}' });
        } else {
          const fullH = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
          if (fullH > (HEIGHT[w] ?? 800)) await page.setViewportSize({ width: w, height: fullH });
        }
        await page.waitForTimeout(250);
      }
      if (crop) {
        const box = await page.evaluate((sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          el.scrollIntoView({ block: 'center' });
          const r = el.getBoundingClientRect();
          return { x: 0, y: Math.max(0, r.top - 12), width: document.documentElement.clientWidth, height: r.height + 24 };
        }, crop);
        if (box) await page.screenshot({ path: file, clip: box });
        else { report.consoleErrors.push(`${tag}: 找不到 ${crop}`); await page.screenshot({ path: file }); }
      } else {
        await page.screenshot({ path: file });
      }
      report.shots.push(`${tag}.png`);
      await ctx.close();
    }
  }
}
await browser.close();
await writeFile(join(OUT, `report-${SCREENS[0].name}.json`), JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({ shots: report.shots.length, consoleErrors: report.consoleErrors, blocked: report.blocked.length, overflows: report.overflows, wraps: report.wraps }, null, 2));
