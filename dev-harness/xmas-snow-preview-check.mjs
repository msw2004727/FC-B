#!/usr/bin/env node
// 檢查 preview.html 內嵌 demo 能播放（不連網）：開檔、30 倍速等到雪人、截 demo 區、記錄 console 錯誤與外部請求。
// 用法：node dev-harness/xmas-snow-preview-check.mjs <preview.html> <輸出 png 前綴>
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const ctx = await browser.newContext({ viewport: { width: 1100, height: 950 }, deviceScaleFactor: 1 });
const ext = [];
const errs = [];
await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(file|data|blob):/.test(u)) return r.continue(); ext.push(u); return r.abort(); });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(pathToFileURL(process.argv[2]).href);
await page.click('[data-k="30"]');
await page.waitForTimeout(3000);
const mid = await page.textContent('#stat');
await page.locator('#phone').screenshot({ path: `${process.argv[3]}-mid.png` });
await page.waitForTimeout(4000);
await page.click('[data-t="dark"]');
await page.waitForTimeout(5500);
const end = await page.textContent('#stat');
const sm = await page.evaluate(() => getComputedStyle(document.querySelector('#phone .xd-sm')).opacity);
await page.locator('#phone').screenshot({ path: `${process.argv[3]}-end.png` });
console.log(JSON.stringify({ mid, end, sm, errs, ext }));
await browser.close();
