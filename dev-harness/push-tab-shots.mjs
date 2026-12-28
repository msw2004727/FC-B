#!/usr/bin/env node
// 推播頁籤重設計（2026-12-14，站長同意預覽 push-tab-redesign）真元件截圖：沿用 webpush-w5 截圖台，
// 腳本內自己起 vite（webpush-w5 設定）再關掉；推播 API 與 Callable 全是假的，非本機請求一律擋下。
// 360／390／1280 × 淺深；每張自動量：介面文字截斷或折行、橫向捲動、console 錯誤。
// 用法：node dev-harness/push-tab-shots.mjs <輸出資料夾> [只拍的輸出名，逗號分隔，例 main-on-more,main-off] [語系，逗號分隔，例 en,th；預設 zh-TW]
// 只拍指定寬度：環境變數 SHOT_WIDTHS=360,390
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(process.argv[2] || 'push-tab-shots');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const UA = {
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
  lineAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 Line/14.19.1',
};
// [輸出名（對照預覽 scene）, harness scene, UA, 動作]
const SCENES = [
  ['main-off', 'off-unbound', 'capable', 'off'],
  ['main-on', 'on', 'capable', 'on'],
  // 2026-12-14 版面微調：「這台裝置」的 ⋯ 展開（關閉按鈕置中）。
  ['main-on-more', 'on', 'capable', 'on-more'],
  ['android', 'install', 'android', 'click-install'],
  ['ios', 'off-unbound', 'iphone', 'click-sheet'],
  ['line', 'off-unbound', 'lineAndroid', 'click-sheet'],
  // 2026-12-28：面板裡的下載／安裝改開「下載 App」彈窗；iPhone 按「開啟」直接出彈窗。
  ['android-store', 'install', 'android', 'click-store'],
  ['line-store', 'off-unbound', 'lineAndroid', 'click-store'],
];
const ONLY = process.argv[3] ? new Set(process.argv[3].split(',')) : null;
const LANGS = process.argv[4] ? process.argv[4].split(',') : ['zh-TW'];
const ONLY_WIDTHS = process.env.SHOT_WIDTHS ? new Set(process.env.SHOT_WIDTHS.split(',').map(Number)) : null;
const WIDTHS = { 'main-off': [360, 390, 1280], 'main-on': [360, 390, 1280], 'main-on-more': [360, 390, 1280], android: [360, 390, 1280], ios: [360, 390], line: [360, 390], 'android-store': [360, 390], 'line-store': [360, 390] };

await mkdir(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: join(ROOT, 'dev-harness/vite.webpush-w5.config.ts'), server: { port: 5493, strictPort: false }, logLevel: 'error' });
await server.listen();
const BASE = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const report = { shots: [], problems: [], consoleErrors: [], blocked: [] };

async function shoot(name, scene, kind, action, width, theme, lang) {
  const ua = kind === 'capable' ? (width >= 1000 ? UA.desktop : UA.android) : UA[kind];
  const ctx = await browser.newContext({ viewport: { width, height: width >= 1000 ? 800 : 760 }, deviceScaleFactor: width >= 1000 ? 1 : 2, colorScheme: theme, userAgent: ua, hasTouch: width < 1000 });
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (['localhost', '127.0.0.1'].includes(u.hostname) || u.protocol === 'data:' || u.protocol === 'blob:') return r.continue();
    report.blocked.push(u.hostname);
    return r.abort();
  });
  const page = await ctx.newPage();
  const tag = `${name}-${theme}-${width}${lang === 'zh-TW' ? '' : `-${lang}`}`;
  page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
  page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: ${e.message}`));
  await page.goto(`${BASE}/dev-harness/webpush-w5.html?scene=${scene}&theme=${theme}&lang=${lang}`);
  await page.waitForFunction(() => window.__WP_READY === true, null, { timeout: 30000 });
  await page.click('#profile-quick-btn-line');
  if (action.startsWith('on')) await page.waitForSelector('.pn-row.wp-block[data-wp-state="on"]', { timeout: 15000 });
  else await page.waitForSelector('.wp-block .wp-open', { timeout: 15000 });
  await page.waitForSelector('#ne-toggle', { state: 'attached', timeout: 15000 });
  if (action === 'on-more') {
    await page.click('.pn-row.wp-block .pn-more');
    await page.waitForSelector('.pn-detail .is-danger', { timeout: 15000 });
  } else if (action === 'click-install') {
    await page.click('.wp-block .wp-open');
    await page.waitForSelector('.wp-sheet .wp-step-b', { timeout: 15000 });
  } else if (action === 'click-sheet') {
    await page.click('.wp-block .wp-open');
    await page.waitForSelector('.wp-sheet, .store-modal[open]', { timeout: 15000 });
  } else if (action === 'click-store') {
    await page.click('.wp-block .wp-open');
    await page.click('.wp-sheet .wp-step-b, .wp-sheet .wp-opt.is-rec');
    await page.waitForSelector('.store-modal[open]', { timeout: 15000 });
    await page.waitForSelector('.wp-sheet', { state: 'detached', timeout: 15000 });
  }
  await page.waitForTimeout(700);
  const check = await page.evaluate(() => {
    const out = [];
    const sel = '.pn-t, .pn-head, .pn-tag, .pn-detail button, .pn-st, .pn-btn, .pn-fixed, .wp-row > span, .wp-row .line-notify-sub, .wp-open, .wp-opt-t, .wp-opt-s, .wp-step-t, .wp-step-s, .wp-step-b, .wp-skip, .wp-sheet .ui-modal__title, .ui-toast__message';
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      const own = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      let lines = 1;
      if (own) {
        const range = document.createRange();
        range.setStart(own, 0); range.setEnd(own, own.length);
        lines = new Set([...range.getClientRects()].map((x) => Math.round(x.top))).size;
      }
      const cs = getComputedStyle(el);
      const truncated = el.scrollWidth > el.clientWidth + 1 && cs.overflow !== 'visible' && cs.display !== 'contents';
      if (lines > 1 || truncated) out.push({ text: (own ? own.textContent : el.textContent).trim(), lines, truncated });
    }
    return { out, hscroll: document.scrollingElement.scrollWidth > window.innerWidth };
  });
  if (check.out.length) report.problems.push({ tag, wraps: check.out });
  if (check.hscroll) report.problems.push({ tag, hscroll: true });
  await page.screenshot({ path: join(OUT, `${tag}.jpg`), type: 'jpeg', quality: 70, fullPage: !action.startsWith('click-') });
  report.shots.push(tag);
  await ctx.close();
}

try {
  for (const [name, scene, kind, action] of SCENES) {
    if (ONLY && !ONLY.has(name)) continue;
    for (const lang of LANGS) for (const theme of ['light', 'dark']) for (const width of WIDTHS[name]) {
      if (ONLY_WIDTHS && !ONLY_WIDTHS.has(width)) continue;
      await shoot(name, scene, kind, action, width, theme, lang);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
report.blocked = [...new Set(report.blocked)];
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(`shots ${report.shots.length}; problems ${report.problems.length}; console ${report.consoleErrors.length}; blocked ${report.blocked.join(',') || '-'}`);
if (report.problems.length) console.log(JSON.stringify(report.problems, null, 1));
if (report.consoleErrors.length) console.log(report.consoleErrors.join('\n'));
