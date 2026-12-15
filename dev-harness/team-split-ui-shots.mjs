// 分隊區 UI 預覽截圖：node dev-harness/team-split-ui-shots.mjs <輸出資料夾> <http://127.0.0.1:5761> [only]
// 無頭 chromium＋--noerrdialogs，擋掉非本機請求；量橫向溢出、按鈕高度、文字是否斷行或被截。
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3];
const ONLY = process.argv[4] || '';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const report = {};

const LOCALE_TAG = { 'zh-TW': 'zh-TW', en: 'en-US', ja: 'ja-JP', ko: 'ko-KR', th: 'th-TH', vi: 'vi-VN' };

async function shot({ v, theme, state, width, lang = 'zh-TW', teams = 2, pal = '', extra = '', pickSel = '.uc-jersey-tap', pickIndex = 1, name }) {
  if (ONLY && !name.includes(ONLY)) return;
  const height = width >= 1000 ? 900 : 844;
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: width >= 1000 ? 1 : 2, colorScheme: theme, locale: LOCALE_TAG[lang],
  });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    return (h === 'localhost' || h === '127.0.0.1') ? r.continue() : r.abort();
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
  await page.goto(`${BASE}/dev-harness/team-split-ui.html?v=${v}&theme=${theme}&state=${state === 'picker' ? 'after' : state}&teams=${teams}&pal=${pal}${extra}`);
  await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  // 讓分隊區在畫面上方 1/4 處，名單也入鏡。
  await page.evaluate(() => {
    const el = document.querySelector('.tsp');
    if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 150);
  });
  await page.waitForTimeout(300); // 先讓捲動事件跑完，否則選單一開就被捲動收起
  if (state === 'picker') {
    const taps = await page.$$(pickSel);
    const box = taps[pickIndex] && await taps[pickIndex].boundingBox();
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(450);
  }
  await page.waitForTimeout(250);
  report[name] = await page.evaluate(() => {
    const de = document.documentElement;
    const btns = [...document.querySelectorAll('.tsp-btn')].map((b) => {
      const r = b.getBoundingClientRect();
      const label = b.querySelector('span') || b;
      return { t: b.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height), cut: label.scrollWidth > label.clientWidth + 1 };
    });
    const items = [...document.querySelectorAll('.jersey-pick-item')].map((b) => {
      const r = b.getBoundingClientRect();
      return `${Math.round(r.width)}x${Math.round(r.height)}`;
    });
    const picker = document.querySelector('.jersey-picker');
    const pr = picker?.getBoundingClientRect();
    return {
      overflowX: de.scrollWidth > de.clientWidth,
      nullText: /\bnull\b|undefined|NaN/.test(document.body.innerText),
      btns,
      pickItems: [...new Set(items)],
      pickerInView: pr ? pr.left >= 0 && pr.right <= window.innerWidth : null,
    };
  });
  await page.screenshot({ path: join(OUT, `${name}.png`), type: 'png' });
  await ctx.close();
}

// SHOTS=mates：只拍代報夥伴分隊（站長 12-14）。
if (process.env.SHOTS === 'mates') {
  await shot({ v: 'mates', theme: 'light', state: 'after', width: 390, extra: '&mates=1', name: 'mates-390-light-after' });
  await shot({ v: 'mates', theme: 'light', state: 'picker', width: 390, extra: '&mates=1', pickSel: '.cr-pair .uc-jersey-tap', pickIndex: 1, name: 'mates-390-light-picker' });
  await shot({ v: 'mates', theme: 'dark', state: 'after', width: 390, extra: '&mates=1', name: 'mates-390-dark-after' });
  await writeFile(join(OUT, 'report.json'), JSON.stringify({ errors, report }, null, 1));
  console.log('errors', errors.length, JSON.stringify(errors.slice(0, 10)));
  process.exit(0);
}
const VARIANTS = ['final'];
for (const v of VARIANTS) {
  for (const state of ['before', 'after', 'picker']) {
    await shot({ v, theme: 'light', state, width: 390, name: `${v}-390-light-${state}` });
    await shot({ v, theme: 'dark', state, width: 390, name: `${v}-390-dark-${state}` });
    await shot({ v, theme: 'light', state, width: 1280, name: `${v}-1280-light-${state}` });
  }
}
// 六語＋360 窄螢幕＋4 隊（新方向才拍）
for (const v of ['final']) {
  for (const lang of Object.keys(LOCALE_TAG)) {
    await shot({ v, theme: 'light', state: 'after', width: 360, lang, name: `${v}-360-${lang}` });
  }
  await shot({ v, theme: 'dark', state: 'after', width: 360, teams: 4, name: `${v}-360-dark-4teams` });
  // 另外四色（白／黑／橙／紫）＋選單隊名：中、英、越
  for (const lang of ['zh-TW', 'en', 'vi']) {
    await shot({ v, theme: 'light', state: 'picker', width: 360, teams: 4, pal: 'alt', lang, name: `${v}-360-altcolors-${lang}` });
  }
  await shot({ v, theme: 'dark', state: 'after', width: 390, teams: 4, pal: 'alt', name: `${v}-390-dark-altcolors` });
  // 站長 12-14 追加：寫入中、訪客、3 隊
  await shot({ v, theme: 'light', state: 'after', width: 390, extra: '&busy=random', name: `${v}-390-light-busy` });
  await shot({ v, theme: 'dark', state: 'after', width: 390, extra: '&busy=random', name: `${v}-390-dark-busy` });
  await shot({ v, theme: 'light', state: 'after', width: 390, extra: '&guest=1', name: `${v}-390-light-guest` });
  await shot({ v, theme: 'dark', state: 'after', width: 390, extra: '&guest=1', name: `${v}-390-dark-guest` });
  await shot({ v, theme: 'light', state: 'after', width: 390, teams: 3, name: `${v}-390-light-3teams` });
}
await writeFile(join(OUT, 'report.json'), JSON.stringify({ errors, report }, null, 1));
console.log('errors', errors.length, JSON.stringify(errors.slice(0, 10)));
await browser.close();
