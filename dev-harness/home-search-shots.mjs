#!/usr/bin/env node
// 站內搜尋截圖（正式元件）：寬度 × 深淺色 × 語系；非 localhost 一律攔截；存 JPEG。
// 用法：node dev-harness/home-search-shots.mjs <輸出資料夾> http://localhost:<埠> [寬度,寬度…] [語系,語系…] [畫面,畫面…]
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3];
const WIDTHS = (process.argv[4] || '360,390,1280').split(',').map(Number);
const LANGS = (process.argv[5] || 'zh-TW').split(',');
const ONLY = process.argv[6] ? new Set(process.argv[6].split(',')) : null;
const HEIGHT = { 360: 780, 390: 844, 1280: 800 };
// steps：open＝點首頁搜尋框；q:<字>＝輸入；click:<選擇器>
const SCREENS = [
  { name: '1-home', steps: [] },
  { name: '2-empty', steps: ['open'] },
  { name: '3-xitun', steps: ['open', 'q:西屯'] },
  { name: '4-newbie', steps: ['open', 'q:新手團'] },
  { name: '5-none', steps: ['open', 'q:游泳'] },
  { name: '6-all', steps: ['open', 'q:西屯', 'click:.hs-more', 'click:.hs-ended-toggle'] },
  { name: '7-typo', steps: ['open', 'q:西屯足求場'] },
].filter((s) => !ONLY || ONLY.has(s.name));
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], overflows: [], wraps: [] };
for (const lang of LANGS) for (const { name, steps } of SCREENS) for (const w of WIDTHS) for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: w, height: HEIGHT[w] ?? 800 }, deviceScaleFactor: w >= 1000 ? 1 : 1.5, colorScheme: theme, locale: 'zh-TW' });
  await ctx.route('**/*', (r) => {
    const url = r.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
    const host = new URL(url).hostname;
    if (host === 'localhost' || host === '127.0.0.1') return r.continue();
    report.blocked.push(url);
    return r.abort();
  });
  const page = await ctx.newPage();
  const tag = `${name}-${lang}-${w}-${theme}`;
  page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
  page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: pageerror ${e.message}`));
  await page.goto(`${BASE}/dev-harness/home-search.html?theme=${theme}&lang=${lang}`);
  try { await page.waitForFunction(() => window.__CPS_READY === true || !!window.__CPS_ERROR, null, { timeout: 30000 }); } catch {}
  const err = await page.evaluate(() => window.__CPS_ERROR ?? (window.__CPS_READY ? null : '逾時'));
  if (err) { report.consoleErrors.push(`${tag}: 未就緒 ${err}`); await ctx.close(); continue; }
  for (const s of steps) {
    if (s === 'open') { await page.click('.hs-bar'); await page.waitForSelector('.hs-page .hs-empty, .hs-page .hs-none', { timeout: 15000 }); }
    else if (s.startsWith('q:')) { await page.fill('.hs-page input[type="search"]', s.slice(2)); }
    else if (s.startsWith('click:')) { await page.click(s.slice(6)); }
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => { document.activeElement?.blur?.(); return document.fonts.ready; });
  await page.waitForTimeout(400);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) report.overflows.push(`${tag}: 橫向溢出 ${wide}px`);
  const wraps = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.hs-page button, .hs-page h3, .hs-page p, .hs-bar')) {
      if (el.getClientRects().length === 0) continue;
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
  await page.screenshot({ path: join(OUT, `${tag}.jpg`), type: 'jpeg', quality: 72 });
  report.shots.push(`${tag}.jpg`);
  await ctx.close();
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({ shots: report.shots.length, consoleErrors: report.consoleErrors, blocked: report.blocked.length, overflows: report.overflows, wraps: report.wraps }, null, 2));
