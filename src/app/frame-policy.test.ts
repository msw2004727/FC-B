import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInAppHosts } from '@/features/banner-page/data/hosts';
// @ts-expect-error 純 JS 建置工具，無型別宣告
import { assertRuntimeConfigShape } from '../../scripts/force-update.mjs';

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), 'utf8');

describe('內嵌來源設定', () => {
  const config = read('vite.config.ts');

  it('frame-src 由 runtime-config 的清單產生，兩邊不會不同步', () => {
    expect(config).toContain("(runtimeConfig.inAppHosts ?? []).map((host) => `https://${host}`)");
    expect(config).toContain("frame-ancestors 'self'; frame-src ");
  });

  it('站內既有的內嵌來源都有列', () => {
    for (const source of [
      'https://www.youtube.com', 'https://www.youtube-nocookie.com', 'https://s.xbotgo.com', 'https://cloud.xbotgo.net',
      'https://fc-football-6c8dc.firebaseapp.com', 'https://liff-subwindow.line.me',
    ]) expect(config).toContain(`'${source}'`);
  });

  it('清單格式不對，建置就停', () => {
    const base = { swEnabled: true, minBuild: 0 };
    expect(() => assertRuntimeConfigShape({ ...base, inAppHosts: ['a.site.example'] })).not.toThrow();
    expect(parseInAppHosts(['a.site.example']).size).toBe(1);
    for (const bad of ['a.site.example', ['*.site.example'], ['https://a.site.example'], ['a.site.example/x'], ['a.example; script-src *'], ['toosterx.com'], ['x.pages.dev'], [1], null]) {
      expect(() => assertRuntimeConfigShape({ ...base, inAppHosts: bad }), JSON.stringify(bad)).toThrow('inAppHosts');
      // 前端讀清單用同一套規則。
      expect(parseInAppHosts(bad).size, JSON.stringify(bad)).toBe(0);
    }
  });
});
