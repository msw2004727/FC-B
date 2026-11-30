#!/usr/bin/env node
// 送出中轉圈截圖（站長 11-30「俱樂部與賽事全補」）：俱樂部與賽事代表性按鈕的送出中狀態，390 淺色＋1280 深色；非 localhost 請求一律攔截。
// 賽事畫面由腳本點正式按鈕進入送出中（假動作永遠不結束）；轉圈動畫不關（拍到轉動中的一格）。
// 用法：先 node node_modules/vite/bin/vite.js --config dev-harness/vite.spinner-sweep.config.ts --port <空埠> --strictPort
//       再 node dev-harness/spinner-sweep-shots.mjs <輸出資料夾> http://localhost:<埠> [screen,...]
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2] || 'spinner-sweep-shots');
const BASE = process.argv[3] || 'http://localhost:5299';
const ONLY = process.argv[4] ? process.argv[4].split(',') : null;
const COMBOS = [[390, 844, 'light'], [1280, 800, 'dark']];

/** 每個畫面：進入送出中的步驟、要量的按鈕、截圖範圍。 */
const SCREENS = {
  'club-header': {
    busy: ['[data-td-v2-action="leave"]', '[data-td-v2-action="edit-cover"]'],
    shot: '.td-v2-shell',
  },
  'club-kick': {
    steps: async (page) => {
      await page.getByRole('button', { name: '成員管理' }).click();
      await page.locator('.td-member-remove-btn').first().click();
      await page.locator('.app-confirm-ok').click();
    },
    busy: ['.td-member-remove-btn[aria-busy="true"]'],
    shot: '#team-members-section',
  },
  'club-note': { busy: ['#team-member-note-modal .app-confirm-ok'], shot: '#team-member-note-modal .app-confirm-box' },
  'club-delete': { busy: ['.td-settings-delete-btn'], shot: '.td-settings-delete-btn', pad: 120 },
  'club-manage': { busy: ['.team-pin-btn[aria-busy="true"]'], shot: '#team-manage-list' },
  'cp-approve': {
    steps: async (page) => { await page.getByRole('button', { name: '核准' }).first().click(); },
    busy: ['.cph-decide button[aria-busy="true"]'],
    shot: '.cps-stack',
  },
  'cp-paid': {
    steps: async (page) => { await page.getByRole('switch', { name: '標示已繳費' }).nth(1).click(); },
    busy: ['[role="switch"][aria-busy="true"]'],
    shot: '.cps-stack',
  },
  'cp-lock': {
    steps: async (page) => {
      await page.getByRole('button', { name: '鎖定全部名單' }).click();
      await page.locator('.app-confirm-ok').click();
    },
    busy: ['.cph-end button[aria-busy="true"]'],
    shot: '.cph-end',
    pad: 160,
  },
  'cp-remove': {
    steps: async (page) => {
      await page.locator('[data-roster-row] .cps-iconbtn[aria-label^="移除"]').first().click();
      await page.locator('.app-confirm-ok').click();
    },
    busy: ['[data-roster-row] .cps-iconbtn[aria-busy="true"]'],
    shot: '.cps-list',
  },
  'cp-confirm': {
    steps: async (page) => { await page.getByRole('button', { name: '確認名單' }).click(); },
    busy: ['.cp3-roster-act button[aria-busy="true"]'],
    shot: '.cp3-roster-act',
    pad: 120,
  },
  'cp-unconfirm': {
    steps: async (page) => {
      await page.getByRole('button', { name: '名單取消確認' }).click();
      await page.locator('.app-confirm-ok').click();
    },
    busy: ['.cp3-roster-act button[aria-busy="true"]'],
    shot: '.cp3-roster-act',
    pad: 120,
  },
  'cp-match': {
    steps: async (page) => { await page.getByRole('button', { name: '確認', exact: true }).first().click(); },
    busy: ['button[aria-busy="true"]'],
    shot: 'button[aria-busy="true"]',
    pad: 160,
  },
  'cp-notice': {
    steps: async (page) => {
      await page.locator('.cpm-ann .cps-iconbtn').first().click();
      await page.locator('.app-confirm-ok').click();
    },
    busy: ['.cpm-ann .cps-iconbtn[aria-busy="true"]'],
    shot: '.cpm-ann',
  },
};

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
await mkdir(OUT, { recursive: true });
const report = { shots: [], consoleErrors: [], blocked: [], failures: [] };
for (const [name, spec] of Object.entries(SCREENS)) {
  if (ONLY && !ONLY.includes(name)) continue;
  for (const [w, h, theme] of COMBOS) {
    const tag = `${name}-${w}-${theme}`;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme });
    const page = await ctx.newPage();
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('data:')) return route.continue();
      const u = new URL(url);
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return route.continue();
      report.blocked.push(`${tag}: ${u.origin}`);
      return route.abort();
    });
    page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`${tag}: ${m.text()}`); });
    page.on('pageerror', (e) => report.consoleErrors.push(`${tag}: ${e.message}`));
    try {
      await page.goto(`${BASE}/dev-harness/spinner-sweep.html?screen=${name}&theme=${theme}`);
      await page.waitForFunction(() => window.__SS_READY === true || typeof window.__SS_ERROR === 'string', null, { timeout: 30000 });
      const err = await page.evaluate(() => window.__SS_ERROR ?? null);
      if (err) throw new Error(err);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      if (spec.steps) await spec.steps(page);
      for (const sel of spec.busy) await page.locator(sel).first().waitFor({ state: 'visible', timeout: 8000 });
      await page.waitForTimeout(350);
      const states = [];
      for (const sel of spec.busy) {
        states.push(await page.locator(sel).first().evaluate((el) => {
          const r = el.getBoundingClientRect();
          const sp = el.querySelector('.busy-spinner, .ui-button__spinner');
          return {
            text: (el.textContent ?? '').trim(),
            disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
            ariaBusy: el.getAttribute('aria-busy'),
            w: Math.round(r.width),
            h: Math.round(r.height),
            spinner: sp ? sp.className.baseVal ?? sp.className : null,
            spinnerAnim: sp ? getComputedStyle(sp).animationName : null,
          };
        }));
      }
      const file = join(OUT, `${tag}.png`);
      const target = page.locator(spec.shot).first();
      await target.scrollIntoViewIfNeeded();
      if (spec.pad) {
        const box = await target.boundingBox();
        const pad = spec.pad;
        await page.screenshot({
          path: file,
          clip: {
            x: Math.max(0, box.x - pad),
            y: Math.max(0, box.y - pad / 2),
            width: Math.min(w - Math.max(0, box.x - pad), box.width + pad * 2),
            height: box.height + pad,
          },
        });
      } else {
        await target.screenshot({ path: file });
      }
      report.shots.push({ tag, file, states });
    } catch (error) {
      report.failures.push(`${tag}: ${error instanceof Error ? error.message : String(error)}`);
      try { await page.screenshot({ path: join(OUT, `${tag}-FAIL.png`) }); } catch { /* 拍不到就算了 */ }
    }
    await ctx.close();
  }
}
await browser.close();
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ shots: report.shots.length, failures: report.failures.length, consoleErrors: report.consoleErrors.length, blocked: report.blocked.length }));
