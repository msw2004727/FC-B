// 用法：node dev-harness/club-crest-shots.mjs <輸出資料夾> [http://127.0.0.1:5788]；無頭、--noerrdialogs、擋所有非本機請求
import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
const OUT = resolve(process.argv[2]); const BASE = process.argv[3] || 'http://127.0.0.1:5788';
await mkdir(OUT, { recursive: true });
const S = {
  list: 'scene=list', header: 'scene=header', 'header-cover': 'scene=header&img=cover', 'form-create': 'scene=form', 'form-edit': 'scene=form&mode=edit',
  'form-edit-cover': 'scene=form&mode=edit&img=cover', 'form-vi': 'scene=form&lang=vi', 'form-th': 'scene=form&lang=th', 'form-en': 'scene=form&lang=en', 'form-ja': 'scene=form&lang=ja', 'crop-crest': 'scene=form&pick=crest', 'crop-cover': 'scene=form&pick=image',
};
const files = { '/crest.svg': await readFile('dev-harness/club-crest-crest.svg'), '/photo.svg': await readFile('dev-harness/club-activities-photo.svg') };
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const report = {}; const errors = []; const blocked = new Set();
const jobs = Object.entries(S).flatMap(([tag, qs]) => [360, 390, 1280].flatMap((w) => ['light', 'dark'].map((theme) => ({ tag, qs, w, theme }))));
async function shoot({ tag, qs, w, theme }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 780 }, deviceScaleFactor: w === 1280 ? 1 : 2, colorScheme: theme, locale: 'zh-TW' });
  await ctx.route('**/*', (r) => {
    const u = r.request().url(); if (/^(data|blob):/.test(u)) return r.continue();
    const { hostname, pathname } = new URL(u);
    if (['127.0.0.1', 'localhost'].includes(hostname)) return r.continue();
    if (hostname === 'demo.test') return files[pathname] ? r.fulfill({ contentType: 'image/svg+xml', body: files[pathname] }) : r.fulfill({ status: 404 });
    blocked.add(hostname); return r.abort();
  });
  const page = await ctx.newPage(); const name = `${tag}-${w}-${theme}`;
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|404/.test(m.text())) errors.push(`${name}: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${BASE}/dev-harness/club-crest.html?theme=${theme}&${qs}`);
  await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 60000 }).catch((e) => { console.log(name, errors.slice(0, 5)); throw e; });
  const pick = new URLSearchParams(qs).get('pick');
  if (pick) {
    const png = Buffer.from(await page.evaluate(async () => {
      const i = new Image(); i.src = '/dev-harness/club-activities-photo.svg'; await i.decode();
      const c = document.createElement('canvas'); c.width = 1200; c.height = 900; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL('image/png').split(',')[1];
    }), 'base64');
    await page.setInputFiles(`#ct-team-${pick}`, { name: 'x.png', mimeType: 'image/png', buffer: png });
    await page.waitForTimeout(1500);
  }
  report[name] = await page.evaluate(() => {
    const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].map((x) => Math.round(x.top / 4))).size; };
    const leaf = [...document.querySelectorAll('.tc-name, .td-v2-stat-label, .ce-upload-text, .ce-row label')].filter((e) => e.getClientRects().length && !e.children.length);
    return { overflowX: document.documentElement.scrollWidth > innerWidth, wrapped: leaf.filter((e) => lines(e) > 1).map((e) => e.textContent), spill: leaf.filter((e) => e.classList.contains('ce-upload-text') && e.scrollWidth > e.parentElement.clientWidth).map((e) => e.textContent) };
  });
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  await ctx.close();
}
await Promise.all(Array.from({ length: 6 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await shoot(j); }));
const bad = Object.entries(report).filter(([, r]) => r.overflowX || r.wrapped.length || r.spill.length);
console.log(JSON.stringify({ shots: Object.keys(report).length, bad, errors: errors.slice(0, 10), blocked: [...blocked] }, null, 1));
await browser.close();
