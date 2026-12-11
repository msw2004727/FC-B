// 私訊等後端時的轉圈與文字（站長 12-11）：建群、進聊天室、加人、退出、傳送中。
// node dev-harness/dm-loading-shots.mjs <輸出夾> <http://127.0.0.1:5793>；無頭 chromium（--noerrdialogs），390×844，只連本機；?slow=1 讓假後端變慢。
import { chromium } from '@playwright/test';
import { join } from 'node:path';
const OUT = process.argv[2];
const BASE = process.argv[3] || 'http://127.0.0.1:5793';
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const results = {};

async function open(theme, query) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: theme });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    return h === 'localhost' || h === '127.0.0.1' ? r.continue() : r.abort();
  });
  await ctx.addInitScript(() => localStorage.setItem('tx_dm_dock_seen', '1'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  await page.goto(`${BASE}/dev-harness/dm-redesign.html?${query}&theme=${theme}`);
  return { ctx, page };
}
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.trim() ?? null, sel);
const spin = (page, sel) => page.evaluate((s) => !!document.querySelector(`${s} .busy-spinner`), sel);

for (const theme of ['light', 'dark']) {
  // 1 建立群組
  {
    const { ctx, page } = await open(theme, 'scene=drawer&slow=1');
    await page.click('.dm-dock-tab');
    await page.waitForSelector('.dm-row', { timeout: 15000 });
    await page.click('.dm-tab[data-tab="groups"]');
    await page.click('.dm-new');
    await page.fill('.dm-create-name', '週末登山');
    await page.waitForSelector('.pmp-row', { timeout: 15000 });
    const rows = await page.$$('.pmp-row');
    for (const i of [0, 2]) if (rows[i]) await rows[i].click();
    await page.click('.dm-create-go');
    await page.waitForTimeout(400);
    results[`create-${theme}`] = { text: await text(page, '.dm-create-go'), spinner: await spin(page, '.dm-create-go') };
    await page.screenshot({ path: join(OUT, `load-create-390-${theme}.png`) });
    await ctx.close();
  }
  // 2 進 1:1 聊天室（訊息還沒回來）
  {
    const { ctx, page } = await open(theme, 'scene=dialog&slow=1');
    await page.waitForSelector('.pm-dialog-loading', { timeout: 15000 });
    await page.waitForTimeout(300);
    results[`dialog-loading-${theme}`] = { text: await text(page, '.pm-dialog-loading'), spinner: await spin(page, '.pm-dialog-loading') };
    await page.screenshot({ path: join(OUT, `load-dialog-390-${theme}.png`) });
    await ctx.close();
  }
}
// 3 群組聊天室載入、加人、退出（深色）
{
  const { ctx, page } = await open('dark', 'scene=group&slow=1');
  await page.waitForSelector('.pm-dialog-loading', { timeout: 15000 });
  await page.waitForTimeout(300);
  results['group-loading'] = { text: await text(page, '.pm-dialog-loading'), spinner: await spin(page, '.pm-dialog-loading') };
  await page.screenshot({ path: join(OUT, 'load-group-390-dark.png') });
  await page.click('.pm-dialog-search-toggle');
  await page.waitForSelector('.pmg-member', { timeout: 15000 });
  const actions = await page.$$('.pmg-action');
  if (actions[1]) {
    await actions[1].click();
    await page.waitForSelector('.pmp-row', { timeout: 15000 });
    const rows = await page.$$('.pmp-row');
    if (rows[0]) await rows[0].click();
    await page.click('.pmg-primary');
    await page.waitForTimeout(400);
    results['group-add'] = { text: await text(page, '.pmg-primary'), spinner: await spin(page, '.pmg-primary') };
    await page.screenshot({ path: join(OUT, 'load-add-390-dark.png') });
  } else {
    results['group-add'] = 'not owner in harness';
  }
  await ctx.close();
}
{
  const { ctx, page } = await open('dark', 'scene=group&slow=1');
  await page.waitForSelector('.pm-dialog-search-toggle', { timeout: 15000 });
  await page.click('.pm-dialog-search-toggle');
  await page.waitForSelector('.pmg-leave', { timeout: 15000 });
  await page.click('.pmg-leave');
  await page.waitForSelector('.app-confirm-box', { timeout: 5000 });
  const btns = await page.$$('.app-confirm-box button');
  await btns[btns.length - 1].click();
  await page.waitForTimeout(400);
  results['group-leave'] = { text: await text(page, '.pmg-leave'), spinner: await spin(page, '.pmg-leave') };
  await page.screenshot({ path: join(OUT, 'load-leave-390-dark.png') });
  await ctx.close();
}
// 4 傳送中的小轉圈（一般速度，截圖台本來就有一則傳送中）
{
  const { ctx, page } = await open('dark', 'scene=dialog');
  await page.waitForSelector('.pm-message.is-sending', { timeout: 15000 });
  await page.waitForTimeout(500);
  results.sending = { spinner: await spin(page, '.pm-message.is-sending .pm-message-meta') };
  await page.screenshot({ path: join(OUT, 'load-sending-390-dark.png') });
  await ctx.close();
}
console.log(JSON.stringify({ results, errors }, null, 1));
await browser.close();
