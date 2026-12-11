#!/usr/bin/env node
// 降雪／積雪／結冰／雪人預覽截圖（站長 12-10）：正式元件＋真的閘門延後載入，時間用 window.__XD_SNOW 快轉。
// 非本機請求一律攔截。每組量：點擊是否被擋、積雪最高點、冰柱與分頁列文字距離、雪人與 QR 鈕是否重疊、console 錯誤。
// 用法：node dev-harness/xmas-snow-shots.mjs <輸出資料夾> http://127.0.0.1:<埠>
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3];
const HEIGHT = { 360: 760, 390: 844, 1280: 800 };
// stages：[標籤, 快轉到的秒數, 之後等多久毫秒]
const FULL = [['1-start', 8, 600], ['2-half', 75, 600], ['3-cap-fading', 151, 2300], ['4-done', 0, 4500]];
const jobs = [
  { w: 390, theme: 'light', stages: FULL },
  { w: 390, theme: 'dark', stages: FULL },
  { w: 1280, theme: 'light', stages: FULL },
  { w: 1280, theme: 'dark', stages: [['4-done', 160, 6000]] },
  { w: 360, theme: 'light', stages: [['2-half', 75, 600], ['4-done', 160, 6000]] },
  { w: 360, theme: 'dark', stages: [['4-done', 160, 6000]] },
  { w: 390, theme: 'light', rm: true, stages: [['rm', 0, 800]] },
];

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], problems: [] };
for (const j of jobs) {
  const { w, theme, rm = false } = j;
  const ctx = await browser.newContext({ viewport: { width: w, height: HEIGHT[w] }, deviceScaleFactor: 2, colorScheme: theme, locale: 'zh-TW', reducedMotion: rm ? 'reduce' : 'no-preference', hasTouch: w < 1000 });
  await ctx.route('**/*', (r) => {
    const url = r.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
    const host = new URL(url).hostname;
    if (host === 'localhost' || host === '127.0.0.1') return r.continue();
    report.blocked.push(url);
    return r.abort();
  });
  const page = await ctx.newPage();
  const tag0 = `${w}-${theme}${rm ? '-rm' : ''}`;
  page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag0}: ${m.text()}`); });
  page.on('pageerror', (e) => report.consoleErrors.push(`${tag0}: pageerror ${e.message}`));
  await page.goto(`${BASE}/dev-harness/xmas-deco.html?theme=${theme}&on=1&scene=home`);
  await page.waitForFunction(() => window.__XD_READY === true || window.__XD_ERROR, null, { timeout: 30000 });
  await page.waitForSelector('.xd-snow', { timeout: 10000 });
  await page.waitForTimeout(1500);
  for (const [label, sec, wait] of j.stages) {
    if (sec) await page.evaluate((s) => { window.__XD_SNOW.jump = s * 1000; }, sec);
    await page.waitForTimeout(wait);
    const tag = `${tag0}-${label}`;
    const m = await page.evaluate(() => {
      const out = { hitMiss: [], ice: getComputedStyle(document.querySelector('.xd-bump')).getPropertyValue('--xd-ice'), smOpacity: null, iciclesBottom: null, tabTextTop: null, tabIconTop: null, barTop: null, smBox: null, qrBox: null, overlapQR: false, overflowX: document.documentElement.scrollWidth > window.innerWidth };
      for (const el of document.querySelectorAll('#top-bar button, #top-bar a, #bottom-tabs button, #bottom-tabs a')) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.12], [0.5, 0.88]]) {
          const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          if (hit && !el.contains(hit) && !hit.contains(el)) out.hitMiss.push(`${el.className}@${fy} -> ${hit.tagName}.${hit.getAttribute('class') || ''}`);
        }
      }
      const sm = document.querySelector('.xd-sm');
      out.smOpacity = sm ? getComputedStyle(sm).opacity : null;
      const ic = document.querySelector('.xd-icl');
      if (ic) out.iciclesBottom = ic.getBoundingClientRect().bottom;
      const bar = document.querySelector('#bottom-tabs');
      if (bar) out.barTop = bar.getBoundingClientRect().top;
      let tt = 1e9; let it = 1e9;
      for (const el of document.querySelectorAll('#bottom-tabs *')) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        if (el.tagName === 'svg' || el.tagName === 'IMG') { if (r.top > out.barTop) it = Math.min(it, r.top); }
        else if (!el.children.length && (el.textContent || '').trim()) tt = Math.min(tt, r.top);
      }
      out.tabTextTop = tt; out.tabIconTop = it;
      if (sm) { const r = sm.getBoundingClientRect(); out.smBox = [r.left, r.top, r.right, r.bottom].map((v) => Math.round(v)); }
      const qr = document.querySelector('#bottom-tabs .bt-qr, #bottom-tabs [class*="qr"]');
      if (qr) { const r = qr.getBoundingClientRect(); out.qrBox = [r.left, r.top, r.right, r.bottom].map((v) => Math.round(v)); }
      if (out.smBox && out.qrBox) out.overlapQR = !(out.smBox[2] <= out.qrBox[0] || out.smBox[0] >= out.qrBox[2] || out.smBox[3] <= out.qrBox[1] || out.smBox[1] >= out.qrBox[3]);
      return out;
    });
    if (m.hitMiss.length) report.problems.push(`${tag}: 點擊被擋 ${m.hitMiss.join(' | ')}`);
    if (m.overflowX) report.problems.push(`${tag}: 橫向捲動`);
    if (m.overlapQR) report.problems.push(`${tag}: 雪人壓到 QR ${m.smBox} vs ${m.qrBox}`);
    if (m.iciclesBottom && m.tabIconTop < 1e9 && m.iciclesBottom > m.tabIconTop) report.problems.push(`${tag}: 冰柱壓到分頁圖示`);
    await page.screenshot({ path: join(OUT, `${tag}.png`) });
    report.shots.push({ tag, ...m });
  }
  await ctx.close();
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(`shots=${report.shots.length} problems=${report.problems.length} consoleErrors=${report.consoleErrors.length} blocked=${report.blocked.length}`);
for (const p of report.problems) console.log('PROBLEM', p.slice(0, 400));
for (const e of report.consoleErrors.slice(0, 10)) console.log('CONSOLE', e.slice(0, 300));
