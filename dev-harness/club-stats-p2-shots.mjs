// 俱樂部賽事頁籤（第二期，甲版）截圖：node dev-harness/club-stats-p2-shots.mjs <輸出資料夾> [http://127.0.0.1:5764]
// 無頭 chromium（--noerrdialogs），擋掉所有非 localhost／127.0.0.1 請求並記錄；量橫向溢出、被動斷行、null/NaN、console error。
// 另在 390 寬量一次斷行（站長規範：390 不可斷行）。
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5764';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const blocked = [];
const requested = new Set();
const report = {};

async function guard(ctx) {
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    requested.add(h);
    if (h === 'localhost' || h === '127.0.0.1') return r.continue();
    blocked.push(u);
    return r.abort();
  });
}

async function measure(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    const sel = '.tc-wrap span, .tc-wrap strong, .tc-wrap em, .tc-wrap h3, .tc-wrap h4, .tc-wrap i, .tc-wrap p, .tc-empty, .td-v2-stat-label, .td-v2-stat-num, .td-v2-tab-list button';
    const lines = (el) => {
      const tops = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const r = document.createRange();
        r.selectNodeContents(n);
        for (const rect of r.getClientRects()) if (rect.height > 0 && !tops.some((t) => Math.abs(t - rect.top) < 4)) tops.push(rect.top);
      }
      return tops.length;
    };
    const wrapped = [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length > 0 && el.children.length === 0 && lines(el) > 1).map((el) => (el.textContent || '').trim());
    // 被裁切（ellipsis）的文字：只允許賽事名稱
    // 文字超出自己的框（不論是否裁切）；只允許賽事名稱用省略號
    const clipped = [...document.querySelectorAll('.tc-wrap span, .tc-wrap strong, .tc-wrap em, .tc-wrap i, .tc-wrap b, .tc-wrap h3, .tc-wrap h4, .tc-wrap p')].filter((el) => el.children.length === 0 && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1).map((el) => `${el.className}:${(el.textContent || '').trim()}`);
    // 每段文字（用文字範圍量，不看元素框）都要落在所屬格子／卡片內；賽事名稱與個人榜名字允許省略號
    const spill = [];
    for (const box of document.querySelectorAll('.tc-tile, .tc-comp-row, .td-v2-card, .td-v2-stat, .td-v2-tab-list')) {
      const b = box.getBoundingClientRect();
      const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!n.textContent.trim() || n.parentElement.closest('.tc-comp-title, .tc-leader-name')) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        for (const rect of r.getClientRects()) if (rect.width > 0 && (rect.left < b.left - 0.5 || rect.right > b.right - 2)) spill.push(`${box.className}:${n.textContent.trim()}`);
      }
    }
    // 省略號被用上（文字比框寬）的標籤
    for (const el of document.querySelectorAll('.tc-tile-k')) if (el.scrollWidth > el.clientWidth + 1) spill.push(`ellipsis:${el.textContent}`);
    return {
      overflowX: de.scrollWidth > de.clientWidth,
      wrapped,
      clipped,
      spill,
      nullText: /\bnull\b|undefined|NaN/.test(document.body.innerText),
      stats: [...document.querySelectorAll('.td-v2-stat')].map((e) => e.innerText.replace(/\s+/g, ' ')),
      tabs: [...document.querySelectorAll('.td-v2-tab-list button')].map((e) => e.innerText),
    };
  });
}

const shots = [];
for (const w of [360, 1280]) for (const theme of ['light', 'dark']) shots.push({ tag: `a-${w}-${theme}`, w, theme, q: 'cat=competitive' });
for (const c of ['education', 'leisure', 'none']) for (const theme of ['light', 'dark']) shots.push({ tag: `cat-${c}-360-${theme}`, w: 360, theme, q: `cat=${c}` });
for (const w of [360, 1280]) for (const theme of ['light', 'dark']) shots.push({ tag: `empty-${w}-${theme}`, w, theme, q: 'empty=1' });
shots.push({ tag: 'incomplete-360-light', w: 360, theme: 'light', q: 'incomplete=1' });
shots.push({ tag: 'guest-360-light', w: 360, theme: 'light', q: 'guest=1' });
// 七語：390 寬（站長規範不可斷行）全部量、拍其中最長的 en／vi／th；360 也量一次
for (const lang of ['zh-TW', 'zh-CN', 'en', 'ja', 'ko', 'th', 'vi']) {
  shots.push({ tag: `lang-${lang}-390`, w: 390, theme: 'light', q: `lang=${lang}&incomplete=1`, measureOnly: !['en', 'vi', 'th'].includes(lang) });
  shots.push({ tag: `lang-${lang}-360`, w: 360, theme: 'light', q: `lang=${lang}&incomplete=1`, measureOnly: true });
  shots.push({ tag: `lang-${lang}-leisure-390`, w: 390, theme: 'dark', q: `lang=${lang}&cat=leisure`, measureOnly: true });
}

for (const s of shots) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.w === 1280 ? 860 : 780 }, deviceScaleFactor: s.w === 1280 ? 1 : 2, colorScheme: s.theme, locale: 'zh-TW' });
  await guard(ctx);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${s.tag}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${s.tag}: pageerror ${e.message}`));
  await page.goto(`${BASE}/dev-harness/club-stats-p2.html?theme=${s.theme}&${s.q}`);
  await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  report[s.tag] = await measure(page);
  if (s.measureOnly) { await ctx.close(); continue; }
  if (s.header) {
    const box = await page.locator('.td-v2-tab-rail').boundingBox();
    await page.screenshot({ path: join(OUT, `${s.tag}.png`), clip: { x: 0, y: (await page.locator('.td-v2-shell').boundingBox()).y, width: s.w, height: Math.ceil(box.y + box.height + 10 - (await page.locator('.td-v2-shell').boundingBox()).y) } });
  } else {
    const box = await page.locator('.td-v2-shell').boundingBox();
    const pad = s.w === 1280 ? 24 : 0;
    await page.screenshot({ path: join(OUT, `${s.tag}.png`), fullPage: true, clip: { x: Math.max(0, box.x - pad), y: box.y, width: Math.min(s.w, box.width + pad * 2), height: Math.ceil(box.height) } });
  }
  await ctx.close();
}

console.log(JSON.stringify(report, null, 1));
console.log('hosts', JSON.stringify([...requested]));
console.log('blocked', JSON.stringify(blocked));
console.log('errors', JSON.stringify(errors));
await browser.close();
