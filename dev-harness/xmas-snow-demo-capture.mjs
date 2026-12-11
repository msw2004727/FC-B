#!/usr/bin/env node
// 降雪 demo 素材擷取（12-10）：390×844 淺／深各一張「不含裝飾」的底圖，加上裝飾 SVG 原樣 outerHTML 與定位量測。
// 用法：node dev-harness/xmas-snow-demo-capture.mjs <輸出資料夾> http://127.0.0.1:<埠>
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const OUT = resolve(process.argv[2]);
const BASE = process.argv[3];
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const meta = {};
for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce' });
  await ctx.route('**/*', (r) => (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(r.request().url()) ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  await page.goto(`${BASE}/dev-harness/xmas-deco.html?theme=${theme}&on=1&scene=home`);
  await page.waitForSelector('.xd-snow', { timeout: 30000 });
  await page.waitForTimeout(1200);
  const m = await page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const clean = (s) => {
      const el = document.querySelector(s).cloneNode(true);
      el.removeAttribute('style');
      el.classList.remove('xd-sm-on');
      return el.outerHTML;
    };
    return {
      topbarBottom: r('#top-bar').bottom,
      barTop: r('#bottom-tabs').top,
      xdTop: r('.xd-top').top,
      xdBumpBottom: window.innerHeight - r('.xd-bump').bottom,
      xdCornerBottom: window.innerHeight - r('.xd-corner').bottom,
      html: clean('.xd-top') + clean('.xd-corner') + clean('.xd-bump'),
    };
  });
  await page.addStyleTag({ content: '.xd{display:none!important}' });
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(OUT, `bg-${theme}.png`) });
  meta[theme] = m;
  await ctx.close();
}
await browser.close();
await writeFile(join(OUT, 'meta.json'), JSON.stringify(meta, null, 2));
console.log('ok', JSON.stringify({ ...meta.light, html: meta.light.html.length }));
