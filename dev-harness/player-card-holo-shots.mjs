// 個人頁球員卡閃卡特效截圖：node dev-harness/player-card-holo-shots.mjs <輸出資料夾> <http://127.0.0.1:5781> [--motion]
// 正式 PlayerCard＋假資料；無頭 chromium（--noerrdialogs），擋掉所有非本機請求。
// 「改前」＝同一頁把三層特效 display:none（特效只是加上去的圖層，藏起來就是原本的畫面）。
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5781';
const MOTION = process.argv.includes('--motion');
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const blocked = [];

async function open(w, theme) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 760 }, deviceScaleFactor: w === 360 ? 2 : 1, colorScheme: theme, locale: 'zh-TW' });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    if (h === 'localhost' || h === '127.0.0.1') return r.continue();
    blocked.push(u);
    return r.abort();
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${w}-${theme}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${w}-${theme}: pageerror ${e.message}`));
  await page.goto(`${BASE}/dev-harness/player-card-holo.html?theme=${theme}`);
  await page.waitForFunction(() => window.__PC_READY === true, null, { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  // 卡面 logo 是 loading=lazy，等圖載完再截（否則改前／改後都缺 logo）
  await page.waitForFunction(() => [...document.querySelectorAll('.player-card-spin img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
  await page.waitForTimeout(300);
  return { ctx, page };
}
async function cardPoint(page, fx, fy) {
  const b = await page.evaluate(() => { const r = document.querySelector('.player-card').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
  return [b.l + b.w * fx, b.t + b.h * fy];
}

const report = {};
for (const [w, theme] of [[360, 'light'], [360, 'dark'], [1280, 'light'], [1280, 'dark']]) {
  const { ctx, page } = await open(w, theme);
  const shot = page.locator('.player-card-spin');
  await page.addStyleTag({ content: '.holo-foil,.holo-glitter,.holo-glare{display:none!important}', }).then((h) => h.evaluate((n) => n.setAttribute('id', 'hide-holo')));
  await shot.screenshot({ path: join(OUT, `pc-${w}-${theme}-before.png`) });
  await page.evaluate(() => document.getElementById('hide-holo').remove());
  report[`${w}-${theme}`] = await page.evaluate(() => ({ layers: document.querySelectorAll('.player-card .holo-foil').length, overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth }));
  await shot.screenshot({ path: join(OUT, `pc-${w}-${theme}-rest.png`) });
  for (const [tag, fx, fy] of [['tl', 0.12, 0.08], ['br', 0.88, 0.92]]) {
    const [x, y] = await cardPoint(page, fx, fy);
    await page.mouse.move(x, y, { steps: 8 });
    await page.waitForTimeout(700);
    await shot.screenshot({ path: join(OUT, `pc-${w}-${theme}-${tag}.png`) });
  }
  if (MOTION && w === 360) {
    let n = 0;
    const frame = async () => shot.screenshot({ path: join(OUT, `pcm-${theme}-${String(n++).padStart(3, '0')}.png`) });
    // ①滑鼠掃過：左上→右下
    for (let i = 0; i < 14; i++) { const t = i / 13; const [x, y] = await cardPoint(page, 0.05 + 0.9 * t, 0.05 + 0.9 * t); await page.mouse.move(x, y); await page.waitForTimeout(45); await frame(); }
    // ②轉卡：按住慢慢往左拖（0.8°/px，逐格截圖才看得清楚光帶跟著角度掃過），拖過半圈翻到背面再放開
    const [sx, sy] = await cardPoint(page, 0.92, 0.5);
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (let i = 1; i <= 26; i++) { await page.mouse.move(sx - i * 9, sy); await page.waitForTimeout(40); await frame(); }
    await page.mouse.up();
    await page.waitForTimeout(700);
    await frame();
    report[`motion-${theme}`] = n;
  }
  await ctx.close();
}
console.log(JSON.stringify(report));
console.log('blocked', JSON.stringify(blocked));
console.log('errors', JSON.stringify(errors));
await browser.close();
