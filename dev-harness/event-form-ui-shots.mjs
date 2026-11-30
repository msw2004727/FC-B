#!/usr/bin/env node
// 建立活動表單重排（站長 11-30 定案案 B）截圖：寬度 × 深淺色；非 localhost 一律攔截。
// 每張：首屏（使用者看到的畫面）＋可選全長（把捲動層攤開，只為一眼看順序）；並檢查橫向溢出、介面文字被動斷行、
// 送出失敗後的焦點與進階卡展開狀態。
// 用法：node dev-harness/event-form-ui-shots.mjs <輸出資料夾> http://localhost:<埠> '<JSON：[{name, query, action?, full?}]>' [寬度,寬度…]
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'efui-shots');
const BASE = process.argv[3] || 'http://localhost:5199';
const SCREENS = JSON.parse(process.argv[4] || '[{"name":"create","query":"mode=create"}]');
const WIDTHS = (process.argv[5] || '390,1280').split(',').map(Number);
const HEIGHT = { 360: 780, 390: 844, 1280: 800 };
const THEMES = ['light', 'dark'];

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], overflows: [], wraps: [], focus: [] };

async function act(page, action) {
  if (!action) return;
  for (const step of action.split(',')) {
    if (step === 'openAddon') await page.evaluate(() => { const d = document.getElementById('ce-value-section'); if (d) d.open = true; });
    if (step === 'scrollAddon') await page.evaluate(() => document.getElementById('ce-value-section')?.scrollIntoView({ block: 'start' }));
    if (step === 'scrollEarly') await page.evaluate(() => document.querySelector('.ce-early-bird-row')?.scrollIntoView({ block: 'center' }));
    if (step === 'openPay') await page.click('#ce-pay-expand');
    if (step === 'scrollPay') await page.evaluate(() => document.getElementById('ce-pay-teaser')?.scrollIntoView({ block: 'center' }));
    if (step === 'infoPay') await page.click('#ce-pay-teaser .edu-info-btn');
    if (step === 'infoRegOpen') {
      await page.evaluate(() => { const d = document.getElementById('ce-value-section'); if (d) d.open = true; });
      await page.evaluate(() => document.getElementById('ce-reg-open-enabled')?.closest('.ce-row')?.querySelector('.edu-info-btn')?.click());
    }
    if (step === 'openCities') await page.click('.ce-cities-toggle');
    if (step === 'submit') await page.click('#ce-submit-btn');
    if (step === 'applyTpl') await page.click('#ce-template-selector >> text=週三夜踢');
    if (step === 'scrollBottom') await page.evaluate(() => { const b = document.querySelector('#create-event-modal > .modal-body'); if (b) b.scrollTop = b.scrollHeight; });
    await page.waitForTimeout(200);
  }
}

for (const { name, query, action, full = false } of SCREENS) {
  for (const w of WIDTHS) {
    for (const theme of THEMES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: HEIGHT[w] ?? 800 }, deviceScaleFactor: 1.5, colorScheme: theme, locale: 'zh-TW' });
      await ctx.route('**/*', (r) => {
        const url = r.request().url();
        if (url.startsWith('data:')) return r.continue();
        const host = new URL(url).hostname;
        if (host === 'localhost' || host === '127.0.0.1') return r.continue();
        report.blocked.push(url);
        return r.abort();
      });
      const page = await ctx.newPage();
      const tag = `${name}-${w}-${theme}`;
      page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
      page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: pageerror ${e.message}`));
      await page.goto(`${BASE}/dev-harness/event-form-ui.html?${query}&theme=${theme}`);
      try {
        await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 25000 });
      } catch {
        report.consoleErrors.push(`${tag}: 未就緒`);
        await ctx.close();
        continue;
      }
      await page.evaluate(() => document.fonts.ready);
      await act(page, action);
      await page.waitForTimeout(300);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 0) report.overflows.push(`${tag}: 橫向溢出 ${wide}px`);
      const wraps = await page.evaluate(() => {
        const out = [];
        const sel = [
          '#create-event-modal button', '#create-event-modal label', '#create-event-modal summary',
          '.ce-toggle-status', '.ce-req-title', '.ce-addon-desc', '.ce-field-note', '.ce-pay-item-label',
          '.ce-pay-soon', '.ce-addon-badge', '.ce-addon-count', '.ce-cities-toggle', '.required', '.edu-info-dialog-title',
          '.ce-time-summary',
        ].join(',');
        for (const el of document.querySelectorAll(sel)) {
          if (el.closest('[hidden]') || el.getClientRects().length === 0) continue;
          if (el.matches('.ce-sport-option')) continue;
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let multi = false;
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (!n.textContent.trim()) continue;
            const r = document.createRange();
            r.selectNodeContents(n);
            const rects = [...r.getClientRects()].filter((q) => q.width > 0 && q.height > 0);
            if (new Set(rects.map((q) => Math.round(q.top / 4))).size > 1) multi = true;
          }
          if (multi) out.push((el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40));
        }
        return out;
      });
      for (const t of wraps) report.wraps.push(`${tag}: ${t}`);
      if ((action || '').includes('submit')) {
        report.focus.push({
          tag,
          ...(await page.evaluate(() => ({
            focused: document.activeElement?.id || document.activeElement?.className || '',
            addonOpen: document.getElementById('ce-value-section')?.open ?? null,
            toast: document.getElementById('harness-toast')?.dataset.text ?? '',
          }))),
        });
      }
      const file = join(OUT, `${tag}.png`);
      await page.screenshot({ path: file });
      report.shots.push(file);
      if (full) {
        const totalH = await page.evaluate(() => {
          const modal = document.getElementById('create-event-modal');
          const body = modal.querySelector('.modal-body');
          return Math.ceil(body.scrollHeight + modal.querySelector('.modal-header').offsetHeight + modal.querySelector('.modal-actions').offsetHeight + 40);
        });
        await page.setViewportSize({ width: w, height: Math.min(totalH, 7000) });
        await page.addStyleTag({ content: '.legacy-ui #create-event-modal.ce-v2-enabled{top:0!important;bottom:auto!important;height:auto!important;max-height:none!important;overflow:visible!important}.legacy-ui #create-event-modal.ce-v2-enabled>.modal-body{overflow:visible!important;max-height:none!important;flex:none!important}' });
        await page.waitForTimeout(250);
        const ffile = join(OUT, `${tag}-full.png`);
        await page.screenshot({ path: ffile });
        report.shots.push(ffile);
      }
      await ctx.close();
    }
  }
}
await browser.close();
await writeFile(join(OUT, `report-${Date.now()}.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ shots: report.shots.length, consoleErrors: report.consoleErrors, blocked: report.blocked.length, overflows: report.overflows, wraps: report.wraps, focus: report.focus }, null, 2));
