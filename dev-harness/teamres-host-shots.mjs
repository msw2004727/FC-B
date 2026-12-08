import { chromium } from '@playwright/test';
const OUT = process.argv[2];
const b = await chromium.launch({ args: ['--noerrdialogs'] });
const errs = [];
for (const screen of ['list', 'modal']) for (const theme of ['light', 'dark']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: theme, locale: 'zh-TW' });
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (u.startsWith('data:')) return r.continue(); const h = new URL(u).hostname; return (h === 'localhost' || h === '127.0.0.1') ? r.continue() : r.abort(); });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errs.push(`${screen}-${theme}: ${m.text()}`); });
  p.on('pageerror', (e) => errs.push(`${screen}-${theme}: ${e.message}`));
  await p.goto(`http://localhost:5747/dev-harness/teamres-host.html?screen=${screen}&theme=${theme}`);
  await p.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 25000 });
  await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(300);
  const info = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    rows: [...document.querySelectorAll('.evd-teamres-host-row')].map((r) => Math.round(r.getBoundingClientRect().height)) }));
  console.log(screen, theme, JSON.stringify(info));
  const card = await p.$('.evd-teamres-host');
  if (screen === 'list' && card) { await card.scrollIntoViewIfNeeded(); }
  await p.screenshot({ path: `${OUT}/${screen}-${theme}.png` });
  await ctx.close();
}
console.log('errors', JSON.stringify(errs));
await b.close();
