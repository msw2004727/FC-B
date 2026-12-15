import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const LOCALES = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko', 'th', 'vi'];
const EXPECTED_KEYS = ['demo.block', 'demo.unblock', 'demo.deleteComment'];

describe('review-login locales-lazy', () => {
  for (const locale of LOCALES) {
    it(`${locale} 有正確的三個 key、兩行格式，且首行與 demo.report 首行一致`, () => {
      const lazyUrl = resolve(here, 'locales-lazy', `${locale}.json`);
      const lazy = JSON.parse(readFileSync(lazyUrl, 'utf-8')) as Record<string, string>;
      expect(Object.keys(lazy).sort()).toEqual([...EXPECTED_KEYS].sort());

      const mainUrl = resolve(here, 'locales', `${locale}.json`);
      const main = JSON.parse(readFileSync(mainUrl, 'utf-8')) as Record<string, string>;
      const report = main['demo.report'] || '';
      const reportFirst = report.split('\n')[0];

      for (const key of EXPECTED_KEYS) {
        const value = lazy[key] ?? '';
        expect(typeof value).toBe('string');
        const lines = value.split('\n');
        expect(lines.length).toBe(2);
        expect(lines[0]).toBe(reportFirst);
      }
    });
  }
});
