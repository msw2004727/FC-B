// 私訊改版截圖：node dev-harness/dm-redesign-shots.mjs <輸出資料夾> <http://127.0.0.1:5791> <before|after|v2>
// 無頭 chromium（--noerrdialogs），擋掉所有非 localhost／127.0.0.1 請求並記錄；量橫向溢出、被動斷行、畫面出現 UID、console error。
// 輸出 PNG 與 report-<mode>.json（WebP 由外部轉檔）。
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3] || 'http://127.0.0.1:5791';
const MODE = ['before', 'v2', 'v3'].includes(process.argv[4]) ? process.argv[4] : 'after';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const errors = [];
const blocked = [];
const report = { mode: MODE, shots: {} };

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
    const sel = [
      '.pm-dialog-peer-name', '.pm-dialog-peer-sub', '.pm-message-meta', '.pm-day span', '.pm-message-actions button',
      '.pm-dialog-hello strong', '.dm-tab', '.dm-row-name', '.dm-row-last', '.dm-row-time', '.dm-state span',
      '.pm-thread-name', '.pm-thread-preview', '.pm-thread-time',
      '.dm-state strong', '.dm-state-hint', '.pm-dialog-tag', '.pm-dialog-sub', '.pm-soc span', '.pmg-sender', '.pmg-system span',
      '.dm-row-count', '.dm-create-label', '.dm-create-go', '.pmp-name', '.pm-menu-reacts', '.pmg-action', '.pmg-badge', '.pm-reacts',
      '.pmg-sheet-head strong', '.pmg-leave', '.pm-role-tag', '.pmg-sender-name', '.pm-react-tray', '.pmp-empty',
    ].join(',');
    const lines = (el) => {
      const tops = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const r = document.createRange();
        r.selectNodeContents(n);
        for (const rect of r.getClientRects()) if (rect.height > 0 && !tops.some((t) => Math.abs(t - rect.top) < 4)) tops.push(rect.top);
      }
      return tops.length;
    };
    const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const wrapped = [...document.querySelectorAll(sel)].filter((el) => visible(el) && lines(el) > 1).map((el) => (el.textContent || '').trim().slice(0, 40));
    // 文字被截斷（…）的元素：只是記錄，單行截斷是設計。
    const ellipsized = [...document.querySelectorAll('.dm-row-last, .dm-row-name, .pm-dialog-peer-name, .pm-thread-preview, .pmg-sender-name, .pmp-name')]
      .filter((el) => visible(el) && el.scrollWidth > el.clientWidth + 1).map((el) => (el.textContent || '').trim().slice(0, 24));
    const uidShown = /U[0-9a-f]{32}/i.test(document.body.innerText);
    const dialog = document.querySelector('.pm-dialog');
    const dialogOverflow = dialog ? dialog.scrollWidth > dialog.clientWidth + 1 : null;
    const head = document.querySelector('.pm-dialog-header');
    const headOverflow = head ? [...head.children].some((c) => c.getBoundingClientRect().right > head.getBoundingClientRect().right + 1) : null;
    const tab = document.querySelector('.dm-dock-tab');
    const dockRect = tab ? (({ left, top }) => ({ left: Math.round(left), top: Math.round(top) }))(tab.getBoundingClientRect()) : null;
    return {
      overflowX: de.scrollWidth > de.clientWidth,
      dialogOverflowX: dialogOverflow,
      headerOverflow: headOverflow,
      dockRect,
      scrollY: Math.round(window.scrollY),
      wrapped,
      ellipsized,
      uidShown,
      nullText: /\bnull\b|undefined|NaN/.test(document.body.innerText),
    };
  });
}

const shots = [];
const VIEWS = [[390, 'light'], [390, 'dark'], [1280, 'light']];
if (MODE === 'v3') {
  const add = (name, q, extra = {}) => VIEWS.forEach(([w, theme]) => shots.push({ tag: `${name}-${w}-${theme}`, q, w, theme, ...extra }));
  add('dock', 'scene=dock');
  add('dock-closeup', 'scene=dock', { closeup: true });
  shots.push({ tag: 'dock-scrolled-390-light', q: 'scene=scroll', w: 390, theme: 'light', scrollTo: 700 });
  add('drawer-friends', 'scene=dock', { open: true, settle: 400 });
  add('drawer-following', 'scene=dock', { open: true, tab: 'following', settle: 400 });
  add('drawer-create', 'scene=dock', { open: true, tab: 'groups', wait: '[data-group-id]', create: true, settle: 400 });
  shots.push({ tag: 'drawer-create-search-390-light', q: 'scene=dock', w: 390, theme: 'light', open: true, tab: 'groups', wait: '[data-group-id]', create: true, search: 'ＢＥＴ', settle: 400 });
  add('chat-nonfriend', 'scene=chat', { settle: 1200 });
  add('group', 'scene=group', { wait: '.pmg-line', settle: 600 });
  shots.push({ tag: 'group-members-390-light', q: 'scene=group', w: 390, theme: 'light', wait: '.pmg-line', members: true });
  shots.push({ tag: 'group-members-390-dark', q: 'scene=group', w: 390, theme: 'dark', wait: '.pmg-line', members: true });
  shots.push({ tag: 'react-closed-390-light', q: 'scene=chat', w: 390, theme: 'light', settle: 1200 });
  shots.push({ tag: 'react-open-390-light', q: 'scene=chat', w: 390, theme: 'light', settle: 1200, face: 2 });
  shots.push({ tag: 'react-open-390-dark', q: 'scene=chat', w: 390, theme: 'dark', settle: 1200, face: 2 });
  shots.push({ tag: 'group-react-open-390-light', q: 'scene=group', w: 390, theme: 'light', wait: '.pmg-line', settle: 600, face: -2 });
  shots.push({ tag: 'own-menu-390-light', q: 'scene=chat', w: 390, theme: 'light', settle: 1200, tapOwn: true });
} else if (MODE === 'v2') {
  const add = (name, q, extra = {}) => VIEWS.forEach(([w, theme]) => shots.push({ tag: `${name}-${w}-${theme}`, q, w, theme, ...extra }));
  add('dock', 'scene=dock');
  add('drawer-friends', 'scene=dock', { open: true });
  add('drawer-friends-empty', 'scene=dock&graph=empty', { open: true, wait: '.dm-state' });
  add('drawer-following-empty', 'scene=dock&graph=empty', { open: true, wait: '.dm-state', tab: 'following' });
  add('drawer-groups', 'scene=dock', { open: true, tab: 'groups', wait: '[data-group-id]' });
  add('drawer-create', 'scene=dock', { open: true, tab: 'groups', wait: '[data-group-id]', create: true });
  add('chat-nonfriend', 'scene=chat', { settle: 1200 });
  add('group', 'scene=group', { wait: '.pmg-line', settle: 600 });
  add('menu-over-dock', 'scene=menu', { settle: 600 });
  shots.push({ tag: 'chat-menu-390-light', q: 'scene=chat', w: 390, theme: 'light', settle: 1200, tapPeer: true });
  shots.push({ tag: 'group-members-390-light', q: 'scene=group', w: 390, theme: 'light', wait: '.pmg-line', members: true });
} else {
for (const [w, theme] of VIEWS) shots.push({ tag: `dialog-${w}-${theme}`, scene: 'dialog', w, theme });
shots.push({ tag: 'inbox-pm-390-light', scene: 'inbox', w: 390, theme: 'light', pmTab: true });
}
if (MODE === 'after') {
  shots.push({ tag: 'inbox-pm-390-dark', scene: 'inbox', w: 390, theme: 'dark', pmTab: true });
  for (const [w, theme] of [[390, 'light'], [390, 'dark'], [1280, 'light']]) shots.push({ tag: `dock-${w}-${theme}`, scene: 'dock', w, theme });
  for (const [w, theme] of [[390, 'light'], [390, 'dark'], [1280, 'light']]) shots.push({ tag: `drawer-friends-${w}-${theme}`, scene: 'drawer', w, theme, open: true });
  for (const [w, theme] of [[390, 'light'], [390, 'dark']]) shots.push({ tag: `drawer-following-${w}-${theme}`, scene: 'drawer', w, theme, open: true, following: true });
  shots.push({ tag: 'dialog-actions-390-light', scene: 'dialog', w: 390, theme: 'light', tapOwn: true });
}

for (const s of shots) {
  const ctx = await browser.newContext({
    viewport: { width: s.w, height: s.w === 390 ? 844 : 800 },
    deviceScaleFactor: s.w === 390 ? 2 : 1,
    colorScheme: s.theme,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
  });
  await guard(ctx);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${s.tag}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${s.tag}: pageerror ${e.message}`));
  await page.goto(`${BASE}/dev-harness/dm-redesign.html?${s.q ?? `scene=${s.scene}`}&theme=${s.theme}`);
  await page.waitForFunction(() => window.__CPS_READY === true || !!window.__CPS_ERROR, null, { timeout: 60000 });
  const err = await page.evaluate(() => window.__CPS_ERROR);
  if (err) errors.push(`${s.tag}: harness ${err}`);
  if (s.pmTab) {
    await page.click('[data-msgtype="pm-conversation"]');
    await page.waitForTimeout(300);
  }
  if (s.open) {
    await page.click('.dm-dock-tab');
    await page.waitForSelector(MODE === 'after' ? '.dm-row' : '.dm-row, .dm-state', { timeout: 15000 });
    if (s.following) await page.click('.dm-tab:nth-child(2)');
    if (s.tab) await page.click(`.dm-tab[data-tab="${s.tab}"]`);
    if (s.wait) await page.waitForSelector(s.wait, { timeout: 15000 });
    if (s.create) {
      await page.click('.dm-new');
      await page.fill('.dm-create-name', '週末登山');
      await page.waitForSelector('.pmp-row', { timeout: 15000 });
      const rows = await page.$$('.pmp-row');
      for (const i of [0, 2]) if (rows[i]) await rows[i].click();
      if (s.search) await page.fill('.pmp-search-input', s.search);
      await page.locator(s.search ? '.pmp-search-input' : '.dm-create-name').blur();
    }
    await page.waitForTimeout(450);
  } else if (s.wait) {
    await page.waitForSelector(s.wait, { timeout: 15000 });
  }
  if (s.settle) await page.waitForTimeout(s.settle);
  if (s.tapPeer) {
    const bubbles = await page.$$('.pm-message.is-peer .pm-message-bubble[role="button"]');
    await bubbles[bubbles.length - 1].click();
    await page.waitForTimeout(250);
  }
  if (s.scrollTo) {
    report.shots[`${s.tag}-before`] = await measure(page);
    await page.evaluate((y) => window.scrollTo(0, y), s.scrollTo);
    await page.waitForTimeout(300);
  }
  if (s.face !== undefined) {
    const faces = await page.$$('.pm-react-face');
    const face = faces[s.face < 0 ? faces.length + s.face : s.face];
    await face.scrollIntoViewIfNeeded();
    await face.click();
    await page.waitForTimeout(300);
  }
  if (s.members) {
    await page.click('.pm-dialog-search-toggle');
    await page.waitForSelector('.pmg-member');
    await page.waitForTimeout(300);
  }
  if (s.tapOwn) {
    const own = await page.$$('.pm-message.is-own .pm-message-bubble[role="button"]');
    await own[own.length - 1].click();
    await page.waitForTimeout(200);
  }
  if (s.scene === 'dialog') await page.waitForTimeout(500);
  await page.mouse.move(1, 1);
  await page.waitForTimeout(150);
  report.shots[s.tag] = await measure(page);
  let clip;
  if (s.closeup) {
    const r = await page.locator('.dm-dock-tab').boundingBox();
    clip = { x: 0, y: Math.max(0, r.y - 36), width: 150, height: r.height + 72 };
  }
  await page.screenshot({ path: join(OUT, `${MODE}-${s.tag}.png`), ...(clip ? { clip } : {}) });
  await ctx.close();
}

report.consoleErrors = errors;
report.blockedRequests = blocked.length;
report.blockedSample = [...new Set(blocked.map((u) => new URL(u).hostname))];
await writeFile(join(OUT, `report-${MODE}.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ errors: errors.length, blocked: blocked.length }, null, 0));
await browser.close();
