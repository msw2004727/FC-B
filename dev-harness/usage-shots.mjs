// 使用分析真元件截圖。用法：node dev-harness/usage-shots.mjs <輸出資料夾> <base url>
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
const [OUT, BASE] = process.argv.slice(2);
await mkdir(OUT, { recursive: true });
const b = await chromium.launch({ args: ['--noerrdialogs'] });
const jobs = ['home', 'pages', 'flows', 'features', 'fails'].flatMap((t) => [[t, 360, 'light'], [t, 1280, 'light'], [t, 360, 'dark']]);
await Promise.all(jobs.map(async ([tab, width, theme]) => {
  const ctx = await b.newContext({ viewport: { width, height: 760 }, deviceScaleFactor: 2 });
  await ctx.route('**/*', (r) => (['localhost', '127.0.0.1'].includes(new URL(r.request().url()).hostname) || r.request().url().startsWith('data:') ? r.continue() : r.abort()));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('ERR', tab, e.message));
  await p.goto(`${BASE}/dev-harness/usage.html?tab=${tab}&theme=${theme}`);
  await p.waitForFunction(() => window.__READY === true);
  await p.waitForTimeout(300);
  const bad = await p.evaluate(() => ({ h: document.documentElement.scrollWidth > innerWidth, cut: [...document.querySelectorAll('.ops-dash .ua-name, .ops-dash .od-updated, .ops-dash .od-num')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent) }));
  if (bad.h || bad.cut.length) console.log(tab, width, theme, JSON.stringify(bad));
  await p.screenshot({ path: `${OUT}/${tab}-${width}-${theme}.png`, fullPage: true });
  await ctx.close();
}));
const extra = [['empty', 'home&scene=empty', null], ['failed', 'home&scene=failed', null], ['none', 'features', '沒人用'], ['staff', 'features', '管理員'], ['staff7', 'features&period=7', '管理員'], ['notes', 'flows', '數字怎麼算']];
await Promise.all(extra.map(async ([name, query, click]) => {
  const p = await b.newPage({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2 });
  await p.goto(`${BASE}/dev-harness/usage.html?tab=${query}`);
  await p.waitForFunction(() => window.__READY === true);
  if (click) await p.getByText(click, { exact: true }).click();
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/x-${name}.png`, fullPage: true });
}));
// 其他語系：360px 不破版、頁籤與標題不被截。
const langs = ['zh-CN', 'en', 'ja', 'vi', 'th', 'ko'].flatMap((l) => ['home', 'pages', 'flows', 'features', 'fails'].map((t) => [l, t]));
for (let i = 0; i < langs.length; i += 6) await Promise.all(langs.slice(i, i + 6).map(async ([lang, tab]) => {
  const p = await b.newPage({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 1 });
  await p.goto(`${BASE}/dev-harness/usage.html?tab=${tab}&lang=${lang}`);
  await p.waitForFunction(() => window.__READY === true);
  await p.waitForTimeout(300);
  const bad = await p.evaluate(() => [...document.querySelectorAll('.ops-dash button, .ops-dash .od-updated, .ops-dash h3, .ops-dash .ua-name, .ops-dash select, .ops-dash .od-label')]
    .filter((e) => e.scrollWidth > e.clientWidth + 1 || (e.tagName === 'BUTTON' && e.clientHeight > 60)).map((e) => e.textContent.slice(0, 40)).concat(document.documentElement.scrollWidth > innerWidth ? ['頁面橫向捲動'] : []));
  if (bad.length) console.log(lang, tab, JSON.stringify(bad));
  await p.screenshot({ path: `${OUT}/l-${lang}-${tab}.png`, fullPage: true });
  await p.close();
}));
await b.close();
