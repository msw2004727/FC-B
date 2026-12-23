// 7 語系鍵一致、值非空、插值參數一致、沒有手動斷行。
import { describe, expect, it } from 'vitest';

import { LOCALES } from '@/i18n/locales';

import { USAGE_STRINGS } from './usage-strings';

const params = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe('usage-strings', () => {
  it.each([...LOCALES])('%s', (locale) => {
    const base = USAGE_STRINGS['zh-TW'];
    const dict = USAGE_STRINGS[locale];
    expect(Object.keys(dict).sort()).toEqual(Object.keys(base).sort());
    for (const [key, value] of Object.entries(dict)) {
      expect(value.trim(), key).not.toBe('');
      expect(value, key).not.toContain('\n');
      expect(params(value), key).toEqual(params(base[key as keyof typeof base]));
    }
  });
});
