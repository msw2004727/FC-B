// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkNoticeDir, findUnfinished, NOTICE_PAGES } from './check-ios-notice-ready.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const current = read('public/ios-app-notice.html');
const archive = read('public/ios-app-notice-1.html');
const bodyOf = (html) => /<body>([\s\S]*)<\/body>/.exec(html)[1];
const LINK = '<a href="/ios-app-notice" style="padding:13px 0">iPhone App 補充說明</a>';

describe('iPhone App 補充說明頁', () => {
  it('現行頁與第 1 版存檔正文相同', () => {
    expect(bodyOf(archive)).toBe(bodyOf(current));
    expect(bodyOf(current)).toContain('<h1>iPhone App 補充說明</h1>');
    expect(bodyOf(current).match(/<h2>/g)).toHaveLength(11);
  });

  it.each([['ios-app-notice', current], ['ios-app-notice-1', archive]])('%s：沒有【】標記、內部代號與註解', (_name, html) => {
    expect(html).not.toMatch(/[【】]/);
    expect(html).not.toContain('<!--');
    const text = bodyOf(html).replace(/<[^>]*>/g, ' ');
    expect(text).not.toMatch(/(?<![A-Za-z0-9])[BCFLQSW][0-9]+[a-z]?(?![A-Za-z0-9])/);
    expect(text).not.toMatch(/送裁|待實機|不公開/);
  });

  it('現行頁可收錄並有固定網址；存檔頁不收錄', () => {
    expect(current).toContain('<link rel="canonical" href="https://toosterx.com/ios-app-notice">');
    expect(current).not.toContain('noindex');
    expect(archive).toContain('<meta name="robots" content="noindex">');
    expect(archive).not.toContain('rel="canonical"');
  });

  it('兩個網址（含 .html）每次向伺服器確認', () => {
    const config = read('vite.config.ts');
    const block = /\.\.\.\[('\/ios-app-notice'[^\]]*)\]\.flatMap\(\(path\) => \[([\s\S]*?)\]\),/.exec(config);
    for (const path of ['/ios-app-notice', '/ios-app-notice.html', '/ios-app-notice-1', '/ios-app-notice-1.html']) {
      expect(block[1]).toContain(`'${path}'`);
    }
    expect(block[2]).toContain("'  ! Cache-Control'");
    expect(block[2]).toContain("'  Cache-Control: no-cache'");
  });

  it.each(['privacy', 'privacy-next'])('%s：標題下第一段是補充說明連結，只出現一次', (name) => {
    const html = read(`public/${name}.html`);
    expect(html).toContain(`<h1>隱私權政策</h1>\n<p>使用 iPhone App 時，另請看「${LINK}」，內容包括 Apple 登入、手機通知、手機權限，以及存在手機上的資料。</p>\n`);
    expect(html.split('ios-app-notice')).toHaveLength(2);
  });

  it.each(['terms', 'terms-next'])('%s：第三條清單後有補充說明連結，只出現一次', (name) => {
    const html = read(`public/${name}.html`);
    const third = html.split('<h2>三、帳號與登入</h2>')[1].split('<h2>')[0];
    expect(third).toContain(`</ol>\n<p>iPhone App 的登入方式與刪除方式，見「${LINK}」。</p>\n`);
    expect(html.split('ios-app-notice')).toHaveLength(2);
  });
});

describe('上線前檢查', () => {
  it('抓得到日期佔位與標記', () => {
    expect(findUnfinished('最後更新：__DATE__')).toEqual(['__DATE__']);
    expect(findUnfinished('通知【待 B1】')).toEqual(['【待 B1】']);
    expect(findUnfinished('最後更新：2027 年 1 月 2 日')).toEqual([]);
  });

  it('兩頁都乾淨才通過，缺檔視為失敗', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ios-notice-'));
    try {
      expect(checkNoticeDir(dir)).toHaveLength(2);
      for (const name of NOTICE_PAGES) writeFileSync(join(dir, name), '<p>2027 年 1 月 2 日</p>');
      expect(checkNoticeDir(dir)).toEqual([]);
      writeFileSync(join(dir, NOTICE_PAGES[1]), '<p>__DATE__</p>');
      expect(checkNoticeDir(dir)).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
