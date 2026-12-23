// 用法：node dev-harness/club-theme-shots.mjs <輸出資料夾> [http://127.0.0.1:5788]；主題色截圖：無頭、--noerrdialogs、擋所有非本機請求
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
const OUT = resolve(process.argv[2]); const BASE = process.argv[3] || 'http://127.0.0.1:5788';
await mkdir(OUT, { recursive: true });
const S = { lobby: 'scene=lobby', none: 'photo=1&mp=12', red: 'photo=1&mp=12&color=dc2626', purple: 'photo=1&cat=education&color=7c3aed', yellow: 'photo=1&cat=leisure&color=facc15', black: 'photo=1&mp=12&color=111111', 'red-nocover': 'mp=12&color=dc2626', 'none-nocover': 'mp=12', 'blue-comp': 'photo=1&mp=12&tab=comp&color=2563eb',
  members: 'club-self-jersey.html?color=dc2626', 'members-yellow': 'club-self-jersey.html?color=facc15', courses: 'course-k1.html?screen=staff&color=7c3aed', 'courses-yellow': 'course-k1.html?screen=empty-staff&color=facc15' };
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = []; const bad = [];
const jobs = Object.entries(S).flatMap(([tag, qs]) => [360, 1280].flatMap((w) => ['light', 'dark'].map((theme) => ({ tag, qs, w, theme }))));
async function shoot({ tag, qs, w, theme }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 780 }, deviceScaleFactor: w === 1280 ? 1 : 2, colorScheme: theme, locale: 'zh-TW' });
  await ctx.route('**/*', (r) => { const u = r.request().url(); return /^(data|blob):/.test(u) || ['127.0.0.1', 'localhost'].includes(new URL(u).hostname) ? r.continue() : r.abort(); });
  const page = await ctx.newPage(); const name = `${tag}-${w}-${theme}`;
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${BASE}/dev-harness/${qs.includes('.html') ? qs : `club-activities.html?${qs}`}&theme=${theme}`);
  if (tag.startsWith('courses')) await page.waitForSelector('[data-course-tab]', { timeout: 60000 });
  else await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) bad.push(name);
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  await ctx.close();
}
await Promise.all(Array.from({ length: 6 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await shoot(j); }));
console.log(JSON.stringify({ bad, errors: errors.slice(0, 10) })); await browser.close();
