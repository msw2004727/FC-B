#!/usr/bin/env node
// back-nav 卡實走（顧問 §3.1655 第 5 項）：無頭 Chromium＋dev harness 假資料，記錄每一步的網址與 history.length。
// 用法：node dev-harness/cp-back-nav-walk.mjs [base，預設 http://localhost:5197]
import { chromium } from '@playwright/test';

const BASE = process.argv[2] || 'http://localhost:5197';
const LINE_UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 Line/14.20.0';

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const out = [];

async function walk(name, ua, startPath, as, steps) {
  const context = await browser.newContext(ua ? { userAgent: ua } : {});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  const log = [];
  const snap = async (label) => {
    await page.waitForTimeout(500);
    const s = await page.evaluate(() => ({ path: location.pathname, len: history.length, idx: history.state?.__fcbIdx ?? null, root: history.state?.__fcbRoot === true, sentinel: history.state?.sentinel === true }));
    log.push(`${label} → ${s.path} len=${s.len} idx=${s.idx}${s.root ? ' root' : ''}${s.sentinel ? ' sentinel' : ''}`);
  };
  await page.goto(`${BASE}/dev-harness/cp-back-nav.html?start=${encodeURIComponent(startPath)}&as=${as}`);
  await page.waitForFunction(() => window.__CPS_READY === true);
  await snap('開站');
  for (const [label, act] of steps) {
    await act(page);
    await snap(label);
  }
  out.push(`## ${name}${ua ? '（LINE UA，有哨兵）' : '（一般瀏覽器）'}`, ...log.map((l) => `- ${l}`), errors.length ? `- 頁面錯誤：${errors.join(' | ')}` : '- 頁面錯誤：無', '');
  await context.close();
}

const click = (name) => async (page) => { await page.getByRole('button', { name, exact: true }).first().click(); };
const home = async (page) => { await page.locator('.cps-home').first().click(); };
const back = async (page) => { await page.locator('.cps-top .cps-iconbtn').first().click(); };
const browserBack = async (page) => { await page.goBack({ waitUntil: 'commit' }).catch(() => undefined); };

for (const ua of [null, LINE_UA]) {
  await walk('一、詳情 → 人員 → 指派 → 儲存 → 房子鈕', ua, '/competitions/cup', 'host', [
    ['點「人員」', click('人員')],
    ['點「指派工作人員」', click('指派工作人員')],
    ['勾第一場', async (page) => { const box = page.getByRole('checkbox').first(); if (!(await box.isChecked())) await box.check(); }],
    ['點「儲存」（應退回人員頁）', click('儲存')],
    ['點房子鈕', home],
    ['瀏覽器返回', browserBack],
  ]);
  await walk('二、分享連結直開子頁 → 房子鈕', ua, '/competitions/cup/staff/assign', 'host', [
    ['點房子鈕', home],
    ['瀏覽器返回', browserBack],
  ]);
  await walk('三、詳情 → 我的場次 → 記分頁 → 返回', ua, '/competitions/cup', 'scorer', [
    ['點「我的場次」', click('我的場次')],
    ['點「進入記分」', click('進入記分')],
    ['點記分頁「回我的場次」', click('回我的場次')],
    ['我的場次「<」', back],
    ['瀏覽器返回', browserBack],
  ]);
}

await browser.close();
console.log(out.join('\n'));
