#!/usr/bin/env node
// 好友／關注截圖（站長 12-08 預覽 01～10 對照）：名片四種關係、處理中細線、解除好友確認、個人頁好友頁籤（篩選／排序／取消關注確認／空狀態）、
// 收件匣（關注的人開團、好友申請詳情、關注通知詳情、開團通知設定、全關）、後台站內信找人。
// zh-TW：360／1280 × 淺深色；其他五語：360 淺色（看文字溢出）。非 localhost 請求一律攔截；記 console 錯誤、橫向溢出、按鈕斷行。
// 用法：先 node node_modules/vite/bin/vite.js --config dev-harness/vite.friends.config.ts --port <空埠>
//       再 node dev-harness/friends-shots.mjs <輸出資料夾> http://localhost:<埠>
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'friends-shots');
const BASE = process.argv[3] || 'http://localhost:5291';
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], overflows: [], wraps: [] };

async function open(query, w, theme, lang, tag) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w > 800 ? 900 : 780 }, deviceScaleFactor: w > 800 ? 1 : 2, colorScheme: theme });
  await ctx.route('**/*', (r) => {
    const url = r.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
    const host = new URL(url).hostname;
    if (host === 'localhost' || host === '127.0.0.1') return r.continue();
    report.blocked.push(url);
    return r.abort();
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: pageerror ${e.message}`));
  await page.goto(`${BASE}/dev-harness/friends.html?${query}&theme=${theme}&lang=${lang}`);
  await page.waitForFunction(() => window.__CPS_READY === true || window.__CPS_ERROR, null, { timeout: 60000 });
  const err = await page.evaluate(() => window.__CPS_ERROR);
  if (err) report.consoleErrors.push(`${tag}: harness ${err}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(900);
  return { ctx, page };
}

async function checks(page, tag) {
  const r = await page.evaluate(() => {
    const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const lines = (el) => {
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
      return Math.round(el.getBoundingClientRect().height / lh);
    };
    const wrapped = [];
    document.querySelectorAll('.pp-ab span, .ff-seg-btn span, .ff-sort, .profile-quick-lb, .ff-open-title, .ff-open-more, .ff-empty span').forEach((el) => {
      if (el.getBoundingClientRect().height > 0 && lines(el) > 1) wrapped.push(`${el.className || el.tagName}:${(el.textContent || '').trim().slice(0, 24)}`);
    });
    return { wide, wrapped };
  });
  if (r.wide > 0) report.overflows.push(`${tag}: 橫向溢出 ${r.wide}px`);
  if (r.wrapped.length) report.wraps.push(`${tag}: ${r.wrapped.join(' | ')}`);
}

async function shot(page, tag, clipSel) {
  await checks(page, tag);
  const file = join(OUT, `${tag}.jpg`);
  let clip;
  if (clipSel) {
    clip = await page.evaluate((sel) => {
      const els = sel.split(',').map((s) => document.querySelector(s.trim())).filter(Boolean);
      if (!els.length) return null;
      const rs = els.map((e) => e.getBoundingClientRect());
      const top = Math.max(0, Math.min(...rs.map((x) => x.top)) - 8 + scrollY);
      const bottom = Math.max(...rs.map((x) => x.bottom)) + 8 + scrollY;
      return { x: 0, y: top, width: document.documentElement.clientWidth, height: Math.min(bottom - top, 2400) };
    }, clipSel);
  }
  await page.screenshot({ path: file, type: 'jpeg', quality: 72, ...(clip ? { clip } : {}), fullPage: Boolean(clip) });
  report.shots.push(tag);
}

async function cardScenes(w, theme, lang, sfx) {
  for (const peer of ['stranger', 'out', 'rain', 'ming', 'mei', 'gone']) {
    const { ctx, page } = await open(`scene=card&peer=${peer}`, w, theme, lang, `card-${peer}${sfx}`);
    await page.waitForSelector('[data-action="follow"]:not(.ff-wait)', { timeout: 15000 }).catch(() => undefined);
    await shot(page, `05-card-${peer}${sfx}`, '.pp-hd, .pp-acts');
    await ctx.close();
  }
}

async function cardFlow(w, theme, lang, sfx) {
  const { ctx, page } = await open('scene=card&peer=stranger', w, theme, lang, `card-flow${sfx}`);
  await page.waitForSelector('[data-action="follow"]:not(.ff-wait)');
  await page.click('[data-action="follow"]');
  await page.waitForTimeout(150);
  await shot(page, `05-card-busy${sfx}`, '.pp-hd, .pp-acts');
  await page.waitForTimeout(1000);
  await shot(page, `05-card-after-follow${sfx}`, '.pp-hd, .pp-acts');
  await ctx.close();
  const b = await open('scene=card&peer=ming', w, theme, lang, `card-unfriend${sfx}`);
  await b.page.waitForSelector('[data-action="friend"]:not(.ff-wait)');
  await b.page.click('[data-action="friend"]');
  await b.page.waitForTimeout(500);
  await shot(b.page, `09-card-unfriend-confirm${sfx}`);
  await b.ctx.close();
}

async function profileScenes(w, theme, lang, sfx, full) {
  const { ctx, page } = await open('scene=profile', w, theme, lang, `profile${sfx}`);
  await page.waitForSelector('#profile-quick-btn-friends', { timeout: 20000 });
  await shot(page, `01-quickbar${sfx}`, '.profile-quick-bar, #profile-quick-btn-friends');
  await page.click('#profile-quick-btn-friends');
  await page.waitForSelector('.ff-table tbody .ff-row', { timeout: 20000 });
  await page.waitForTimeout(800);
  await shot(page, `02-list${sfx}`, '#profile-quick-btn-friends, #profile-quick-panel');
  if (full) {
    await page.locator('.ff-seg-btn').nth(1).click();
    await page.waitForTimeout(300);
    await page.locator('.ff-sort').nth(3).click();
    await page.waitForTimeout(500);
    await shot(page, `04-filter-friends-sort-rate${sfx}`, '#profile-quick-btn-friends, #profile-quick-panel');
    await page.locator('.ff-seg-btn').nth(2).click();
    await page.waitForTimeout(300);
    await page.locator('.ff-rel.is-follow').first().click();
    await page.waitForTimeout(500);
    await shot(page, `09-list-unfollow-confirm${sfx}`);
    const ok = page.locator('.app-confirm-ok, [data-confirm="ok"], .modal-confirm-ok').first();
    if (await ok.count()) {
      await ok.click();
      await page.waitForTimeout(160);
      await shot(page, `09-list-unfollow-leaving${sfx}`, '#profile-quick-btn-friends, #profile-quick-panel');
    }
    if (w < 800) {
      await page.locator('.ff-seg-btn').nth(0).click();
      await page.waitForTimeout(300);
      await page.evaluate(() => { const s = document.querySelector('.ff-scroll'); if (s) { s.scrollLeft = 120; s.dispatchEvent(new Event('scroll')); } });
      await page.waitForTimeout(300);
      await shot(page, `03-list-scrolled${sfx}`, '#profile-quick-btn-friends, #profile-quick-panel');
    }
  }
  await ctx.close();
  if (full) {
    const e = await open('scene=profile-empty', w, theme, lang, `profile-empty${sfx}`);
    await e.page.waitForSelector('#profile-quick-btn-friends', { timeout: 20000 });
    await e.page.click('#profile-quick-btn-friends');
    await e.page.waitForSelector('.ff-empty', { timeout: 20000 });
    await shot(e.page, `02-list-empty${sfx}`, '#profile-quick-btn-friends, #profile-quick-panel');
    await e.ctx.close();
  }
}

async function inboxScenes(w, theme, lang, sfx, full) {
  const { ctx, page } = await open('scene=inbox', w, theme, lang, `inbox${sfx}`);
  await page.waitForSelector('.ff-open-list, .ff-open-empty', { timeout: 20000 });
  await page.waitForTimeout(500);
  await shot(page, `07-inbox-follow-open${sfx}`);
  if (full) {
    await page.click('.ff-open-more');
    await page.waitForTimeout(300);
    await shot(page, `07-inbox-follow-open-expanded${sfx}`, '.ff-open');
    await page.click('.ff-open-gear');
    await page.waitForTimeout(300);
    await shot(page, `07-inbox-open-settings${sfx}`, '.ff-open');
  }
  await ctx.close();
  const a = await open('scene=inbox', w, theme, lang, `inbox-frq${sfx}`);
  await a.page.waitForSelector('.ff-open-list, .ff-open-empty', { timeout: 20000 });
  await a.page.getByText('林小雨', { exact: false }).last().click();
  await a.page.waitForTimeout(800);
  await shot(a.page, `06-inbox-friend-request${sfx}`);
  await a.ctx.close();
  if (!full) return;
  const n = await open('scene=inbox', w, theme, lang, `inbox-flw${sfx}`);
  await n.page.waitForSelector('.ff-open-list, .ff-open-empty', { timeout: 20000 });
  await n.page.getByText('關注了你', { exact: false }).first().click();
  await n.page.waitForTimeout(1000);
  await shot(n.page, `10-inbox-follow-notice${sfx}`);
  await n.ctx.close();
  const x = await open('scene=inbox', w, theme, lang, `inbox-exp${sfx}`);
  await x.page.waitForSelector('.ff-open-list, .ff-open-empty', { timeout: 20000 });
  await x.page.getByText('王大同 想加你為好友', { exact: false }).first().click();
  await x.page.waitForTimeout(800);
  await shot(x.page, `06-inbox-friend-request-expired${sfx}`);
  await x.ctx.close();
  const o = await open('scene=inbox-off', w, theme, lang, `inbox-off${sfx}`);
  await o.page.waitForSelector('.ff-open', { timeout: 20000 });
  await shot(o.page, `07-inbox-open-off${sfx}`, '.ff-open');
  await o.ctx.close();
}

async function pickerScene(w, theme, lang, sfx) {
  const { ctx, page } = await open('scene=picker&viewer=admin', w, theme, lang, `picker${sfx}`);
  await page.locator('select:has(option[value="individual"])').selectOption('individual');
  await page.waitForTimeout(400);
  const input = page.locator('input[type="text"]:visible, input:not([type]):visible').last();
  await input.click();
  await input.fill('a');
  await page.waitForTimeout(1200);
  await shot(page, `08-picker${sfx}`);
  await ctx.close();
}

const RUN = (process.argv[4] || 'all').split(',');
for (const w of [360, 1280]) {
  for (const theme of ['light', 'dark']) {
    const sfx = `-zh-${w}-${theme}`;
    if (RUN.includes('all') || RUN.includes('card')) { await cardScenes(w, theme, 'zh-TW', sfx); await cardFlow(w, theme, 'zh-TW', sfx); }
    if (RUN.includes('all') || RUN.includes('profile')) await profileScenes(w, theme, 'zh-TW', sfx, true);
    if (RUN.includes('all') || RUN.includes('inbox')) await inboxScenes(w, theme, 'zh-TW', sfx, true);
    if (RUN.includes('all') || RUN.includes('picker')) await pickerScene(w, theme, 'zh-TW', sfx);
  }
}
if (RUN.includes('all') || RUN.includes('lang')) {
  for (const lang of ['en', 'ja', 'ko', 'th', 'vi']) {
    const sfx = `-${lang}-360-light`;
    for (const peer of ['stranger', 'rain', 'ming']) {
      const { ctx, page } = await open(`scene=card&peer=${peer}`, 360, 'light', lang, `card-${peer}${sfx}`);
      await page.waitForSelector('[data-action="follow"]:not(.ff-wait)', { timeout: 15000 }).catch(() => undefined);
      await shot(page, `05-card-${peer}${sfx}`, '.pp-hd, .pp-acts');
      await ctx.close();
    }
    await profileScenes(360, 'light', lang, sfx, false);
    await inboxScenes(360, 'light', lang, sfx, false);
  }
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ shots: report.shots.length, consoleErrors: report.consoleErrors, blocked: report.blocked.length, overflows: report.overflows, wraps: report.wraps }, null, 1));
