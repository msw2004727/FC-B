import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/i18n/i18n', () => ({
  getCurrentLocale: () => 'zh-TW',
  useT: () => (key: string) => key,
}));

import { makeModerationT } from './moderation-i18n';

const LOCALES = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko', 'th', 'vi'] as const;
const dir = resolve(dirname(fileURLToPath(import.meta.url)), 'locales-lazy');

function readDict(locale: string): Record<string, string> {
  return JSON.parse(readFileSync(resolve(dir, `${locale}.json`), 'utf8')) as Record<string, string>;
}

const dicts = Object.fromEntries(LOCALES.map((l) => [l, readDict(l)])) as Record<(typeof LOCALES)[number], Record<string, string>>;

describe('moderation locales-lazy', () => {
  it('7 檔 key 完全一致且順序一致', () => {
    const base = Object.keys(dicts['zh-TW']);
    for (const l of LOCALES) {
      expect(Object.keys(dicts[l])).toEqual(base);
    }
  });

  it('每檔每個值非空', () => {
    for (const l of LOCALES) {
      for (const v of Object.values(dicts[l])) {
        expect(v.length).toBeGreaterThan(0);
      }
    }
  });

  it('{name} 與 {n} 佔位在 7 檔一致', () => {
    for (const l of LOCALES) {
      for (const [k, v] of Object.entries(dicts[l])) {
        const base = dicts['zh-TW'][k] ?? '';
        expect(v.includes('{name}')).toBe(base.includes('{name}'));
        expect(v.includes('{n}')).toBe(base.includes('{n}'));
      }
    }
  });

  it('zh-TW 的 reason.* 共 7 個', () => {
    const keys = Object.keys(dicts['zh-TW']).filter((k) => k.startsWith('reason.'));
    expect(keys).toHaveLength(7);
    expect(new Set(keys)).toEqual(
      new Set([
        'reason.harassment',
        'reason.spam',
        'reason.fake',
        'reason.inappropriate',
        'reason.impersonation',
        'reason.privacy',
        'reason.other',
      ]),
    );
  });

  it('「⋯」按鈕的 more 是「更多操作」的意思，不用只表示「其他」或「新增」的單字', () => {
    expect(dicts.ja.more).toBe('その他の操作');
    expect(dicts.en.more).toBe('More options');
    expect(dicts.vi.more).toBe('Tùy chọn khác');
    expect(dicts.th.more).toBe('ตัวเลือกเพิ่มเติม');
  });

  it('makeModerationT 代入參數', () => {
    const t = makeModerationT(dicts['zh-TW']);
    expect(t('blockName', { name: '小明' })).toBe('封鎖小明');
    expect(t('foldedMsgs', { n: 3 })).toBe('已封鎖使用者的訊息（3）');
    expect(t('blockName')).toBe('封鎖{name}');
    expect(t('missing.key')).toBe('missing.key');
  });
});
