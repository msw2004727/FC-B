#!/usr/bin/env node
// 俱樂部改運動確認框截圖：在正式編輯表單換運動、按儲存後拍。非 localhost 請求一律攔截。
// 用法：先 node node_modules/vite/bin/vite.js --config dev-harness/vite.harness.config.ts --port <空埠>
//       再 node dev-harness/sport-confirm-shots.mjs <輸出資料夾> http://localhost:<埠>
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const [OUT = 'sport-confirm-shots', BASE = 'http://localhost:5299'] = process.argv.slice(2);
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
for (const [w, theme, from, to] of [[390, 'light', 'football', 'basketball'], [390, 'dark', 'football', 'basketball'], [360, 'light', 'football', 'dodgeball'], [320, 'light', 'dodgeball', 'escape_room']]) {
  const page = await browser.newPage({ viewport: { width: w, height: 760 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (r) => (['localhost', '127.0.0.1'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort()));
  await page.goto(`${BASE}/dev-harness/sport-confirm.html?theme=${theme}&from=${from}`);
  await page.locator('#ct-team-sport-tag').selectOption(to);
  await page.locator('#ct-team-save-btn').click();
  await page.locator('#sport-change-confirm-modal').waitFor();
  await page.waitForTimeout(400);
  const info = await page.evaluate(() => {
    const at = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    const lines = [...document.querySelectorAll('#sport-change-confirm-desc > div')].map((el) => { const g = document.createRange(); g.selectNodeContents(el); return new Set([...g.getClientRects()].map((r) => Math.round(r.top))).size; });
    const flow = document.querySelector('.td-role-confirm-flow');
    return { onTop: !!at?.closest('#sport-change-confirm-modal'), lines, overflow: flow.scrollWidth - flow.clientWidth };
  });
  await page.screenshot({ path: join(OUT, `sport-confirm-${w}-${theme}.jpg`), type: 'jpeg', quality: 80 });
  await page.keyboard.press('Escape');
  const after = { asked: await page.locator('#sport-change-confirm-modal').count(), form: await page.locator('#create-team-modal').count() };
  console.log(w, theme, JSON.stringify({ ...info, after, errors }));
  await page.close();
}
await browser.close();
