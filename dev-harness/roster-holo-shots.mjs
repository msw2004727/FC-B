// 俱樂部成員名單閃卡光澤預覽截圖（站長 12-09）：node dev-harness/roster-holo-shots.mjs <輸出資料夾> [http://127.0.0.1:5782]
// 伺服器：node node_modules/vite/bin/vite.js --config dev-harness/vite.club-hex.config.ts --port 5782 --strictPort --host 127.0.0.1
// 無頭 chromium（--noerrdialogs），擋掉所有非 localhost 請求。before＝隱藏三層閃卡圖層，after＝正式樣子。JPEG q70。
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5782';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const blocked = [];
const HIDE = '.holo-foil,.holo-glitter,.holo-glare{display:none!important}';
// 試做用：EXTRA_CSS 只加在 after（例如淺色亮粉加倍的方案）；THEMES=light 只拍淺色。
const EXTRA = process.env.EXTRA_CSS || '/* after */';
const ONLY = process.env.THEMES || '';

for (const [theme, width] of [['light', 360], ['dark', 360], ['light', 1280], ['dark', 1280]].filter(([t]) => !ONLY || t === ONLY)) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    if (h === 'localhost' || h === '127.0.0.1') return r.continue();
    blocked.push(u);
    return r.abort();
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${theme}${width}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${theme}${width}: ${e.message}`));
  await page.goto(`${BASE}/dev-harness/club-self-jersey.html?theme=${theme}`);
  await page.waitForFunction(() => window.__CPS_READY === true);
  await page.waitForTimeout(400);
  const panel = page.locator('.td-member-cards');
  const n = await page.locator('.td-mc-card .holo-foil').count();
  for (const mode of ['before', 'after']) {
    const tag = await page.addStyleTag({ content: mode === 'before' ? HIDE : EXTRA });
    await page.waitForTimeout(150);
    await panel.screenshot({ path: join(OUT, `${theme}-${width}-${mode}.jpg`), type: 'jpeg', quality: 70 });
    await tag.evaluate((el) => el.remove());
  }
  console.log(`${theme} ${width}: holo layers=${n}`);
  await ctx.close();
}
await browser.close();
console.log('console errors:', errors.length ? errors : 'none');
console.log('blocked:', blocked.length);
