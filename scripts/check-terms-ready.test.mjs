// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PAGES, checkDates, checkPage, checkTerms } from './check-terms-ready.mjs';

// 只用假頁面與「佔位代入後」的內容：真實頁面還有佔位時，這支測試不會因此變紅。
const page = (body) => `<!DOCTYPE html><html><head><style>\n  a { color: red; }\n  @media (x) { b { c: d; } }\n</style>
<script type="application/ld+json">
{ "@type": "ListItem", "item": { "name": "ToosterX" } }
</script></head><body>${body}</body></html>`;
const next = (launch, eff = '2027 年 1 月 15 日') => page(`<p>最後更新日期：${launch}（生效日：${eff}）</p>`);
const pagesAt = (launch) => ({
  'terms.html': page('<p>ok</p>'),
  'terms-next.html': next(launch),
  'privacy.html': page('<p>ok</p>'),
  'privacy-next.html': next(launch),
  'account-deletion.html': page('<p>ok</p>'),
  'support.html': page('<p>ok</p>'),
});

describe('check-terms-ready：佔位與 1/31', () => {
  it('CSS 與 JSON-LD 的大括號不誤判', () => {
    expect(checkPage('a', page('<p>正文</p>'))).toEqual([]);
  });

  it.each([
    ['正文佔位', page('<p>日期：{上線日}</p>')],
    ['其他佔位', page('<p>{生效日}</p>')],
    ['全形大括號', page('<p>｛上線日｝</p>')],
    ['HTML 實體', page('<p>&#123;上線日&#125;</p>')],
    ['只剩半邊', page('<p>上線日}</p>')],
    ['屬性裡的佔位', page('<a href="/x?d={date}">x</a>')],
    ['JSON-LD 字串裡的佔位', '<script type="application/ld+json">{"name":"{上線日}"}</script>'],
  ])('%s 要失敗', (_, html) => {
    expect(checkPage('a', html).join()).toContain('大括號佔位');
  });

  it.each(['1 月 31 日', '1月31日', '01 月 31 日', '2027/1/31', '1／31', '<strong>1</strong> 月 31 日'])('「%s」要失敗', (text) => {
    expect(checkPage('a', page(`<p>${text}</p>`))).not.toEqual([]);
  });

  it('11 月 31、1/310 這類不算', () => {
    expect(checkPage('a', page('<p>11 月 31 日、11/31、1/310</p>'))).toEqual([]);
  });

  it('現行政策頁與刪除說明頁把 {上線日} 代掉後，沒有 CSS／JSON-LD 誤判', () => {
    for (const name of PAGES) {
      if (name === 'support.html' && !existsSync(new URL(`../public/${name}`, import.meta.url))) continue;
      const html = readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8').replaceAll('{上線日}', '2026 年 12 月 25 日');
      expect(checkPage(name, html)).toEqual([]);
    }
  });
});

describe('check-terms-ready：日期', () => {
  it('滿 15 天通過', () => {
    expect(checkTerms(pagesAt('2026 年 12 月 31 日'), '2026-12-31')).toEqual([]);
  });

  it('不足 15 天失敗', () => {
    expect(checkDates(pagesAt('2027 年 1 月 1 日'), '2027-01-01').join()).toContain('只有 14 天');
  });

  it('頁面日期與實際上線日不符失敗', () => {
    expect(checkDates(pagesAt('2026 年 12 月 25 日'), '2026-12-28').join()).toContain('不符');
  });

  it('日期仍是佔位失敗', () => {
    expect(checkDates(pagesAt('{上線日}'), '2026-12-25').join()).toContain('讀不到');
  });

  it('指令列：通過回 0、有佔位回 1', () => {
    const root = mkdtempSync(join(tmpdir(), 'terms-ready-'));
    const script = fileURLToPath(new URL('./check-terms-ready.mjs', import.meta.url));
    const run = (pages) => {
      for (const [name, html] of Object.entries(pages)) writeFileSync(join(root, 'public', name), html);
      return spawnSync(process.execPath, [script, '--root', root, '--launch', '2026-12-25']).status;
    };
    try {
      mkdirSync(join(root, 'public'));
      expect(run(pagesAt('2026 年 12 月 25 日'))).toBe(0);
      expect(run(pagesAt('{上線日}'))).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
