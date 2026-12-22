// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');

// 條款第二批公告期（顧問 §3.2030）：現行頁加預告，新版全文放 *-next 頁；生效日那批換頁時一併移除本檔。
const EFFECTIVE = '2027 年 1 月 15 日';
const VERSION = '2027-01-15';

describe('條款新版預告', () => {
  it.each(['terms', 'privacy'])('%s：現行頁保留原版內容並連到新版全文', (name) => {
    const html = read(`${name}.html`);
    expect(html).toContain('<strong>新版預告</strong>');
    expect(html).toContain(`href="/${name}-next"`);
    expect(html).toContain(EFFECTIVE);
    expect(html).not.toContain(VERSION);
    expect(html).toContain(`<link rel="canonical" href="https://toosterx.com/${name}">`);
    expect(html).not.toContain('noindex');
  });

  it.each(['terms', 'privacy'])('%s-next：不收錄、標明生效日與版本、連回現行頁', (name) => {
    const html = read(`${name}-next.html`);
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toMatch(/rel="canonical"|property="og:|application\/ld\+json/);
    expect(html).toContain(`生效日：${EFFECTIVE}`);
    expect(html).toContain(`同意版本`);
    expect(html).toContain(VERSION);
    expect(html).not.toContain('2026-05-19');
    expect(html).toContain(`href="/${name}"`);
    for (const map of ['sitemap.xml', 'sitemap-static.xml', 'sitemap-events.xml']) expect(read(map)).not.toContain(`${name}-next`);
  });
});
