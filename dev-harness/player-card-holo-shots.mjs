// 個人頁球員卡閃卡特效截圖：node dev-harness/player-card-holo-shots.mjs <輸出資料夾> <http://127.0.0.1:5781> [--motion]
// 正式 PlayerCard＋假資料；無頭 chromium（--noerrdialogs），擋掉所有非本機請求。
// 「before」＝同一頁把三層特效 display:none。注意：站長 12-09 已把原本的斜光從卡面拿掉，所以這張是「沒有任何反光」的卡面，
// 不是上線前的原樣（原樣有白色斜光，見 pm-notes/card-holo 的 round1 預覽）。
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
  // 滑鼠停在卡上不動光（站長 12-09：沒轉時反光不掃過）：移到右下角確認仍是靜態光澤
  await page.mouse.move(...(await cardPoint(page, 0.88, 0.92)), { steps: 8 });
  await page.waitForTimeout(500);
  await shot.screenshot({ path: join(OUT, `pc-${w}-${theme}-hover.png`) });
  // 按住拖一點（約 ±30°）：往左轉、往右轉時光帶往不同方向掃
  for (const [tag, dx] of [['spinL', -38], ['spinR', 38]]) {
    const [x, y] = await cardPoint(page, 0.5, 0.5);
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 3; i++) { await page.mouse.move(x + (dx * i) / 3, y); await page.waitForTimeout(10); }
    await page.waitForTimeout(120);
    await shot.screenshot({ path: join(OUT, `pc-${w}-${theme}-${tag}.png`) });
    await page.mouse.move(x, y, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(700);
  }
  await ctx.close();
}
// 動態：用瀏覽器原生錄影（真實速度，含撥卡慣性），淺深各一段；之後用 ffmpeg 裁切轉檔
if (MOTION) {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, colorScheme: theme, locale: 'zh-TW', recordVideo: { dir: join(OUT, `video-${theme}`), size: { width: 720, height: 1280 } } });
    await ctx.route('**/*', (r) => { const u = r.request().url(); const h = u.startsWith('data:') ? '127.0.0.1' : new URL(u).hostname; return h === '127.0.0.1' || h === 'localhost' ? r.continue() : r.abort(); });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/dev-harness/player-card-holo.html?theme=${theme}`);
    await page.waitForFunction(() => window.__PC_READY === true, null, { timeout: 30000 });
    await page.waitForFunction(() => [...document.querySelectorAll('.player-card-spin img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
    await page.waitForTimeout(800);
    // ①滑鼠滑過卡面：光不動
    for (let i = 0; i < 12; i++) { const [x, y] = await cardPoint(page, 0.1 + 0.07 * i, 0.1 + 0.07 * i); await page.mouse.move(x, y); await page.waitForTimeout(50); }
    await page.waitForTimeout(500);
    // ②往左撥（慣性轉幾圈），③往右撥，④慢慢拖
    for (const dir of [-1, 1]) {
      const [x, y] = await cardPoint(page, 0.5 - 0.3 * dir, 0.5);
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let i = 1; i <= 6; i++) { await page.mouse.move(x + dir * i * 22, y); await page.waitForTimeout(12); }
      await page.mouse.up();
      await page.mouse.move(5, 5);
      await page.waitForTimeout(2600);
    }
    const [x, y] = await cardPoint(page, 0.85, 0.5);
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 40; i++) { await page.mouse.move(x - i * 6, y); await page.waitForTimeout(30); }
    await page.mouse.up();
    await page.waitForTimeout(1200);
    report[`video-${theme}`] = await page.video().path();
    await ctx.close();
  }
}
console.log(JSON.stringify(report));
console.log('blocked', JSON.stringify(blocked));
console.log('errors', JSON.stringify(errors));
await browser.close();
