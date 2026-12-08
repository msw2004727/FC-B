// 俱樂部成員卡「登錄 N 場」＋放大卡賽事數據截圖：node dev-harness/club-hex-shots.mjs <輸出資料夾> <http://127.0.0.1:5763>
// 無頭 chromium（--noerrdialogs），擋掉所有非 localhost／127.0.0.1 請求並記錄；量橫向溢出、被動斷行、軸名出界、讀取次數、console error。
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5763';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const blocked = [];
const requested = new Set();
const report = {};

async function guard(ctx) {
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    requested.add(h);
    if (h === 'localhost' || h === '127.0.0.1') return r.continue();
    blocked.push(u);
    return r.abort();
  });
}

async function measure(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    const sel = '.edu-info-dialog-title, .mz-help-line, .mz-help-formula, .mz-hex-name, .mz-hex-value, .mz-hex-empty, .mz-comp-title, .mz-fig-k, .mz-fig-v, .mz-role, .mz-line-item';
    // 用文字節點的行框數判斷被動斷行（按鈕不算）。
    const lines = (el) => {
      const tops = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const r = document.createRange();
        r.selectNodeContents(n);
        for (const rect of r.getClientRects()) if (rect.height > 0 && !tops.some((t) => Math.abs(t - rect.top) < 4)) tops.push(rect.top);
      }
      return tops.length;
    };
    const wrapped = [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length > 0 && lines(el) > 1).map((el) => (el.textContent || '').trim());
    const labelOut = [...document.querySelectorAll('.mz-hex-label')].filter((t) => {
      const box = t.closest('.mz-comp').getBoundingClientRect();
      const b = t.getBoundingClientRect();
      return b.left < box.left + 4 || b.right > box.right - 4;
    }).map((t) => t.textContent);
    const panel = document.querySelector('.ui-modal__panel');
    return {
      overflowX: de.scrollWidth > de.clientWidth,
      wrapped,
      labelOut,
      panelScroll: panel ? panel.scrollHeight > panel.clientHeight + 1 : null,
      nullText: /\bnull\b|undefined|NaN/.test(document.body.innerText),
      regLines: [...document.querySelectorAll('.td-member-match-count')].map((e) => e.textContent),
      reads: window.__COMP_READS ?? 0,
    };
  });
}

const shots = [];
for (const theme of ['light', 'dark']) shots.push({ tag: `list-360-${theme}`, w: 360, theme });
for (const w of [360, 1280]) for (const theme of ['light', 'dark']) shots.push({ tag: `zoom-${w}-${theme}`, w, theme, open: '林小明' });
shots.push({ tag: 'zoom-uid-ne-docid-360-light', w: 360, theme: 'light', open: '張志豪' });
shots.push({ tag: 'zoom-empty-360-light', w: 360, theme: 'light', open: '陳教練' });
shots.push({ tag: 'zoom-empty-360-dark', w: 360, theme: 'dark', open: '陳教練' });
shots.push({ tag: 'zoom-leisure-360-light', w: 360, theme: 'light', open: '林小明', q: '&type=leisure' });
shots.push({ tag: 'help-disc-360-light', w: 360, theme: 'light', open: '林小明', help: '紀律分' });
shots.push({ tag: 'help-hex-360-dark', w: 360, theme: 'dark', open: '林小明', help: '賽事數據' });
for (const lang of ['en', 'ja', 'ko', 'vi', 'th', 'zh-CN']) shots.push({ tag: `zoom-${lang}-360-light`, w: 360, theme: 'light', open: '林小明', q: `&lang=${lang}`, measureOnly: lang !== 'en' && lang !== 'vi' });

for (const s of shots) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.w === 360 ? 780 : 860 }, deviceScaleFactor: s.w === 360 ? 2 : 1, colorScheme: s.theme, locale: 'zh-TW' });
  await guard(ctx);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${s.tag}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${s.tag}: pageerror ${e.message}`));
  await page.goto(`${BASE}/dev-harness/club-hex.html?theme=${s.theme}${s.q ?? ''}`);
  await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  if (s.open) {
    await page.locator('.td-mc-card', { hasText: s.open }).first().click();
    await page.waitForSelector('.mz-modal .mz-comp');
  } else {
    await page.locator('.td-mc-card', { hasText: '林小明' }).scrollIntoViewIfNeeded();
  }
  await page.waitForTimeout(450);
  if (s.help) {
    await page.locator('.mz-comp').getByRole('button', { name: s.help, exact: true }).click();
    await page.waitForSelector('.mz-help-layer .edu-info-dialog');
    await page.waitForTimeout(300);
  }
  report[s.tag] = await measure(page);
  // 截圖要在下面的說明逐顆測試與 Esc 測試之前（Esc 第二次會關掉放大卡）
  if (!s.measureOnly) await page.screenshot({ path: join(OUT, `${s.tag}.png`) });
  // 非繁中：逐一打開每顆「?」量說明彈窗
  if (s.q?.includes('lang=') || s.tag === 'zoom-360-light') {
    const n = await page.locator('.mz-comp .mz-help').count();
    report[s.tag].helpCount = n;
    for (let i = 0; i < n; i++) {
      await page.locator('.mz-comp .mz-help').nth(i).click();
      await page.waitForSelector('.mz-help-layer .edu-info-dialog');
      const m = await measure(page);
      if (m.wrapped.length || m.overflowX) report[`${s.tag}-help${i}`] = m;
      await page.locator('.mz-help-ok').click();
      await page.waitForSelector('.mz-help-layer', { state: 'detached' });
    }
    report[s.tag].zoomStillOpen = await page.locator('.mz-modal .mz-card').isVisible();
    // Esc：只關說明、不關放大卡；焦點回到「?」（真 Chromium 的 showModal 行為，jsdom 驗不到）
    const firstHelp = page.locator('.mz-comp .mz-help').nth(1);
    await firstHelp.click();
    await page.waitForSelector('.mz-help-layer .edu-info-dialog');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mz-help-layer', { state: 'detached' });
    await page.waitForTimeout(200);
    report[s.tag].escKeepsZoom = await page.locator('.mz-modal .mz-card').isVisible();
    report[s.tag].escFocusBack = await page.evaluate(() => document.activeElement?.classList.contains('mz-help') ?? false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    report[s.tag].secondEscClosesZoom = !(await page.locator('.mz-modal .mz-card').isVisible().catch(() => false));
  }
  await ctx.close();
}

console.log(JSON.stringify(report, null, 1));
console.log('hosts', JSON.stringify([...requested]));
console.log('blocked', JSON.stringify(blocked));
console.log('errors', JSON.stringify(errors));
await browser.close();
