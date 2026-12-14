// 【已過時 2026-12-14】「其他」的紅色數字 .dm-tab-unread 已改紅點 .dm-tab-dot，STRESS 壓力段不再適用；新截圖用 dm-unread-sort-shots.mjs。
// 「其他」頁籤（站長 12-11 選乙）：六語系 × 360／390 量四個頁籤有沒有斷行或被截，並截 zh-TW 360／390 淺深色。
// node dev-harness/dm-other-tab-shots.mjs <輸出夾> <http://127.0.0.1:5793>；無頭 chromium（--noerrdialogs），只連本機。
import { chromium } from '@playwright/test';
import { join } from 'node:path';
const OUT = process.argv[2];
const BASE = process.argv[3] || 'http://127.0.0.1:5793';
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const out = { tabs: {}, shots: {}, errors: [] };
async function open(w, theme, lang) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, deviceScaleFactor: 2, colorScheme: theme });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    return h === 'localhost' || h === '127.0.0.1' ? r.continue() : r.abort();
  });
  await ctx.addInitScript(() => localStorage.setItem('tx_dm_dock_seen', '1'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => out.errors.push(String(e).slice(0, 160)));
  await page.goto(`${BASE}/dev-harness/dm-redesign.html?scene=drawer&theme=${theme}&lang=${lang}`);
  await page.click('.dm-dock-tab');
  await page.waitForSelector('.dm-row', { timeout: 15000 });
  await page.waitForSelector('.dm-tab[data-tab="groups"] .dm-tab-n', { timeout: 15000, state: 'attached' });
  await page.waitForTimeout(400);
  return { ctx, page };
}
const measureTabs = (page) => page.evaluate(() => [...document.querySelectorAll('.dm-tab')].map((t) => {
  const r = document.createRange();
  r.selectNodeContents(t);
  const tops = [];
  for (const rect of r.getClientRects()) if (rect.height > 0 && !tops.some((x) => Math.abs(x - rect.top) < 4)) tops.push(rect.top);
  return { text: t.textContent.trim(), lines: tops.length, clipped: t.scrollWidth > t.clientWidth + 1, w: Math.round(t.getBoundingClientRect().width), need: t.scrollWidth };
}));
for (const lang of ['zh-TW', 'en', 'ja', 'ko', 'th', 'vi']) {
  for (const w of [360, 390]) {
    const { ctx, page } = await open(w, 'light', lang);
    // 壓力：三位數總數＋「99+」未讀。
    if (process.env.STRESS) await page.evaluate(() => {
      document.querySelectorAll('.dm-tab-n').forEach((n) => { n.textContent = '199'; });
      const o = document.querySelector('.dm-tab[data-tab="other"] .dm-tab-unread, .dm-tab[data-tab="other"] .dm-tab-n');
      if (o) { o.className = 'dm-tab-unread'; o.textContent = '99+'; }
    });
    const fit = await page.evaluate(() => {
      const tabs = document.querySelector('.dm-tabs'); const close = document.querySelector('.dm-head .dm-close'); const panel = document.querySelector('.dm-panel').getBoundingClientRect();
      const c = close.getBoundingClientRect();
      return { rowOverflow: tabs.scrollWidth > tabs.clientWidth + 1, closeInside: c.right <= panel.right + 0.5 && c.width > 20 };
    });
    const tabs = await measureTabs(page);
    if (fit.rowOverflow || !fit.closeInside) out.tabs[`${lang}-${w}-FIT`] = fit;
    out.tabs[`${lang}-${w}`] = tabs.filter((t) => t.lines > 1 || t.clipped).length === 0 ? 'OK ' + tabs.map((t) => `${t.text}(${t.w}/${t.need})`).join(' ') : tabs;
    if (lang !== 'zh-TW') await page.screenshot({ path: join(OUT, `othertab-head-${lang}-${w}.png`), clip: { x: 0, y: 0, width: w, height: 64 } });
    await ctx.close();
  }
}
for (const w of [360, 390]) {
  for (const theme of ['light', 'dark']) {
    const { ctx, page } = await open(w, theme, 'zh-TW');
    await page.click('.dm-tab[data-tab="other"]');
    await page.waitForTimeout(300);
    out.shots[`${w}-${theme}`] = await page.evaluate(() => [...document.querySelectorAll('.dm-row-name')].map((e) => e.textContent));
    await page.screenshot({ path: join(OUT, `othertab-${w}-${theme}.png`) });
    await ctx.close();
  }
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
