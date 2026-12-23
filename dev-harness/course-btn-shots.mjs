// 用法：node dev-harness/course-btn-shots.mjs <輸出資料夾> [http://127.0.0.1:5788]；課程按鈕截圖：無頭、--noerrdialogs、擋所有非本機請求
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
const OUT = resolve(process.argv[2]); const BASE = process.argv[3] || 'http://127.0.0.1:5788';
await mkdir(OUT, { recursive: true });
const S = { tab: 'screen=tab', staff: 'screen=staff', empty: 'screen=empty-staff', detail: 'screen=detail', lessons: 'screen=lessons-weekly', sheet: 'screen=tab', 'sheet-red': 'screen=tab&color=dc2626', 'tab-red': 'screen=tab&color=dc2626' };
const browser = await chromium.launch({ args: ['--noerrdialogs'] }); const errors = []; const bad = []; const btn = {};
const jobs = Object.entries(S).flatMap(([tag, qs]) => ['light', 'dark'].map((theme) => ({ tag, qs, theme })));
async function shoot({ tag, qs, theme }) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, colorScheme: theme, locale: 'zh-TW' });
  await ctx.route('**/*', (r) => { const u = r.request().url(); return /^(data|blob):/.test(u) || ['127.0.0.1', 'localhost'].includes(new URL(u).hostname) ? r.continue() : r.abort(); });
  const page = await ctx.newPage(); const name = `${tag}-${theme}`;
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${BASE}/dev-harness/course-k1.html?${qs}&theme=${theme}`);
  await page.waitForSelector('.ck button', { timeout: 30000 }); await page.waitForTimeout(500);
  if (tag.startsWith('sheet')) { await page.locator('[data-action="signup"]').first().click(); await page.waitForSelector('dialog .ck'); await page.waitForTimeout(500); }
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) bad.push(name);
  btn[name] = await page.evaluate(() => [...new Set([...document.querySelectorAll('.ck-btn')].map((e) => { const s = getComputedStyle(e); return `${e.className} ${s.backgroundColor} ${s.color} ${s.fontSize}/${s.fontWeight} 寬${Math.round(e.getBoundingClientRect().width)}${e.scrollWidth > e.clientWidth ? ' 截字' : ''}`; }))]);
  await page.screenshot({ path: join(OUT, `${name}.png`) }); await ctx.close();
}
await Promise.all(Array.from({ length: 5 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await shoot(j); }));
console.log(JSON.stringify({ bad, errors, btn }, null, 1)); await browser.close();
