#!/usr/bin/env node
// 補充規則代測（實機未測時的無頭模擬）：主辦新增文字（小標、粗體、斜體、字色、清單、連結、emoji、@俱樂部）→ 存檔 →
// 上傳 PDF → 刪除 → 再上傳 → 觀眾開啟。對 cp-rules-text harness 的 flow／flowview；非本機請求一律擋下並記錄。
// 用法：node dev-harness/cp-rules-text-flow.mjs <輸出資料夾> <base url> <pdf1> <pdf2>
import { chromium, webkit, devices } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';

const OUT = resolve(process.argv[2] || 'cp-rules-text-flow');
const BASE = process.argv[3] || 'http://localhost:5391';
const PDF1 = process.argv[4];
const PDF2 = process.argv[5];
await mkdir(OUT, { recursive: true });

const LINE_UA = `${devices['iPhone 13'].userAgent} Line/14.20.0 LIFF`;
const RUNS = [
  { tag: 'webkit-iphone13', engine: webkit, device: devices['iPhone 13'] },
  { tag: 'webkit-iphone13-line', engine: webkit, device: { ...devices['iPhone 13'], userAgent: LINE_UA } },
  { tag: 'chromium-pixel7', engine: chromium, device: devices['Pixel 7'] },
];
const EMOJI = '⚽🏆👍🏽👨‍👩‍👧';
const results = [];

async function selectBlock(page, index) {
  await page.evaluate((i) => {
    const area = document.querySelector('[data-cp-rules-text-editor] [contenteditable]');
    const block = area.children[i];
    const range = document.createRange();
    range.selectNodeContents(block);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }, index);
}

for (const run of RUNS) {
  const r = { tag: run.tag, steps: [], consoleErrors: [], blocked: [], openedUrls: [], overflow: [] };
  const browser = await run.engine.launch(run.engine === chromium ? { args: ['--noerrdialogs'] } : {});
  const ctx = await browser.newContext({ ...run.device });
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (['localhost', '127.0.0.1'].includes(u.hostname) || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    r.blocked.push(u.href);
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') r.consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => r.consoleErrors.push(e.message));
  await page.addInitScript(() => {
    window.__opened = [];
    const orig = window.open;
    window.open = (url, ...rest) => { window.__opened.push(String(url)); return orig ? null : null; };
  });
  const step = async (name, fn) => {
    try { await fn(); r.steps.push({ name, ok: true }); }
    catch (err) { r.steps.push({ name, ok: false, error: String(err && err.message || err).split('\n')[0] }); }
  };
  const shot = (name) => page.screenshot({ path: join(OUT, `${run.tag}-${name}.png`) });
  const overflow = async (name) => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 0) r.overflow.push(`${name}: ${over}`);
  };

  await page.goto(`${BASE}/dev-harness/cp-rules-text.html?screen=flow`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 20000 });

  const editor = page.locator('[data-cp-rules-text-editor] [contenteditable]');
  const tool = (name) => page.locator('[data-cp-rules-text-editor] [role="toolbar"]').getByRole('button', { name, exact: true });

  await step('主辦開新增', async () => {
    await page.getByRole('button', { name: '新增補充規則' }).click();
    await editor.waitFor({ timeout: 10000 });
    await page.waitForTimeout(200);
  });
  await step('小標', async () => {
    await editor.click();
    await page.keyboard.type('報到與裝備');
    await selectBlock(page, 0);
    await tool('字級').click();
    await page.getByRole('button', { name: '小標', exact: true }).click();
  });
  await step('粗體＋emoji', async () => {
    await editor.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('每場開賽前 ');
    await tool('粗體').click();
    await page.keyboard.type('30 分鐘');
    await tool('粗體').click();
    await page.keyboard.type(` 報到 ${EMOJI}`);
  });
  await step('字色紅', async () => {
    await page.keyboard.press('Enter');
    await page.keyboard.type('鞋釘限碎釘');
    await selectBlock(page, 2);
    await tool('字色與底色').click();
    await page.getByRole('button', { name: '字色：紅' }).click();
    await page.evaluate(() => {
      const area = document.querySelector('[data-cp-rules-text-editor] [contenteditable]');
      const range = document.createRange();
      range.selectNodeContents(area.children[2]);
      range.collapse(false);
      const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    });
  });
  await step('清單', async () => {
    await page.keyboard.press('Enter');
    await tool('清單').click();
    await page.keyboard.type('護脛');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
  });
  await step('連結', async () => {
    await page.keyboard.type('地圖：');
    await tool('連結').click();
    await page.getByLabel('網址', { exact: true }).fill('https://maps.google.com/?q=park');
    await page.getByLabel('顯示文字', { exact: true }).fill('場地地圖');
    await page.getByRole('button', { name: '插入' }).click();
  });
  await step('@俱樂部', async () => {
    await editor.press('End');
    await page.keyboard.type(' 主辦 @藍');
    await page.getByRole('option', { name: /藍鯨足球俱樂部/ }).click({ timeout: 5000 });
  });
  await step('斜體', async () => {
    await page.keyboard.type(' ');
    await tool('斜體').click();
    await page.keyboard.type('雨天備案');
    await tool('斜體').click();
  });
  await shot('1-editing');
  await overflow('editing');
  await step('存檔', async () => {
    await page.getByRole('button', { name: '儲存', exact: true }).click();
    await page.locator('[data-cp-rules-text]').waitFor({ timeout: 8000 });
  });
  await step('存檔內容檢查', async () => {
    const doc = await page.evaluate(() => window.__FLOW_LAST);
    const json = JSON.stringify(doc);
    const need = [
      ['小標', doc.blocks.some((b) => b.k === 'h')],
      ['粗體', json.includes('"b":1')],
      ['斜體', json.includes('"i":1')],
      ['字色紅', json.includes('"c":"red"')],
      ['清單', doc.blocks.some((b) => b.k === 'li')],
      ['連結', json.includes('https://maps.google.com/?q=park')],
      ['@俱樂部', json.includes('"club":"tm_blue"')],
      ['emoji', json.includes(EMOJI)],
    ];
    const miss = need.filter(([, ok]) => !ok).map(([k]) => k);
    const text = await page.locator('[data-cp-rules-text]').innerText();
    if (!text.includes(EMOJI)) miss.push('畫面 emoji');
    if (!text.includes('@藍鯨足球俱樂部')) miss.push('畫面俱樂部');
    if (miss.length) throw new Error(`缺：${miss.join('、')}｜${json}`);
  });
  await shot('2-saved');
  await overflow('saved');

  await step('上傳 PDF', async () => {
    await page.getByRole('button', { name: '編輯補充規則' }).click();
    await editor.waitFor({ timeout: 10000 });
    await page.locator('[data-cp-rules-text-editor] input[type="file"]').setInputFiles(PDF1);
    await page.getByText(basename(PDF1)).waitFor({ timeout: 8000 });
  });
  await shot('3-uploaded');
  await step('刪除 PDF', async () => {
    await page.getByRole('button', { name: `刪除 ${basename(PDF1)}` }).click();
    await page.getByText(basename(PDF1)).waitFor({ state: 'detached', timeout: 8000 });
  });
  await step('再上傳一份後離開編輯', async () => {
    await page.locator('[data-cp-rules-text-editor] input[type="file"]').setInputFiles(PDF2);
    await page.getByText(basename(PDF2)).waitFor({ timeout: 8000 });
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.locator('[data-cp-rules-text]').getByText(basename(PDF2)).waitFor({ timeout: 8000 });
  });

  await step('觀眾開啟', async () => {
    await page.goto(`${BASE}/dev-harness/cp-rules-text.html?screen=flowview`);
    await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 20000 });
    const card = page.locator('[data-cp-rules-text]');
    await card.waitFor({ timeout: 8000 });
    const text = await card.innerText();
    if (!text.includes(EMOJI) || !text.includes(basename(PDF2))) throw new Error('觀眾看不到內容或附件');
    if (await page.getByRole('button', { name: '編輯補充規則' }).count()) throw new Error('觀眾看得到編輯鈕');
  });
  await shot('4-viewer');
  await overflow('viewer');
  await step('觀眾點開啟 PDF', async () => {
    const before = r.blocked.length;
    await page.getByRole('button', { name: '開啟' }).first().click().catch(() => {});
    await page.waitForTimeout(800);
    const opened = await page.evaluate(() => window.__opened).catch(() => []);
    const urls = [...opened, ...r.blocked.slice(before)].filter((u) => u.includes('firebasestorage.googleapis.com'));
    r.openedUrls.push(...urls);
    if (!urls.some((u) => u.includes('/o/files%2Fcompetitions%2Fcup%2Fpf_') && u.includes('?alt=media'))) throw new Error(`沒有開正式檔網址：${JSON.stringify([...opened, ...r.blocked.slice(before)])}`);
  });
  await step('觀眾點俱樂部', async () => {
    await page.goto(`${BASE}/dev-harness/cp-rules-text.html?screen=flowview`).catch(() => {});
    await page.waitForFunction(() => window.__CPS_READY === true, null, { timeout: 20000 });
    await page.getByRole('button', { name: '@藍鯨足球俱樂部' }).click();
    await page.waitForTimeout(300);
    if (!page.url().includes('/teams/tm_blue')) throw new Error(`網址沒換：${page.url()}`);
  });

  results.push(r);
  await browser.close();
}
await writeFile(join(OUT, 'flow-report.json'), JSON.stringify(results, null, 2));
for (const r of results) {
  const bad = r.steps.filter((s) => !s.ok);
  console.log(`${r.tag}: ${r.steps.length - bad.length}/${r.steps.length} 過；console ${r.consoleErrors.length}；overflow ${r.overflow.length}；blocked ${r.blocked.length}`);
  for (const s of bad) console.log(`  ✗ ${s.name}：${s.error}`);
}
