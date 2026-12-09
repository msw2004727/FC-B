#!/usr/bin/env node
// 聖誕上下邊條施工驗收截圖（正式元件＋真的閘門延後載入）：首頁（開／關）× 360／390／1280 × 淺深、reduced-motion、浮球同框、系統公告管理頁。
// 非 localhost 一律攔截。每張量：橫向捲動、上下列按鈕與浮球點擊是否仍落在本身（裝飾不吃點擊）、文字斷行、
// 關閉時是否有下載裝飾 chunk、reduced-motion 時燈泡動畫是否關閉、console 錯誤。
// 用法：node dev-harness/xmas-deco-shots.mjs <輸出資料夾> http://localhost:<埠>
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3];
const HEIGHT = { 360: 760, 390: 844, 1280: 800 };
const jobs = [];
for (const on of ['0', '1']) for (const w of [360, 390, 1280]) for (const theme of ['light', 'dark']) jobs.push({ scene: 'home', on, w, theme });
jobs.push({ scene: 'home', on: '1', w: 360, theme: 'light', rm: true });
for (const theme of ['light', 'dark']) jobs.push({ scene: 'home', on: '1', w: 390, theme, fab: true });
// 站台顯示設定：首頁右下光球關掉（站長 12-09）
for (const theme of ['light', 'dark']) jobs.push({ scene: 'home', on: '1', w: 390, theme, fab: true, cf: '0' });
for (const w of [360, 390]) for (const theme of ['light', 'dark']) jobs.push({ scene: 'admin', on: '1', w, theme });
for (const lang of ['en', 'ja', 'ko', 'th', 'vi', 'zh-CN']) jobs.push({ scene: 'admin', on: '0', w: 390, theme: 'light', lang });

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], problems: [] };
for (const j of jobs) {
  const { scene, on, w, theme, rm = false, fab = false, cf = '1', lang = 'zh-TW' } = j;
  const tag = `${scene}-${on === '1' ? 'on' : 'off'}-${w}-${theme}${rm ? '-rm' : ''}${fab ? '-fab' : ''}${cf === '0' ? '-cf0' : ''}${lang !== 'zh-TW' ? `-${lang}` : ''}`;
  const ctx = await browser.newContext({ viewport: { width: w, height: HEIGHT[w] }, deviceScaleFactor: w >= 1000 ? 1 : 2, colorScheme: theme, locale: 'zh-TW', reducedMotion: rm ? 'reduce' : 'no-preference', hasTouch: w < 1000 });
  const decoRequests = [];
  await ctx.route('**/*', (r) => {
    const url = r.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
    const host = new URL(url).hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      if (/XmasDeco|xmas-deco\.css/.test(url)) decoRequests.push(url);
      return r.continue();
    }
    report.blocked.push(url);
    return r.abort();
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
  page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: pageerror ${e.message}`));
  await page.goto(`${BASE}/dev-harness/xmas-deco.html?theme=${theme}&on=${on}&scene=${scene}&lang=${lang}${fab ? '&fab=1' : ''}${cf === '0' ? '&cf=0' : ''}`);
  await page.waitForFunction(() => window.__XD_READY === true || window.__XD_ERROR, null, { timeout: 30000 });
  if (on === '1') await page.waitForSelector('.xd-bump', { timeout: 8000 }).catch(() => report.problems.push(`${tag}: 開關開但裝飾沒出現`));
  else await page.waitForTimeout(3500);
  if (fab && cf !== '0') await page.waitForSelector('.contact-owner-fab', { timeout: 8000 }).catch(() => report.problems.push(`${tag}: 右下光球開著卻沒出現`));
  if (scene === 'admin') await page.waitForSelector('#ann-pwafab-toggle', { state: 'attached', timeout: 8000 }).catch(() => report.problems.push(`${tag}: 三個開關沒出現`));
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => {
    const vis = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const out = { overflowX: document.documentElement.scrollWidth > window.innerWidth, hitMiss: [], anim: null, wraps: [], deco: !!document.querySelector('.xd'), fabShown: !!document.querySelector('.contact-owner-fab'), toggles: document.querySelectorAll('#page-admin-announcements .toggle-switch input').length };
    for (const el of document.querySelectorAll('#top-bar button, #top-bar a, #bottom-tabs button, .contact-owner-fab, #ann-xmas-toggle + .toggle-slider, #ann-contactfab-toggle + .toggle-slider, #ann-pwafab-toggle + .toggle-slider')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !vis(el)) continue;
      for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.12], [0.5, 0.88], [0.12, 0.5], [0.88, 0.5]]) {
        const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        if (hit && !el.contains(hit) && !hit.contains(el)) out.hitMiss.push(`${el.className || el.id}@${fx},${fy} -> ${hit.tagName}.${hit.getAttribute('class') || ''}`);
      }
    }
    const tw = document.querySelector('.xd-tw');
    if (tw) out.anim = getComputedStyle(tw).animationName;
    for (const el of document.querySelectorAll('#top-bar *, #bottom-tabs *, #page-admin-announcements *')) {
      if (el.children.length) continue;
      const t = (el.textContent || '').trim();
      if (!t || !vis(el)) continue;
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 16;
      if (el.getBoundingClientRect().height > lh * 1.6) out.wraps.push(t);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === 'ellipsis') out.wraps.push(`省略號：${t}`);
    }
    return out;
  });
  if (m.overflowX) report.problems.push(`${tag}: 橫向捲動`);
  if (fab && cf === '0' && m.fabShown) report.problems.push(`${tag}: 右下光球關掉卻出現`);
  if (scene === 'admin' && m.toggles !== 3) report.problems.push(`${tag}: 開關數 ${m.toggles}`);
  if (m.hitMiss.length) report.problems.push(`${tag}: 點擊被擋 ${m.hitMiss.join(' | ')}`);
  if (m.wraps.length) report.problems.push(`${tag}: 文字斷行或截斷 ${m.wraps.join('、')}`);
  if (on === '0' && (m.deco || decoRequests.length)) report.problems.push(`${tag}: 開關關閉卻載入裝飾 ${decoRequests.join(',')}`);
  if (rm && m.anim !== 'none') report.problems.push(`${tag}: reduced-motion 仍有動畫 ${m.anim}`);
  if (!rm && on === '1' && m.anim !== 'xd-tw') report.problems.push(`${tag}: 燈泡動畫沒跑 ${m.anim}`);
  await page.addStyleTag({ content: '.xd-tw{animation-play-state:paused!important;animation-delay:0s!important}' });
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(OUT, `${tag}.png`) });
  report.shots.push({ tag, decoRequests: decoRequests.length, ...m });
  await ctx.close();
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(`shots=${report.shots.length} problems=${report.problems.length} consoleErrors=${report.consoleErrors.length} blocked=${report.blocked.length}`);
for (const p of report.problems) console.log('PROBLEM', p.slice(0, 400));
for (const e of report.consoleErrors.slice(0, 10)) console.log('CONSOLE', e.slice(0, 300));
