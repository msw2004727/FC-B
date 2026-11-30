#!/usr/bin/env node
// 活動列表縮圖 B 案截圖：活動列表／個人頁相關活動／俱樂部活動列，390 寬淺色與深色，DPR 3。非 localhost 請求一律攔截：
// 假圖片網址（img.thumb-harness.test）回本機產生的封面與小圖，預設封面網址回 public/LOGO 本機檔，其餘一律中止。
// 用法：
//   1. 改後樹起 harness：node node_modules/vite/bin/vite.js --config dev-harness/vite.harness.config.ts --port <埠A> --strictPort
//   2. 改前樹（git archive 基準 commit 取出）同樣起在 <埠B>
//   3. node dev-harness/thumb-list-shots.mjs <輸出資料夾> after=http://localhost:<埠A> before=http://localhost:<埠B>
//      圖片一律由 after 端用正式 makeListThumb 產生，改前改後共用同一批檔案。
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || 'thumb-list-shots');
const bases = Object.fromEntries(process.argv.slice(3).map((arg) => arg.split('=')));
if (!bases.after) throw new Error('缺 after=<網址>');
const VIEWS = ['list', 'profile', 'team'];
const THEMES = ['light', 'dark'];
const SELECTOR = { list: '.tl-event-thumb img', profile: '.profile-related-thumb img', team: '.td-v2-event-cover img' };

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(join(OUT, 'images'), { recursive: true });
const report = { images: {}, shots: [], consoleErrors: [], blocked: [], failures: [] };
const defaultCover = await readFile(join(ROOT, 'public/LOGO/Nocoverimage set.png'));

function guard(page, tag, files, imgs) {
  return page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('data:')) return route.continue();
    const u = new URL(url);
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return route.continue();
    if (u.hostname === 'img.thumb-harness.test' && files) {
      const name = u.pathname.slice(1);
      imgs.push(name);
      const body = files[name];
      return body ? route.fulfill({ status: 200, contentType: 'image/webp', body }) : route.abort();
    }
    if (u.hostname === 'toosterx.com' && decodeURIComponent(u.pathname) === '/LOGO/Nocoverimage set.png') {
      imgs.push('Nocoverimage set.png');
      return route.fulfill({ status: 200, contentType: 'image/png', body: defaultCover });
    }
    report.blocked.push(`${tag}: ${u.origin}`);
    return route.abort();
  });
}

// 1. 產生封面與小圖（正式 makeListThumb，Chromium canvas）。
const files = {};
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await guard(page, 'gen', null, []);
  await page.goto(`${bases.after}/dev-harness/thumb-list.html?gen=1`);
  await page.waitForFunction(() => window.__TL_READY === true || typeof window.__TL_ERROR === 'string', null, { timeout: 30000 });
  const out = await page.evaluate(() => window.__TL_GEN());
  for (const [name, dataUrl] of Object.entries(out)) {
    const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
    files[name] = buf;
    report.images[name] = { bytes: buf.length, mime: dataUrl.slice(5, dataUrl.indexOf(';')) };
    await writeFile(join(OUT, 'images', name), buf);
  }
  await ctx.close();
}

// 2. 截圖。
for (const [which, base] of Object.entries(bases)) {
  for (const view of VIEWS) {
    for (const theme of THEMES) {
      const tag = `${view}-390-${theme}-${which}`;
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: theme });
      const page = await ctx.newPage();
      const imgs = [];
      await guard(page, tag, files, imgs);
      page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
      page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: ${e.message}`));
      try {
        await page.goto(`${base}/dev-harness/thumb-list.html?view=${view}&theme=${theme}`);
        await page.waitForFunction(() => window.__TL_READY === true || typeof window.__TL_ERROR === 'string', null, { timeout: 30000 });
        const err = await page.evaluate(() => window.__TL_ERROR ?? null);
        if (err) throw new Error(err);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(600); // img-loaded 淡入 .3s
        const height = await page.evaluate(() => Math.ceil(document.getElementById('app').getBoundingClientRect().bottom));
        await page.screenshot({ path: join(OUT, `${tag}.png`), clip: { x: 0, y: 0, width: 390, height: Math.min(height, 844) } });
        const srcs = await page.locator(SELECTOR[view]).evaluateAll((els) => els.map((el) => ({
          src: el.getAttribute('src'), w: el.naturalWidth, h: el.naturalHeight,
        })));
        report.shots.push({ tag, srcs, requested: [...new Set(imgs)] });
      } catch (error) {
        report.failures.push(`${tag}: ${error instanceof Error ? error.message : String(error)}`);
        try { await page.screenshot({ path: join(OUT, `${tag}-FAIL.png`) }); } catch { /* 拍不到就算了 */ }
      }
      await ctx.close();
    }
  }
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ images: report.images, shots: report.shots.length, failures: report.failures, consoleErrors: report.consoleErrors.length, blocked: report.blocked.length }));
