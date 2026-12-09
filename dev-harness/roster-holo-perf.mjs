// 成員名單閃卡效能量測（站長 12-09）：node dev-harness/roster-holo-perf.mjs [http://127.0.0.1:5783] [人數]
// 伺服器：node node_modules/vite/bin/vite.js --config dev-harness/vite.club-hex.config.ts --port 5783 --strictPort --host 127.0.0.1
// 無頭 chromium（--noerrdialogs）、擋外部請求、CPU 降速 6 倍，390 寬手機尺寸；同一頁比較「隱藏閃卡圖層」與「正式樣子」
// 捲動 4 秒的影格數、超過 33ms 的慢影格數。無頭沒有實體 GPU，只能看相對差異，不能代表實機。
import { chromium } from '@playwright/test';

const BASE = process.argv[2] || 'http://127.0.0.1:5783';
const N = Number(process.argv[3] || 60);
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const HIDE = '.holo-foil,.holo-glitter,.holo-glare{display:none!important}';
const results = [];
for (const theme of ['light', 'dark']) {
  for (const mode of ['hidden', 'holo', 'hidden', 'holo']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
    await ctx.route('**/*', (r) => {
      const u = r.request().url();
      if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
      const h = new URL(u).hostname;
      return h === 'localhost' || h === '127.0.0.1' ? r.continue() : r.abort();
    });
    const page = await ctx.newPage();
    if (mode === 'hidden') await page.addInitScript((css) => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }); }, HIDE);
    await page.goto(`${BASE}/dev-harness/roster-holo-perf.html?theme=${theme}&n=${N}`);
    await page.waitForFunction(() => window.__CPS_READY === true);
    await page.waitForTimeout(500);
    const cards = await page.locator('.td-mc-card').count();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const r = await page.evaluate(() => new Promise((resolve) => {
      const se = document.scrollingElement;
      se.scrollTop = 0;
      const t0 = performance.now();
      let last = t0, frames = 0, slow = 0, dir = 1;
      const step = (t) => {
        frames++;
        if (t - last > 33.4) slow++;
        last = t;
        if (se.scrollTop + innerHeight >= se.scrollHeight - 2) dir = -1;
        if (se.scrollTop <= 0) dir = 1;
        se.scrollTop += 24 * dir;
        if (t - t0 < 4000) requestAnimationFrame(step); else resolve({ frames, slow, ms: Math.round(t - t0) });
      };
      requestAnimationFrame(step);
    }));
    results.push({ theme, mode, cards, ...r, fps: Math.round((r.frames / r.ms) * 1000) });
    await ctx.close();
  }
}
await browser.close();
console.table(results);
