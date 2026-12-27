// @vitest-environment node
// 雙平台下載短網址（public/_redirects，由 Cloudflare Pages 直接轉）。實際轉址用 wrangler pages dev 測，這裡守檔案內容。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const redirects = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8');
const routes = JSON.parse(readFileSync(new URL('../public/_routes.json', import.meta.url), 'utf8'));
const rules = redirects.split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(' '));

describe('下載短網址', () => {
  it.each([
    [['ios', 'iOS', 'Ios', 'IOS'], 'https://apps.apple.com/tw/app/id6850936065'],
    [['android', 'Android', 'ANDROID'], 'https://play.google.com/store/apps/details?id=com.toosterx.app'],
  ])('%s：有沒有結尾斜線都用 302 轉到商店', (names, store) => {
    const paths = names.flatMap((name) => [`/${name}`, `/${name}/`]);
    expect(rules.filter(([, to]) => to === store)).toEqual(paths.map((path) => [path, store, '302']));
  });

  it('只有這 14 條，沒有萬用規則；路徑不經 _worker.js（經過就不會套用 _redirects）', () => {
    expect(rules).toHaveLength(14);
    expect(rules.some(([from]) => /[*:]/.test(from))).toBe(false);
    expect(routes.include.filter((route) => !/^\/(event|team)-share(\/\*)?$/.test(route))).toEqual([]);
  });
});
