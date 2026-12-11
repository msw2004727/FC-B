// 私訊對話框「鍵盤打開」驗證（站長 12-11 安卓 Chrome：輸入框被候選字列蓋到一點點）：
// node dev-harness/dm-keyboard-shots.mjs <輸出資料夾> <http://127.0.0.1:5793> <標籤>
// 無頭 chromium（--noerrdialogs）、安卓 Chrome UA、390×844、深色；擋掉所有非本機請求。
// 用假的 window.visualViewport 模擬鍵盤：把可見區縮短（offsetTop 可調），量輸入框與輸入區底緣是否超出可見區底，
// 並在可見區下方畫一塊半透明「鍵盤」方便目視。也量左緣書籤是否垂直置中。
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5793';
const TAG = process.argv[4] || 'after';
await mkdir(OUT, { recursive: true });

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
// [標籤, 可見區高, offsetTop, 人為下移px]：一般注音鍵盤＋候選字列、可見區低於 320 的小螢幕／橫向、可見區被往下捲、
// 模擬實機不明偏差（對話框整體往下偏 14px，驗證自動貼齊）。
const CASES = [['kb-430', 430, 0, 0], ['kb-280', 280, 0, 0], ['kb-400-top24', 400, 24, 0], ['kb-430-shift14', 430, 0, 14]];

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const blocked = [];
const errors = [];
const report = { tag: TAG, cases: {} };

for (const [name, vvHeight, vvTop, shift] of CASES) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: ANDROID_UA,
    colorScheme: 'dark',
  });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    if (h === 'localhost' || h === '127.0.0.1') return r.continue();
    blocked.push(u);
    return r.abort();
  });
  await ctx.addInitScript(() => {
    const fake = new EventTarget();
    let height = window.innerHeight;
    let top = 0;
    Object.defineProperties(fake, {
      height: { get: () => height },
      width: { get: () => window.innerWidth },
      offsetTop: { get: () => top },
      offsetLeft: { get: () => 0 },
      pageTop: { get: () => top + window.scrollY },
      scale: { get: () => 1 },
    });
    Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake });
    window.__setVV = (h, t) => {
      height = h;
      top = t;
      fake.dispatchEvent(new Event('resize'));
    };
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text().slice(0, 160)}`); });
  page.on('pageerror', (e) => errors.push(`${name}: ${String(e).slice(0, 160)}`));

  // 書籤位置（未開對話框）。
  await page.goto(`${BASE}/dev-harness/dm-redesign.html?scene=dock&theme=dark`);
  await page.waitForSelector('.dm-dock-tab', { timeout: 15000 });
  const dock = await page.evaluate(() => {
    const r = document.querySelector('.dm-dock-tab').getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), center: Math.round((r.top + r.bottom) / 2), viewportCenter: Math.round(window.innerHeight / 2) };
  });
  if (name === CASES[0][0]) await page.screenshot({ path: join(OUT, `${TAG}-dock-390-dark.png`) });

  await page.goto(`${BASE}/dev-harness/dm-redesign.html?scene=dialog&theme=dark`);
  await page.waitForSelector('.pm-dialog-input', { timeout: 15000 });
  await page.waitForTimeout(400);
  if (shift) await page.addStyleTag({ content: `.pm-dialog { margin-top: ${shift}px; }` });
  await page.focus('.pm-dialog-input');
  await page.evaluate(([h, t]) => window.__setVV(h, t), [vvHeight, vvTop]);
  await page.waitForTimeout(700);
  const m = await page.evaluate(() => {
    const vv = window.visualViewport;
    const visibleBottom = vv.offsetTop + vv.height;
    const rect = (sel) => { const el = document.querySelector(sel); return el ? el.getBoundingClientRect() : null; };
    const input = rect('.pm-dialog-field') || rect('.pm-dialog-input');
    const compose = rect('.pm-dialog-compose');
    const dialog = rect('.pm-dialog');
    // 可見區下方畫半透明紅色「鍵盤」。
    const kb = document.createElement('div');
    kb.style.cssText = `position:fixed;left:0;right:0;top:${visibleBottom}px;bottom:0;background:rgba(220,38,38,.55);z-index:99999;pointer-events:none;border-top:2px solid #fca5a5`;
    document.body.appendChild(kb);
    return {
      visibleTop: vv.offsetTop,
      visibleBottom,
      inputBottom: Math.round(input.bottom * 10) / 10,
      composeBottom: Math.round(compose.bottom * 10) / 10,
      dialogTop: Math.round(dialog.top * 10) / 10,
      dialogBottom: Math.round(dialog.bottom * 10) / 10,
      inputCovered: input.bottom > visibleBottom + 0.5,
      composeCovered: compose.bottom > visibleBottom + 0.5,
      keyboardClass: document.querySelector('.pm-dialog-overlay').classList.contains('is-keyboard-open'),
    };
  });
  await page.screenshot({ path: join(OUT, `${TAG}-${name}-390-dark.png`) });
  report.cases[name] = { vvHeight, vvTop, ...m, dock };
  await ctx.close();
}
report.blocked = blocked;
report.errors = errors;
await writeFile(join(OUT, `report-${TAG}.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 1));
await browser.close();
