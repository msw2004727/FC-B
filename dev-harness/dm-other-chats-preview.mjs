// 【已過時 2026-12-14】未讀改紅點後 .dm-row-badge 已移除，這支注入的數字徽章不再有樣式；新截圖用 dm-unread-sort-shots.mjs。
// 「其他對話」擺放位置預覽（只給站長選位置，不是正式實作）：在截圖台抽屜裡用既有列的 DOM 注入陌生人對話，
// 三種擺法 × 淺／深色，390×844，模擬資料，只連本機。node dev-harness/dm-other-chats-preview.mjs <輸出夾> <base>
import { chromium } from '@playwright/test';
import { join } from 'node:path';
const OUT = process.argv[2];
const BASE = process.argv[3] || 'http://127.0.0.1:5793';
const browser = await chromium.launch({ args: ['--noerrdialogs'] });

const inject = (variant) => {
  const STRANGERS = [
    { name: '王小華', last: '你好，請問週六晚上的場還有位子嗎？我和朋友兩個人', time: '10:12', unread: 1 },
    { name: 'Kevin Lin', last: '謝謝你上次幫忙，下次一起打', time: '昨天', unread: 0 },
  ];
  const list = document.querySelector('.dm-list');
  const lis = [...list.querySelectorAll(':scope > li')];
  lis.slice(4).forEach((li) => li.remove()); // 只留 4 位好友，讓新區塊在一屏內看得到
  const tmpl = lis.find((li) => !li.querySelector('.is-role')) || lis[0];
  const tag = () => {
    const s = document.createElement('span');
    s.textContent = '非好友';
    s.style.cssText = 'flex:none;font-size:11px;line-height:16px;padding:0 6px;border-radius:999px;background:rgba(148,163,184,.2);color:var(--color-text-secondary);margin-left:6px';
    return s;
  };
  const makeRow = (d) => {
    const li = tmpl.cloneNode(true);
    const btn = li.querySelector('button');
    btn.className = `dm-card dm-row${d.unread ? ' is-unread' : ''}`;
    btn.removeAttribute('data-peer-uid');
    li.querySelector('.ui-avatar__initial').textContent = d.name[0];
    li.querySelector('.dm-row-name').textContent = d.name;
    li.querySelector('.dm-row-name').after(tag());
    li.querySelector('.dm-row-time').textContent = d.time;
    li.querySelector('.dm-row-last').textContent = d.last;
    li.querySelector('.dm-row-badge')?.remove();
    if (d.unread) {
      const b = document.createElement('span');
      b.className = 'dm-row-badge';
      b.textContent = String(d.unread);
      li.querySelector('.dm-row-sub').appendChild(b);
    }
    return li;
  };
  const heading = (text, n) => {
    const li = document.createElement('li');
    li.style.cssText = 'list-style:none;display:flex;align-items:center;gap:6px;padding:14px 6px 4px;font-size:12px;font-weight:600;color:var(--color-text-secondary)';
    li.innerHTML = `<span>${text}</span><span style="font-weight:500;opacity:.8">${n}</span><span style="flex:1;height:1px;background:var(--color-border-subtle);margin-left:4px"></span>`;
    return li;
  };
  if (variant === 'bottom') {
    list.appendChild(heading('其他對話', STRANGERS.length));
    STRANGERS.forEach((d) => list.appendChild(makeRow(d)));
  } else if (variant === 'tab') {
    const tabs = document.querySelector('.dm-tabs');
    const first = tabs.querySelector('.dm-tab');
    tabs.querySelectorAll('.dm-tab').forEach((t) => t.classList.remove('is-active'));
    const t4 = first.cloneNode(true);
    t4.classList.add('is-active');
    t4.innerHTML = '其他<span class="dm-tab-n">2</span>';
    tabs.appendChild(t4);
    list.querySelectorAll(':scope > li').forEach((li) => li.remove());
    STRANGERS.forEach((d) => list.appendChild(makeRow(d)));
    const hint = document.createElement('li');
    hint.style.cssText = 'list-style:none;padding:14px 8px;font-size:12px;color:var(--color-text-secondary);text-align:center';
    hint.textContent = '不是好友、也沒有關注的人傳來的私訊';
    list.appendChild(hint);
  } else if (variant === 'top') {
    const li = tmpl.cloneNode(true);
    const btn = li.querySelector('button');
    btn.className = 'dm-card dm-row is-unread';
    btn.removeAttribute('data-peer-uid');
    const av = li.querySelector('.ui-avatar');
    av.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin:auto;display:block"><path d="M4 5h16v11H8l-4 4z"/></svg>';
    av.style.display = 'flex';
    li.querySelector('.dm-row-name').textContent = '其他對話';
    li.querySelector('.dm-row-time').textContent = '10:12';
    li.querySelector('.dm-row-last').textContent = '王小華：你好，請問週六晚上的場還有位子嗎？';
    li.querySelector('.dm-row-badge')?.remove();
    const b = document.createElement('span');
    b.className = 'dm-row-badge';
    b.textContent = '1';
    li.querySelector('.dm-row-sub').appendChild(b);
    const chev = document.createElement('span');
    chev.textContent = '2 位 ›';
    chev.style.cssText = 'flex:none;font-size:12px;color:var(--color-text-secondary);margin-left:6px';
    li.querySelector('.dm-row-time').after(chev);
    list.insertBefore(li, list.firstChild);
    list.insertBefore(heading('好友', 4), li.nextSibling);
  }
};

for (const variant of ['bottom', 'tab', 'top']) {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: theme });
    await ctx.route('**/*', (r) => {
      const u = r.request().url();
      if (u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
      const h = new URL(u).hostname;
      return h === 'localhost' || h === '127.0.0.1' ? r.continue() : r.abort();
    });
    await ctx.addInitScript(() => localStorage.setItem('tx_dm_dock_seen', '1'));
    const page = await ctx.newPage();
    await page.goto(`${BASE}/dev-harness/dm-redesign.html?scene=drawer&theme=${theme}`);
    await page.click('.dm-dock-tab');
    await page.waitForSelector('.dm-row', { timeout: 15000 });
    await page.waitForTimeout(500);
    await page.evaluate(inject, variant);
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(OUT, `other-${variant}-390-${theme}.png`) });
    await ctx.close();
  }
}
await browser.close();
console.log('done');
