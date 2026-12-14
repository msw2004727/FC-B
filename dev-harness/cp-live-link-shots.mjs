#!/usr/bin/env node
// 直播連結預覽：自帶 vite 伺服器（跑完即關），無頭截圖 360 淺／深、1280，並實測 YouTube 彈窗播放。
// 對外連線只放行 YouTube 播放所需網域，其餘一律擋下並記錄（不碰 Firestore）。
// 用法：node dev-harness/cp-live-link-shots.mjs <輸出資料夾>
import { chromium, webkit } from '@playwright/test';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'live-link-shots');
const PORT = 5311;
const ALLOW = /(^|\.)(youtube-nocookie\.com|youtube\.com|ytimg\.com|googlevideo\.com|ggpht\.com|gstatic\.com|google\.com|doubleclick\.net|googleapis\.com|xbotgo\.com|xbotgo\.net|focos\.tech)$/;
const BLOCK_ALWAYS = /firestore|firebase|identitytoolkit|securetoken/;

const server = await createServer({ configFile: resolve('dev-harness/vite.harness.config.ts'), server: { port: PORT, strictPort: true }, logLevel: 'error' });
await server.listen();
const BASE = `http://localhost:${PORT}/dev-harness/cp-live-link.html`;
await mkdir(OUT, { recursive: true });
const report = { shots: [], blocked: new Set(), allowed: new Set(), consoleErrors: [], play: [] };

async function newCtx(browser, w, h, theme, allowYt) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme });
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === 'localhost') return route.continue();
    if (allowYt && ALLOW.test(u.hostname) && !BLOCK_ALWAYS.test(u.hostname + u.pathname)) { report.allowed.add(u.hostname); return route.continue(); }
    report.blocked.add(u.hostname);
    return route.abort();
  });
  return ctx;
}

async function open(ctx, screen, theme, extra = '') {
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/youtube|googlevideo|ERR_FAILED|ytimg/i.test(m.text())) report.consoleErrors.push(`${screen}/${theme}: ${m.text().slice(0, 200)}`); });
  await page.goto(`${BASE}?screen=${screen}&theme=${theme}${extra}`);
  await page.waitForFunction(() => window.__CPS_READY || window.__CPS_ERROR, null, { timeout: 30000 });
  const err = await page.evaluate(() => window.__CPS_ERROR);
  if (err) throw new Error(`${screen}: ${err}`);
  return page;
}

const browser = await chromium.launch({ args: ['--noerrdialogs', '--autoplay-policy=user-gesture-required'] });

// 1) 截圖矩陣
const SCREENS = (process.env.ONLY || 'board,yt,dc,host,host-two,host-bad,host-dup,page,page-yt').split(',');
const SIZES = process.env.W ? [[Number(process.env.W), 760, 'light']] : [[360, 760, 'light'], [360, 760, 'dark'], [1280, 800, 'light']];
for (const s of SCREENS) {
  for (const [w, h, theme] of SIZES) {
    const ctx = await newCtx(browser, w, h, theme, s.includes('yt') || s === 'xb');
    const page = await open(ctx, s, theme);
    if (s === 'menu') {
      await page.waitForSelector('.cph-mg');
      const more = page.locator('.cph-mg').first().getByRole('button', { name: /^更多 / });
      await more.click();
      await page.getByRole('menuitem', { name: '直播連結' }).waitFor();
    }
    if (s === 'host-bad') await page.fill('#cp-live-0', 'https://example.com/live/abc');
    if (s === 'host-dup') {
      await page.fill('#cp-live-0', 'https://youtu.be/aqz-KE-bpKQ');
      await page.getByRole('button', { name: '＋ 新增連結' }).click();
      await page.fill('#cp-live-1', 'https://www.youtube.com/watch?v=4t4AQ15yj1M');
    }
    await page.waitForTimeout(s.includes('yt') || s === 'xb' ? 8000 : 900);
    const file = `${s}-${w}-${theme}.png`;
    await page.screenshot({ path: join(OUT, file) });
    report.shots.push(file);
    await ctx.close();
  }
}

// 2) 播放實測：自動播放、靜音、時間前進、關閉後 iframe 卸載
async function playTest(browserType, name, screen, extra) {
  const b = browserType === chromium ? browser : await browserType.launch();
  const ctx = await newCtx(b, 1280, 800, 'light', true);
  const r = { browser: name, screen, iframeSrc: null, autoplay: null, muted: null, advanced: null, stoppedAfterClose: null, note: '' };
  try {
    const page = await open(ctx, screen, 'light', extra);
    const iframe = await page.waitForSelector('.lvl-player iframe', { timeout: 10000 });
    r.iframeSrc = await iframe.getAttribute('src');
    const frame = await iframe.contentFrame();
    await frame.waitForSelector('video', { timeout: 25000 });
    await page.waitForTimeout(4000);
    const a = await frame.evaluate(() => { const v = document.querySelector('video'); return { t: v.currentTime, paused: v.paused, muted: v.muted }; });
    await page.waitForTimeout(4000);
    const b2 = await frame.evaluate(() => { const v = document.querySelector('video'); return { t: v.currentTime, paused: v.paused }; });
    r.autoplay = !a.paused && !b2.paused;
    r.muted = a.muted;
    r.advanced = +(b2.t - a.t).toFixed(2);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
    const left = await page.evaluate(() => document.querySelectorAll('.lvl-player iframe').length);
    const frameAlive = page.frames().some((f) => f.url().includes('youtube'));
    r.stoppedAfterClose = left === 0 && !frameAlive;
  } catch (e) {
    r.note = String(e.message || e).slice(0, 300);
  }
  report.play.push(r);
  await ctx.close();
  if (b !== browser) await b.close();
}
if (!process.env.ONLY) {
await playTest(chromium, 'chromium', 'yt', '');
await playTest(chromium, 'chromium', 'yt-video', '');
await playTest(chromium, 'chromium', 'yt', '&yt=zY-ep8L9KGQ');
}
if (!process.env.ONLY) try { await playTest(webkit, 'webkit', 'yt', ''); } catch (e) { report.play.push({ browser: 'webkit', note: String(e.message).slice(0, 200) }); }

await browser.close();
await server.close();
const out = { ...report, blocked: [...report.blocked], allowed: [...report.allowed] };
if (!process.env.ONLY) await writeFile(join(OUT, 'report.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ shots: out.shots.length, play: out.play, consoleErrors: out.consoleErrors, blocked: out.blocked }, null, 2));
