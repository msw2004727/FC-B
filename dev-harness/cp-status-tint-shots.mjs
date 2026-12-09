#!/usr/bin/env node
// 賽事列表狀態底色＋四類篩選（站長 12-09）預覽截圖：in-tint 畫面 360／1280 × 淺／深，加 360 展開狀態選單。
// 用法：node dev-harness/cp-status-tint-shots.mjs <輸出資料夾> <base url> <前綴> [--alt]
// --alt：預覽 B 案（板底左邊帶狀態色、往右淡回原本深色），只在截圖時注入樣式，不進正式碼。
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const [outArg, BASE, PREFIX, ...rest] = process.argv.slice(2);
const OUT = resolve(outArg);
const ALT = rest.includes('--alt');
const ALT_CSS = '.cpl-card[data-st] .d2-sb{background:linear-gradient(90deg,var(--st-bg) 0,var(--st-bg) 18%,var(--d2-sb-bg-off) 70%)}';
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], errors: [], blocked: [] };
const runs = [];
for (const [w, h] of [[360, 1400], [1280, 1100]]) for (const theme of ['light', 'dark']) runs.push({ w, h, theme, menu: false });
for (const theme of ['light', 'dark']) runs.push({ w: 360, h: 760, theme, menu: true });
for (const r of runs) {
  const ctx = await browser.newContext({ viewport: { width: r.w, height: r.h }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (/^(https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/|data:|blob:)/.test(url)) return route.continue();
    report.blocked.push(url); return route.abort();
  });
  page.on('console', (m) => { if (m.type() === 'error') report.errors.push(m.text()); });
  page.on('pageerror', (e) => report.errors.push(String(e)));
  await page.goto(`${BASE}/dev-harness/cp-step3-list.html?screen=in-tint&theme=${r.theme}&src=in`);
  await page.waitForFunction(() => window.__CPL_READY === true);
  await page.locator('.cpl-card--board').first().waitFor({ timeout: 15000 });
  if (ALT) await page.addStyleTag({ content: ALT_CSS });
  await page.evaluate(() => { for (const img of document.images) img.loading = 'eager'; });
  await page.waitForFunction(() => [...document.images].every((img) => img.complete));
  await page.evaluate(() => { for (const img of document.images) img.classList.add('img-loaded'); });
  await page.waitForTimeout(600);
  if (r.menu) { await page.locator('.d2-dd__btn').click(); await page.waitForTimeout(300); }
  const m = await page.evaluate(() => ({
    hOverflow: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
    cards: [...document.querySelectorAll('.cpl-card')].map((el) => ({ cid: el.dataset.cid, st: el.dataset.st ?? null, bg: getComputedStyle(el.querySelector('.d2-sb')).backgroundColor, h: Math.round(el.getBoundingClientRect().height) })),
    opts: [...document.querySelectorAll('.d2-menu__opt')].map((el) => ({ t: el.textContent.trim(), h: Math.round(el.getBoundingClientRect().height) })),
    ddH: Math.round(document.querySelector('.d2-dd__btn')?.getBoundingClientRect().height ?? 0),
  }));
  const file = `${PREFIX}-${r.w}-${r.theme}${r.menu ? '-menu' : ''}.png`;
  const list = page.locator('[data-inapp="competitions"]');
  const box = await list.boundingBox();
  const top = r.menu ? 0 : Math.max(0, Math.floor(box.y) - 70);
  const height = r.menu ? r.h : Math.ceil(box.y + box.height - top + 8);
  await page.screenshot({ path: join(OUT, file), clip: { x: 0, y: top, width: r.w, height }, fullPage: true });
  report.shots.push({ file, ...m });
  await ctx.close();
}
await browser.close();
await writeFile(join(OUT, `${PREFIX}-report.json`), JSON.stringify(report, null, 2));
console.log(`shots ${report.shots.length}、console 錯誤 ${report.errors.length}、擋下 ${report.blocked.length}`);
