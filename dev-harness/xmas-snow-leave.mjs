#!/usr/bin/env node
// 降雪「離開畫面」判斷驗證（12-10）：背景短暫（<20 秒）回來積雪保留；背景超過 20 秒或 pagehide 清掉；隱藏期間停 rAF。
// 用法：node dev-harness/xmas-snow-leave.mjs http://127.0.0.1:<埠>
import { chromium } from '@playwright/test';

const BASE = process.argv[2];
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.route('**/*', (r) => (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(r.request().url()) ? r.continue() : r.abort()));
const page = await ctx.newPage();
await page.goto(`${BASE}/dev-harness/xmas-deco.html?theme=light&on=1&scene=home`);
await page.waitForSelector('.xd-snow', { timeout: 30000 });
await page.waitForTimeout(1000);
const ice = () => page.evaluate(() => Number(getComputedStyle(document.querySelector('.xd-bump')).getPropertyValue('--xd-ice')));
const setVis = (state) => page.evaluate((s) => {
  Object.defineProperty(document, 'visibilityState', { value: s, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
// 計 rAF 次數：隱藏期間不應增加
await page.evaluate(() => {
  const raf = window.requestAnimationFrame.bind(window);
  window.__rafN = 0;
  window.requestAnimationFrame = (cb) => { window.__rafN++; return raf(cb); };
});
await page.evaluate(() => { window.__XD_SNOW.jump = 75000; });
await page.waitForTimeout(500);
const out = { afterJump: await ice() };
await setVis('hidden');
const r0 = await page.evaluate(() => window.__rafN);
await page.waitForTimeout(3000);
out.rafWhileHidden = (await page.evaluate(() => window.__rafN)) - r0;
await setVis('visible');
await page.waitForTimeout(400);
out.afterShortHide = await ice();
await setVis('hidden');
await page.waitForTimeout(21000);
await setVis('visible');
await page.waitForTimeout(400);
out.afterLongHide = await ice();
await page.evaluate(() => { window.__XD_SNOW.jump = 151000; });
await page.waitForTimeout(400);
out.beforePagehide = await ice();
out.smOnBefore = await page.evaluate(() => document.querySelector('.xd-bump').classList.contains('xd-sm-on'));
await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
await page.waitForTimeout(300);
out.afterPagehide = await ice();
out.smOnAfter = await page.evaluate(() => document.querySelector('.xd-bump').classList.contains('xd-sm-on'));
console.log(JSON.stringify(out));
const ok = out.afterJump > 0.4 && out.rafWhileHidden <= 2 && out.afterShortHide >= out.afterJump && out.afterLongHide < 0.1 && out.beforePagehide === 1 && out.smOnBefore && out.afterPagehide < 0.1 && !out.smOnAfter;
console.log(ok ? 'LEAVE-CHECK PASS' : 'LEAVE-CHECK FAIL');
await browser.close();
