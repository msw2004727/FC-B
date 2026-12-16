#!/usr/bin/env node
// 刪除帳號申請頁預覽截圖（顧問 §3.1857）：每個狀態 360 淺／深；主要狀態另加 1280 淺。輸出 WebP q70。
// 隔離：只放行 localhost；其他網址一律擋下並記錄（不連 Firebase、不呼叫 Callable）。
// 先：node node_modules/vite/bin/vite.js --config dev-harness/vite.harness.config.ts --port <埠> --strictPort
// 再：node dev-harness/account-deletion-request-shots.mjs <輸出資料夾> http://localhost:<埠> [dpr]
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'account-deletion-shots');
const BASE = process.argv[3] || 'http://localhost:5287';
const DPR = Number(process.argv[4] || 2);
// 第 5 個參數 line：用 LINE 內建瀏覽器（Android）的 UA，只截主要畫面。
const LINE_UA = process.argv[5] === 'line'
  ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Line/14.21.1/IAB'
  : null;
const MAIN = new Set(['entry', 'apply', 'submitted', 'processing', 'blocked', 'public']);
const SCREENS = ['entry', 'apply', 'apply-duty', 'apply-paused', 'apply-ratelimit', 'apply-reauth', 'login', 'submitted', 'reviewing',
  'duties', 'manual', 'manual-exec', 'processing', 'withdrawn', 'loading', 'loadfail', 'blocked', 'public'];
const VIEWPORT_ONLY = new Set(['login', 'loading', 'loadfail', 'blocked']);

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], overflows: [], wrapped: [], small: [] };

async function toWebp(page, png) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    return c.toDataURL('image/webp', 0.7).split(',')[1];
  }, png.toString('base64'));
}

for (const name of LINE_UA ? SCREENS.filter((n) => MAIN.has(n)) : SCREENS) {
  const widths = MAIN.has(name) && !LINE_UA ? [360, 1280] : [360];
  for (const w of widths) {
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: w === 360 ? 760 : 860 }, deviceScaleFactor: w === 360 && name !== 'public' ? DPR : 1,
        colorScheme: theme, timezoneId: 'Asia/Taipei', locale: 'zh-TW',
        ...(LINE_UA ? { userAgent: LINE_UA } : {}),
      });
      await ctx.route('**/*', (r) => {
        const url = r.request().url();
        if (url.startsWith('data:')) return r.continue();
        const host = new URL(url).hostname;
        if (host === 'localhost' || host === '127.0.0.1') return r.continue();
        report.blocked.push(url);
        return r.abort();
      });
      const page = await ctx.newPage();
      const tag = `${name}-${w}-${theme}`;
      page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
      page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: pageerror ${e.message}`));
      const url = name === 'public'
        ? `${BASE}/account-deletion.html`
        : `${BASE}/dev-harness/account-deletion-request.html?screen=${name}&theme=${theme}`;
      await page.goto(url);
      if (name !== 'public') {
        try {
          await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 30000 });
        } catch (err) {
          const st = await page.evaluate(() => window.__CPS_ERROR ?? null).catch(() => null);
          report.consoleErrors.push(`${tag}: 未就緒 ${String(err.message).split('\n')[0]} ${st}`);
          await ctx.close();
          continue;
        }
      }
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(350);
      const m = await page.evaluate(() => {
        const wide = Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, 0);
        const wrapped = [];
        // 逐個文字節點算實際行數（不同 top 的行框數），>1 即被動斷行。
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const text = (n.textContent || '').trim();
          if (!text || n.parentElement?.closest('script,style,.lang')) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          const tops = new Set([...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top)));
          if (tops.size > 1) wrapped.push(`${tops.size}行:${text.slice(0, 32)}`);
        }
        const small = [];
        for (const el of document.querySelectorAll('button, a.ad-entry-row, a.cta, .ui-button, input[type=checkbox]')) {
          const r = el.getBoundingClientRect();
          if (r.height > 0 && r.height < 44 && !el.classList.contains('back-btn') && el.type !== 'checkbox') small.push(`${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 20)}=${Math.round(r.height)}`);
        }
        return { wide, wrapped, small };
      });
      if (m.wide > 0) report.overflows.push(`${tag}: 橫向溢出 ${m.wide}px`);
      for (const c of m.wrapped) report.wrapped.push(`${tag}: ${c}`);
      for (const s of m.small) report.small.push(`${tag}: ${s}`);
      // 只截到內容底部＋24px（頁面 min-height 的空白不截），縮小檔案。
      const bottom = await page.evaluate(() => {
        let b = 0;
        for (const el of document.querySelectorAll('#app *, body > *:not(#app):not(script)')) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && r.height < 4000) b = Math.max(b, r.bottom + window.scrollY);
        }
        return Math.ceil(b) + 24;
      });
      // 申請頁變體只截和申請頁不同的那一段：有職務＝頂端一屏；錯誤提示＝底部一屏。公開頁 1280＝第一屏（內容與 360 相同）。
      const H = w === 360 ? 760 : 860;
      let clip = { x: 0, y: 0, width: w, height: bottom };
      if (name === 'apply-duty' || (name === 'public' && w === 1280)) clip = { x: 0, y: 0, width: w, height: Math.min(H, bottom) };
      if (name === 'apply-paused' || name === 'apply-ratelimit' || name === 'apply-reauth') clip = { x: 0, y: Math.max(0, bottom - H), width: w, height: Math.min(H, bottom) };
      const png = VIEWPORT_ONLY.has(name) && name !== 'blocked'
        ? await page.screenshot({ type: 'png' })
        : await page.screenshot({ type: 'png', fullPage: true, clip });
      const webp = Buffer.from(await toWebp(page, png), 'base64');
      await writeFile(join(OUT, `${tag}.webp`), webp);
      report.shots.push(`${tag}.webp ${Math.round(webp.length / 1024)}KB`);
      await ctx.close();
    }
  }
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(`截圖 ${report.shots.length}；console 錯誤 ${report.consoleErrors.length}；外連擋下 ${report.blocked.length}；溢出 ${report.overflows.length}；多行 ${report.wrapped.length}；小於44px ${report.small.length}`);
for (const k of ['consoleErrors', 'blocked', 'overflows', 'wrapped', 'small']) for (const l of report[k]) console.log(k, l);
