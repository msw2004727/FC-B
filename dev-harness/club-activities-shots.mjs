// 用法：node dev-harness/club-activities-shots.mjs <輸出資料夾> [http://127.0.0.1:5788]；無頭、--noerrdialogs、擋所有非本機請求
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
const OUT = resolve(process.argv[2]); const BASE = process.argv[3] || 'http://127.0.0.1:5788';
await mkdir(OUT, { recursive: true });
const S = {
  'comp-none': 'mp=0', 'comp-12': 'mp=12', 'comp-load': 'mp=12&load=1', edu: 'cat=education', 'edu-load': 'cat=education&load=1',
  'names-only': 'few=1', empty: 'empty=1', 'ev-error': 'es=error&empty=0', overview: 'tab=overview', en: 'lang=en', vi: 'lang=vi', th: 'cat=education&lang=th',
};
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const report = {}; const errors = []; const blocked = [];
const only = process.argv[4] ? new RegExp(process.argv[4]) : null;
const jobs = Object.entries(S).filter(([t]) => !only || only.test(t)).flatMap(([tag, qs]) => [360, 390, 1280].flatMap((w) => ['light', 'dark'].map((theme) => ({ tag, qs, w, theme }))));
async function shoot({ tag, qs, w, theme }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 780 }, deviceScaleFactor: w === 1280 ? 1 : 2, colorScheme: theme, locale: 'zh-TW' });
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(data|blob):/.test(u) || ['127.0.0.1', 'localhost'].includes(new URL(u).hostname)) return r.continue(); blocked.push(u); return r.abort(); });
  const page = await ctx.newPage(); const name = `${tag}-${w}-${theme}`;
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${BASE}/dev-harness/club-activities.html?theme=${theme}&${qs}`);
  await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 60000 });
  await page.waitForTimeout(250);
  report[name] = await page.evaluate(() => {
    const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].map((x) => Math.round(x.top / 4))).size; };
    const sel = '.td-v2-stat-label, .td-v2-stat-num, .td-v2-tab-list button, .td-v2-section-head h3, .td-v2-section-head span, .td-v2-kind, .td-v2-event-main i, .ce-upload-text, .ce-row label';
    const leaf = [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length && !e.children.length);
    const spill = [...document.querySelectorAll('.td-v2-stat')].filter((b) => { const r = document.createRange(); r.selectNodeContents(b.querySelector('.td-v2-stat-label')); return r.getBoundingClientRect().right > b.getBoundingClientRect().right - 2; }).map((b) => b.innerText);
    return { overflowX: document.documentElement.scrollWidth > innerWidth, wrapped: leaf.filter((e) => lines(e) > 1).map((e) => e.textContent), spill, base: [...document.querySelectorAll('.td-v2-stat-label')].map((e) => { const r = document.createRange(); r.setStart(e.firstChild, 0); r.setEnd(e.firstChild, 1); return Math.round(r.getBoundingClientRect().bottom * 10) / 10; }), broken: [...document.images].filter((i) => i.complete && !i.naturalWidth).length };
  });
  const box = await page.locator('.td-v2-shell').first().boundingBox();
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true, clip: { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 8), width: Math.min(w, box.width + 24), height: Math.ceil(box.height + 16) } });
  await ctx.close();
}
// 6 頁平行
await Promise.all(Array.from({ length: 6 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await shoot(j); }));
const bad = Object.entries(report).filter(([, r]) => r.overflowX || r.wrapped.length || r.spill.length || Math.max(...r.base) - Math.min(...r.base) > 0.5 || r.broken);
console.log(JSON.stringify({ shots: Object.keys(report).length, bad, errors: errors.slice(0, 10), blocked: blocked.slice(0, 5) }, null, 1));
await browser.close();
