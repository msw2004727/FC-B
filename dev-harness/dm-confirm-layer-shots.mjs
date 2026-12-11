// 私訊聊天室裡「取消關注」確認框是否在聊天室上面（站長 12-11 測試站：確認框被聊天室蓋住）。
// node dev-harness/dm-confirm-layer-shots.mjs <輸出資料夾> <http://127.0.0.1:5793> <標籤>
// 無頭 chromium（--noerrdialogs），390×844 深色，只連本機。用 elementFromPoint 量確認框中心最上層的元素是不是確認框本身。
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5793';
const TAG = process.argv[4] || 'after';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark' });
const blocked = [];
await ctx.route('**/*', (r) => {
  const u = r.request().url();
  if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
  const h = new URL(u).hostname;
  if (h === 'localhost' || h === '127.0.0.1') return r.continue();
  blocked.push(u);
  return r.abort();
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
await page.goto(`${BASE}/dev-harness/dm-redesign.html?scene=chat&theme=dark`);
await page.waitForSelector('.pm-soc', { timeout: 15000 });
await page.waitForTimeout(500);
const socs = await page.$$('.pm-soc');
await socs[socs.length - 1].click(); // 第二顆＝關注（已關注 → 取消關注確認）
await page.waitForSelector('.app-confirm-box', { timeout: 5000 });
await page.waitForTimeout(300);
const m = await page.evaluate(() => {
  const box = document.querySelector('.app-confirm-box');
  const r = box.getBoundingClientRect();
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return {
    confirmText: box.textContent.trim().slice(0, 40),
    confirmOnTop: !!top && box.contains(top),
    topElementClass: top ? String(top.className).slice(0, 60) : null,
    confirmParent: box.closest('[data-confirm-host]') ? 'pm-dialog-overlay' : 'body',
  };
});
await page.screenshot({ path: join(OUT, `${TAG}-confirm-390-dark.png`) });
const report = { tag: TAG, ...m, blocked, errors };
await writeFile(join(OUT, `confirm-${TAG}.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
await browser.close();
