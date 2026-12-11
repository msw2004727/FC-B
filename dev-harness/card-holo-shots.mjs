// 球員卡閃卡特效預覽截圖：node dev-harness/card-holo-shots.mjs <輸出資料夾> <http://127.0.0.1:5781> [--motion]
// 用 club-hex harness（正式放大卡元件＋假資料，不連 Firebase）。無頭 chromium（--noerrdialogs），擋掉所有非本機請求。
// 每張圖只截放大卡面板；光的位置用滑鼠移到卡片區塊相對座標（tl 左上、br 右下、rest 不動＝靜態光澤）。
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5781';
const MOTION = process.argv.includes('--motion');
const REDUCED = process.argv.includes('--reduced');
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const blocked = [];

async function open(w, theme) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 1100 }, deviceScaleFactor: w === 360 ? 2 : 1, colorScheme: theme, locale: 'zh-TW', reducedMotion: REDUCED ? 'reduce' : 'no-preference' });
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
  await page.goto(`${BASE}/dev-harness/club-hex.html?theme=${theme}`);
  await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('.td-mc-card', { hasText: '林小明' }).first().click();
  await page.waitForSelector('.mz-modal .mz-comp');
  await page.waitForTimeout(500);
  return { ctx, page };
}

// 卡片區（放大卡＋賽事數據）的相對座標 → 視窗座標
async function zonePoint(page, fx, fy) {
  const box = await page.evaluate(() => {
    const a = document.querySelector('.mz-modal .mz-card').getBoundingClientRect();
    const b = document.querySelector('.mz-modal .mz-comp').getBoundingClientRect();
    return { left: a.left, top: a.top, right: a.right, bottom: b.bottom };
  });
  return [box.left + (box.right - box.left) * fx, box.top + (box.bottom - box.top) * fy];
}

const report = {};
for (const [w, theme] of [[360, 'light'], [360, 'dark'], [1280, 'light'], [1280, 'dark']]) {
  const { ctx, page } = await open(w, theme);
  const panel = page.locator('.mz-modal .ui-modal__panel');
  report[`${w}-${theme}`] = await page.evaluate(() => {
    const p = document.querySelector('.mz-modal .ui-modal__panel');
    return { panelScroll: p.scrollHeight > p.clientHeight + 1, overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth, layers: document.querySelectorAll('.mz-modal .mz-holo-foil').length };
  });
  await panel.screenshot({ path: join(OUT, `${w}-${theme}-rest.png`) });
  for (const [tag, fx, fy] of [['tl', 0.12, 0.08], ['br', 0.88, 0.92]]) {
    const [x, y] = await zonePoint(page, fx, fy);
    await page.mouse.move(x, y, { steps: 8 });
    await page.waitForTimeout(700);
    await panel.screenshot({ path: join(OUT, `${w}-${theme}-${tag}.png`) });
  }
  if (MOTION && w === 360) {
    // 光線從左上掃到右下再回來：逐格截圖，之後用 ffmpeg 組成動態
    const N = 36;
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const k = t < 0.5 ? t * 2 : 2 - t * 2;
      const [x, y] = await zonePoint(page, 0.05 + 0.9 * k, 0.05 + 0.9 * (0.5 - 0.5 * Math.cos(Math.PI * k)));
      await page.mouse.move(x, y);
      await page.waitForTimeout(45);
      await panel.screenshot({ path: join(OUT, `motion-${theme}-${String(i).padStart(2, '0')}.png`) });
    }
  }
  await ctx.close();
}
console.log(JSON.stringify(report));
console.log('blocked', JSON.stringify(blocked));
console.log('errors', JSON.stringify(errors));
await browser.close();
