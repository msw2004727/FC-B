// 富文字真元件截圖：node dev-harness/rich-text-shots.mjs <輸出資料夾> [http://127.0.0.1:5792]
// 無頭 chromium（--noerrdialogs），擋掉所有非本機請求；色盤、@俱樂部、連結用實際點按與輸入產生。
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5792';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const blocked = [];
const report = {};
const SHOTS = [
  ['360', 'light', ['view', 'edit', 'mention', 'color', 'link', 'guest']],
  ['360', 'dark', ['view', 'edit', 'mention', 'color']],
  ['1280', 'light', ['view', 'edit', 'mention']],
];

async function act(page, s) {
  const area = page.getByRole('textbox', { name: '補充規則內容' });
  if (s === 'color') {
    // 選取第一個清單項的「到服務台報到」再開色盤
    await page.evaluate(() => {
      const li = document.querySelector('.rte-area li');
      const t = li && [...li.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes('服務台'));
      if (!t) return;
      const r = document.createRange();
      const i = t.textContent.indexOf('服務台');
      r.setStart(t, i); r.setEnd(t, i + 5);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    });
    await page.getByRole('button', { name: '字色與底色' }).click();
  } else if (s === 'mention') {
    await area.click();
    await page.evaluate(() => {
      const p = document.querySelectorAll('.rte-area p')[1];
      const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    });
    await page.keyboard.press('Enter');
    await page.keyboard.type('另請洽 @藍');
    await page.waitForSelector('[role=option]');
  } else if (s === 'link') {
    await area.click();
    await page.getByRole('button', { name: '連結' }).click();
    await page.getByRole('textbox', { name: '網址', exact: true }).fill('https://maps.google.com/?q=park');
    await page.getByRole('textbox', { name: '顯示文字' }).fill('場地地圖');
  }
}

for (const [w, theme, screens] of SHOTS) {
  const ctx = await browser.newContext({ viewport: { width: Number(w), height: w === '360' ? 780 : 900 }, deviceScaleFactor: w === '360' ? 2 : 1, colorScheme: theme });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    if (h === 'localhost' || h === '127.0.0.1') return r.continue();
    blocked.push(u);
    return r.abort();
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${w}/${theme}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${w}/${theme}: ${e.message}`));
  for (const s of screens) {
    const mode = s === 'view' || s === 'guest' ? s : 'edit';
    await page.goto(`${BASE}/dev-harness/rich-text.html?screen=${mode}&theme=${theme}`, { timeout: 180000 });
    await page.waitForFunction(() => window.__CPS_READY || window.__CPS_ERROR, null, { timeout: 180000 });
    const err = await page.evaluate(() => window.__CPS_ERROR);
    if (err) errors.push(`${s}: ${err}`);
    await page.evaluate(() => document.fonts.ready);
    await act(page, s);
    await page.waitForTimeout(200);
    const anchor = s === 'mention' ? '.rte-pop--list' : '.rt-slot';
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const off = sel === '.rt-slot' ? 70 : 380;
      if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - off));
    }, anchor);
    await page.waitForTimeout(100);
    const m = await page.evaluate(() => ({ overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth, nullText: /\bnull\b|undefined|NaN/.test(document.body.innerText) }));
    report[`${w}-${theme}-${s}`] = m;
    await page.screenshot({ path: join(OUT, `${w}-${theme}-${s}.png`) });
    if (s === 'view' || s === 'edit') {
      await page.evaluate(() => { const el = document.querySelector('.rt-files'); if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 260)); });
      await page.waitForTimeout(100);
      await page.screenshot({ path: join(OUT, `${w}-${theme}-${s}-files.png`) });
    }
  }
  await ctx.close();
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify({ report, errors, blocked }, null, 2));
console.log(JSON.stringify({ report, errors, blocked: blocked.length }, null, 1));
