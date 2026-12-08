// 背號第三階段預覽截圖：node dev-harness/jersey-p3-shots.mjs <輸出資料夾> <http://127.0.0.1:5741>
// 無頭 chromium，擋掉所有非 localhost／127.0.0.1 的請求；量橫向溢出、按鈕／分段單行、console error。
import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3];
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const report = {};

async function guard(ctx) {
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    return (h === 'localhost' || h === '127.0.0.1') ? r.continue() : r.abort();
  });
}

async function measure(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    const sel = '.ui-button__label, .ui-radio__text, .cps-pickrow__t, .cps-pickrow__n, .ui-checkbox__text, .cps-warn, [data-field-hint], .ui-select select, .ui-modal__title, .cps-player__name';
    const items = [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length > 0).map((el) => {
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
      const h = el.getBoundingClientRect().height;
      const text = (el.textContent || '').trim().slice(0, 24) || (el.tagName === 'SELECT' ? el.selectedOptions[0]?.label : '');
      const cut = el.scrollWidth > el.clientWidth + 1;
      const multi = el.tagName !== 'SELECT' && el.getClientRects().length > 1 || (el.tagName !== 'SELECT' && h > lh * 1.6);
      return { text, w: Math.round(el.getBoundingClientRect().width), cut, multi };
    });
    const btnWidths = (s) => [...document.querySelectorAll(s)].map((el) => Math.round(el.getBoundingClientRect().width));
    const hits = [...document.querySelectorAll('.cps-player .cps-iconbtn, .cps-pickrow, .cps-seg .ui-radio__label')].map((el) => {
      const r = el.getBoundingClientRect();
      return `${Math.round(r.width)}x${Math.round(r.height)}`;
    });
    return {
      scrollWidth: de.scrollWidth,
      clientWidth: de.clientWidth,
      overflowX: de.scrollWidth > de.clientWidth,
      nullText: /\bnull\b|undefined|NaN/.test(document.body.innerText),
      wrapped: items.filter((i) => i.multi).map((i) => i.text),
      clipped: items.filter((i) => i.cut).map((i) => i.text),
      segWidths: btnWidths('.cps-seg .ui-radio'),
      headBtnWidths: btnWidths('.cps-btn2 .ui-button'),
      selectWidths: btnWidths('.cps-grid2 .ui-select'),
      footerBtnWidths: btnWidths('.cps-footer .ui-button'),
      hitSizes: [...new Set(hits)],
      checkedMixed: document.querySelector('.cps-picklist__all input')?.getAttribute('aria-checked') ?? null,
    };
  });
}

async function shoot(name, theme, prep) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: theme });
  await guard(ctx);
  const page = await ctx.newPage();
  const tag = `${name}-${theme}`;
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${tag}: pageerror ${e.message}`));
  await prep(page, theme);
  await page.evaluate(() => document.fonts.ready);
  // 開彈窗時關閉鈕的程式聚焦外框不入鏡（正式行為不變）
  await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
  await page.waitForTimeout(400);
  report[tag] = await measure(page);
  const file = join(OUT, `raw-${tag}.png`);
  await page.screenshot({ path: file, type: 'png' });
  await ctx.close();
  return file;
}

async function open(page, which, theme) {
  await page.goto(`${BASE}/dev-harness/jersey-p3.html?page=${which}&theme=${theme}`);
  await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 30000 });
}

const scenes = {
  register: async (page, theme) => {
    await open(page, 'register', theme);
    await page.waitForSelector('.cps-seg');
    // 選「手動勾選」→ 開勾選頁勾 3 人 → 回到報隊彈窗看「已勾 3 人」
    await page.locator('.cps-seg .ui-radio__label', { hasText: '手動勾選' }).click();
    await page.locator('.cps-pickrow').click();
    for (const name of ['林大偉', '黃志明', '蔡宗翰']) await page.getByLabel(name, { exact: true }).check({ force: true });
    await page.getByRole('button', { name: '送出', exact: true }).click();
    await page.waitForSelector('.cps-pickrow__n:not(.cps-pickrow__n--off)');
    await page.locator('.cps-pickrow').scrollIntoViewIfNeeded();
  },
  pick: async (page, theme) => { await open(page, 'pick', theme); await page.waitForSelector('.cps-picklist__all'); },
  roster: async (page, theme) => { await open(page, 'roster', theme); await page.waitForSelector('.cps-btn2'); },
  edit: async (page, theme) => {
    await open(page, 'roster', theme);
    await page.waitForSelector('.cps-edit');
    await page.locator('.cps-player', { hasText: '林大偉' }).locator('.cps-edit').click();
    await page.waitForSelector('.cps-grid-nn');
    await page.waitForSelector('textarea:not([disabled])');
  },
  join: async (page, theme) => { await open(page, 'join', theme); await page.getByText('將帶入俱樂部背號 7').waitFor(); },
};

const files = {};
for (const name of Object.keys(scenes)) {
  for (const theme of ['light', 'dark']) files[`${name}-${theme}`] = await shoot(name, theme, scenes[name]);
}

// 淺色｜深色並排（p3-4 下方再接登錄頁上半部）
async function dataUrl(f) { return `data:image/png;base64,${(await readFile(f)).toString('base64')}`; }
async function combine(out, rows) {
  const ctx = await browser.newContext({ viewport: { width: 812, height: 600 }, deviceScaleFactor: 2 });
  await guard(ctx);
  const page = await ctx.newPage();
  let html = '<html><body style="margin:0;background:#9aa3b2;font:600 13px sans-serif">';
  for (const row of rows) {
    if (row.cap) html += `<div style="padding:8px 12px;color:#fff">${row.cap}</div>`;
    html += '<div style="display:flex;gap:12px;padding:0 10px 10px">';
    for (const f of row.imgs) html += `<div style="width:390px;height:${row.h}px;overflow:hidden"><img src="${await dataUrl(f)}" style="width:390px;display:block"></div>`;
    html += '</div>';
  }
  html += '</body></html>';
  await page.setContent(html);
  await page.waitForTimeout(300);
  const h = await page.evaluate(() => document.body.scrollHeight);
  await page.setViewportSize({ width: 812, height: h });
  await page.screenshot({ path: out, type: 'jpeg', quality: 70, fullPage: true });
  await ctx.close();
}
const pair = (n) => [files[`${n}-light`], files[`${n}-dark`]];
await combine(join(OUT, 'p3-1-register.jpg'), [{ cap: '報名成員（方案 A）：淺色｜深色', imgs: pair('register'), h: 844 }]);
await combine(join(OUT, 'p3-2-pick.jpg'), [{ cap: '勾選成員：淺色｜深色', imgs: pair('pick'), h: 844 }]);
await combine(join(OUT, 'p3-3-roster.jpg'), [{ cap: '本隊名單：淺色｜深色', imgs: pair('roster'), h: 844 }]);
await combine(join(OUT, 'p3-4-edit.jpg'), [
  { cap: '編輯球員：淺色｜深色', imgs: pair('edit'), h: 844 },
  { cap: '成員登錄頁背號欄：淺色｜深色', imgs: pair('join'), h: 236 },
]);

console.log(JSON.stringify(report, null, 1));
console.log('errors', JSON.stringify(errors));
await browser.close();
