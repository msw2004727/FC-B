// 後台兩頁拆分截圖＋量測。用法：node dev-harness/dash-split-shots.mjs <輸出資料夾> <base url> [只截名稱含這段的]
// 只放行本機請求；逐頁量橫向溢出、介面文字斷行與截字。
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const [OUT = 'dash-split-shots', BASE = 'http://localhost:5397', ONLY = ''] = process.argv.slice(2);
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const problems = [];
/** 名稱、網址參數、點哪個期間（日期＝自訂起訖）。 */
const LONG = ['2026-06-08', '2026-12-24'];
const PAGES = [
  ...[['30', null], ['60', '60 天'], ['all', '全部'], ['long', LONG], ['short', ['2026-12-22', '2026-12-24']]].flatMap(([id, range]) => [
    [`ops-${id}`, 'page=ops', range], [`usage-${id}`, 'page=usage', range],
  ]),
  ['ops-failed', 'page=ops&scene=failed', LONG], ['ops-loading', 'page=ops&scene=loading', LONG],
  ...['pages', 'flows', 'features', 'notify', 'fails'].map((t) => [`usage-${t}`, `page=usage&tab=${t}`, null]),
];
for (const [name, query, range] of PAGES.filter(([id]) => id.includes(ONLY))) {
  for (const width of [360, 375, 390, 768, 1280]) {
    for (const theme of ['light', 'dark']) {
      const tag = `${name}-${width}-${theme}`;
      const ctx = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: width < 500 ? 2 : 1.5, colorScheme: theme, locale: 'zh-TW' });
      await ctx.route('**/*', (r) => (['localhost', '127.0.0.1'].includes(new URL(r.request().url()).hostname) || /^(data|blob):/.test(r.request().url()) ? r.continue() : (problems.push(`${tag} 外部請求`), r.abort())));
      const page = await ctx.newPage();
      page.on('console', (m) => m.type() === 'error' && problems.push(`${tag} ${m.text()}`));
      page.on('pageerror', (e) => problems.push(`${tag} ${e.message}`));
      await page.goto(`${BASE}/dev-harness/dash-split.html?${query}&theme=${theme}`);
      await page.waitForFunction(() => window.__READY === true, null, { timeout: 60000 });
      if (typeof range === 'string') await page.getByRole('button', { name: range, exact: true }).click();
      if (Array.isArray(range)) {
        await page.getByRole('button', { name: '自訂' }).click();
        for (const [k, day] of range.entries()) await page.locator('.bd-dates input').nth(k).fill(day);
        await page.locator('.bd-apply').click();
      }
      await page.waitForTimeout(500);
      const bad = await page.evaluate(() => {
        const out = [];
        if (document.documentElement.scrollWidth !== innerWidth) out.push(`scrollWidth ${document.documentElement.scrollWidth}`);
        for (const el of document.querySelectorAll('.bd-range *, .bd-card *, .od-kpi *, .od-trend-metrics button, .od-a-attn *, .od-a-cost *, .ua-tabs button, .bd-notes summary, .bd-since, .ua-kpis *')) {
          if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const range = document.createRange();
          range.selectNodeContents(el);
          const rects = [...range.getClientRects()].filter((r) => r.width > 1);
          const box = el.closest('.od-card, .bd-range, .od-kpi, .ua-tabs, .bd-notes').getBoundingClientRect();
          const pad = el.closest('.bd-card') ? 15 : 0;
          if (rects.some((r) => r.right > box.right - pad + 0.5)) out.push(`超出：${el.textContent}`);
          const own = el.getBoundingClientRect();
          if (rects.some((r) => r.left < own.left - 0.5 || r.right > own.right + 0.5)) out.push(`超出自己的格子：${el.textContent}`);
          if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') out.push(`截字：${el.textContent}`);
          if (el.children.length === 0 && new Set(rects.map((r) => Math.round(r.top))).size > 1) out.push(`斷行：${el.textContent}`);
        }
        for (const row of document.querySelectorAll('.bd-cols, .bd-duo, .od-trend-metrics, .bd-legend, .bd-seg')) {
          const boxes = [...row.querySelectorAll('span, button, b, em')].filter((e) => e.children.length === 0 && e.textContent).map((e) => { const g = document.createRange(); g.selectNodeContents(e); return [e.textContent, g.getBoundingClientRect()]; });
          for (const [i, [ta, x]] of boxes.entries()) for (const [tb, y] of boxes.slice(i + 1)) if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > -3 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 4) out.push(`相疊：${ta}/${tb}`);
        }
        const axis = [...document.querySelectorAll('.od-trend-axis')].map((e) => [e.textContent, e.getBoundingClientRect()]);
        for (const [i, [ta, x]] of axis.entries()) for (const [tb, y] of axis.slice(i + 1)) if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > -3 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 4) out.push(`相疊：${ta}/${tb}`);
        for (const b of document.querySelectorAll('.bd-range button, .bd-range input')) if (b.getBoundingClientRect().height < 43.5) out.push(`矮於 44：${b.textContent}`);
        return out;
      });
      problems.push(...bad.map((b) => `${tag} ${b}`));
      await page.screenshot({ path: join(OUT, `${tag}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
console.log(`problems ${problems.length}`);
for (const p of problems) console.log(p);
process.exitCode = problems.length ? 1 : 0;
