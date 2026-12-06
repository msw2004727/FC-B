// 俱樂部成員自改背號預覽截圖：node dev-harness/club-self-jersey-shots.mjs <輸出資料夾> <http://127.0.0.1:5761>
// 無頭 chromium（--noerrdialogs），擋掉所有非 localhost／127.0.0.1 請求；量橫向溢出、單行、console error。
// 390 寬、深淺兩色各 4 張（list／self-form／self-taken／self-invalid），PNG＋JPEG q70 各一份。
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5761';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const blocked = [];
const report = {};

async function guard(ctx) {
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    const h = new URL(u).hostname;
    if (h === 'localhost' || h === '127.0.0.1') return r.continue();
    blocked.push(u);
    return r.abort();
  });
}

async function measure(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    const sel = '.td-member-roster-no, .td-member-roster-pos, .td-member-name-text, .td-member-match-error, #team-member-match-title, .td-member-match-form label, .app-confirm-btns button span, .app-confirm-cancel';
    const items = [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length > 0).map((el) => {
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
      const isLabel = el.tagName === 'LABEL';
      // label 是兩列（字＋輸入框），只量第一個文字節點的高
      let h = el.getBoundingClientRect().height;
      if (isLabel) {
        const range = document.createRange();
        range.selectNodeContents(el.firstChild);
        h = range.getBoundingClientRect().height;
      }
      return { text: (el.textContent || '').trim().slice(0, 20), multi: h > lh * 1.6, cut: !isLabel && el.scrollWidth > el.clientWidth + 1 };
    });
    const rows = [...document.querySelectorAll('.td-member-row')].map((r) => ({
      name: r.querySelector('.td-member-name-text')?.textContent?.trim(),
      h: Math.round(r.getBoundingClientRect().height),
      icon: !!r.querySelector('.td-member-match-edit-btn'),
    }));
    const save = document.querySelector('#team-member-match-modal .app-confirm-ok');
    return {
      overflowX: de.scrollWidth > de.clientWidth,
      scrollWidth: de.scrollWidth,
      wrapped: items.filter((i) => i.multi).map((i) => i.text),
      clipped: items.filter((i) => i.cut).map((i) => i.text),
      rows,
      notesField: !!document.querySelector('#td-member-match-notes'),
      error: document.querySelector('.td-member-match-error')?.textContent ?? null,
      saveDisabled: save ? save.disabled : null,
      nullText: /\bnull\b|undefined|NaN/.test(document.body.innerText),
    };
  });
}

async function openSelf(page) {
  await page.locator('.td-member-row', { hasText: '林小明' }).getByRole('button', { name: '編輯賽事資料' }).click();
  await page.waitForSelector('#td-member-match-jersey');
}

const scenes = {
  list: async () => undefined,
  'self-form': async (page) => { await openSelf(page); },
  'self-taken': async (page) => { await openSelf(page); await page.locator('#td-member-match-jersey').fill('10'); },
  'self-invalid': async (page) => { await openSelf(page); await page.locator('#td-member-match-jersey').fill('abc'); },
};

for (const [name, prep] of Object.entries(scenes)) {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: theme, locale: 'zh-TW' });
    await guard(ctx);
    const page = await ctx.newPage();
    const tag = `${name}-${theme}`;
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${tag}: pageerror ${e.message}`));
    await page.goto(`${BASE}/dev-harness/club-self-jersey.html?screen=${name}&theme=${theme}`);
    await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    await prep(page);
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    if (name === 'list') await page.locator('#team-members-section').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    report[tag] = await measure(page);
    await page.screenshot({ path: join(OUT, `${tag}.png`), type: 'png' });
    await page.screenshot({ path: join(OUT, `${tag}.jpg`), type: 'jpeg', quality: 70 });
    await ctx.close();
  }
}

console.log(JSON.stringify(report, null, 1));
console.log('blocked', JSON.stringify(blocked));
console.log('errors', JSON.stringify(errors));
await browser.close();
