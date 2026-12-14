// 聊天抽屜未讀紅點＋排序下拉（站長 12-14）：截 390 淺／深、1280 淺各「預設」「排序展開」，
// 並量六語系 × 360／390／1280 的頁籤、排序鈕、選項有沒有斷行、被截或跑出面板。
// node dev-harness/dm-unread-sort-shots.mjs <輸出夾> <http://127.0.0.1:5793>；無頭 chromium（--noerrdialogs），只連本機。
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5793';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const report = { shots: {}, fit: {}, contrast: {}, errors: [], blocked: 0 };

async function open(w, theme, lang) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w >= 1000 ? 800 : 844 }, deviceScaleFactor: w >= 1000 ? 1 : 2, colorScheme: theme, locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    if (h === 'localhost' || h === '127.0.0.1') return r.continue();
    report.blocked += 1;
    return r.abort();
  });
  const page = await ctx.newPage();
  const tag = `${lang}-${w}-${theme}`;
  page.on('console', (m) => { if (m.type() === 'error') report.errors.push(`${tag}: ${m.text().slice(0, 160)}`); });
  page.on('pageerror', (e) => report.errors.push(`${tag}: pageerror ${String(e).slice(0, 160)}`));
  await page.goto(`${BASE}/dev-harness/dm-redesign.html?scene=dock&theme=${theme}&lang=${lang}`);
  await page.waitForFunction(() => window.__CPS_READY === true || !!window.__CPS_ERROR, null, { timeout: 60000 });
  await page.waitForSelector('.dm-dock-tab', { timeout: 20000 });
  await page.click('.dm-dock-tab');
  await page.waitForSelector('.dm-row', { timeout: 15000 });
  await page.waitForTimeout(400);
  return { ctx, page };
}

const measure = (page) => page.evaluate(() => {
  const lines = (el) => { const tops = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const r = document.createRange(); r.selectNodeContents(n); for (const rc of r.getClientRects()) if (rc.height > 0 && !tops.some((t) => Math.abs(t - rc.top) < 4)) tops.push(rc.top); } return tops.length; };
  const vis = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const wrapped = [...document.querySelectorAll('.dm-tab, .dm-sort-btn, .dm-sort-opt, .dm-row-name, .dm-row-time')].filter((el) => vis(el) && lines(el) > 1).map((el) => el.textContent.trim().slice(0, 30));
  const clipped = [...document.querySelectorAll('.dm-sort-btn span, .dm-sort-opt span, .dm-tab')].filter((el) => vis(el) && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim());
  const panel = document.querySelector('.dm-panel').getBoundingClientRect();
  const outOfPanel = [...document.querySelectorAll('.dm-tools, .dm-sort-btn, .dm-sort-menu, .dm-sort-opt, .dm-tab-dot')].filter(vis).filter((el) => { const r = el.getBoundingClientRect(); return r.left < panel.left - 1 || r.right > panel.right + 1; }).map((el) => el.className);
  const tabs = document.querySelector('.dm-tabs');
  const close = document.querySelector('.dm-head .dm-close').getBoundingClientRect();
  const btn = document.querySelector('.dm-sort-btn').getBoundingClientRect();
  const menu = document.querySelector('.dm-sort-menu');
  return {
    wrapped,
    clipped,
    outOfPanel,
    tabsOverflow: tabs.scrollWidth > tabs.clientWidth + 1,
    closeInside: close.right <= panel.right + 0.5 && close.width > 20,
    pageOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    align: { btnLeft: Math.round(btn.left - panel.left), menuLeft: vis(menu) ? Math.round(menu.getBoundingClientRect().left - panel.left) : null },
    order: [...document.querySelectorAll('.dm-row .dm-row-name')].map((e) => e.textContent.trim()),
    tabDots: [...document.querySelectorAll('.dm-tab')].map((t) => `${t.dataset.tab}:${t.querySelector('.dm-tab-dot') ? 'red' : '-'}`),
    rowDots: document.querySelectorAll('.dm-row .dm-row-dot').length,
    rowBadges: document.querySelectorAll('.dm-row-badge, .dm-tab-unread').length,
    btnText: document.querySelector('.dm-sort-btn span').textContent,
  };
});

// 文字對比：選項（不透明浮層）與排序鈕（半透明膠囊，往上找第一個不透明底色近似）。
const contrast = (page) => page.evaluate(() => {
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  const bgOf = (el) => { let stack = []; for (let n = el; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0) { stack.push(c); if ((c[3] ?? 1) >= 0.99) break; } } let base = stack.pop() || [255, 255, 255]; base = base.slice(0, 3); while (stack.length) { const c = stack.pop(); const a = c[3] ?? 1; base = base.map((v, i) => Math.round(c[i] * a + v * (1 - a))); } return base; };
  const out = {};
  for (const sel of ['.dm-sort-btn span', '.dm-sort-opt span']) {
    const el = document.querySelector(sel);
    if (!el || el.getClientRects().length === 0) continue;
    out[sel] = ratio(rgb(getComputedStyle(el).color).slice(0, 3), bgOf(el));
  }
  return out;
});

// 一、和 v2 預覽同視角的截圖（zh-TW）。
for (const [w, theme] of [[390, 'light'], [390, 'dark'], [1280, 'light']]) {
  for (const menu of [false, true]) {
    const tag = `${menu ? '02-sort-open' : '01-friends-recent'}-${w}-${theme}-impl`;
    const { ctx, page } = await open(w, theme, 'zh-TW');
    if (menu) { await page.click('.dm-sort-btn'); await page.waitForTimeout(300); }
    await page.mouse.move(1, 1);
    report.shots[tag] = await measure(page);
    report.contrast[tag] = await contrast(page);
    await page.screenshot({ path: join(OUT, `${tag}.jpg`), type: 'jpeg', quality: 70 });
    await ctx.close();
  }
}

// 二、六語系 × 360／390／1280：預設與展開都量；另量選「未讀訊息」後按鈕寬度（較長的字）。
for (const lang of ['zh-TW', 'en', 'ja', 'ko', 'th', 'vi']) {
  for (const w of [360, 390, 1280]) {
    const { ctx, page } = await open(w, 'light', lang);
    await page.click('.dm-sort-btn');
    await page.waitForTimeout(200);
    const opened = await measure(page);
    await page.click('.dm-sort-opt:nth-child(2)');
    await page.waitForTimeout(200);
    const unread = await measure(page);
    const bad = (m) => m.wrapped.length || m.clipped.length || m.outOfPanel.length || m.tabsOverflow || !m.closeInside || m.pageOverflowX;
    report.fit[`${lang}-${w}`] = bad(opened) || bad(unread) ? { opened, unread } : `OK「${unread.btnText}」`;
    await ctx.close();
  }
}

await writeFile(join(OUT, 'report-impl.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ errors: report.errors.length, blocked: report.blocked, fitBad: Object.entries(report.fit).filter(([, v]) => typeof v !== 'string').map(([k]) => k) }));
await browser.close();
