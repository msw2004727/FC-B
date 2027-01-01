import { describe, expect, it } from 'vitest';

import zhTW from './locales/zh-TW.json';
import zhCN from './locales/zh-CN.json';
import en from './locales/en.json';
import ja from './locales/ja.json';
import ko from './locales/ko.json';
import th from './locales/th.json';
import vi from './locales/vi.json';

const dictionaries = {
  'zh-TW': zhTW,
  'zh-CN': zhCN,
  en,
  ja,
  ko,
  th,
  vi,
};

const expectedRootKeys = [
  'title',
  'back',
  'appPush',
  'fixed',
  'none',
  'save',
  'saving',
  'saved',
  'saveFailed',
  'noPermission',
  'loadError',
  'retry',
  'status',
  'group',
  'row',
];

const expectedStatusKeys = [
  'on',
  'off',
  'test',
  'limited',
  'unavailable',
];

const expectedGroupKeys = [
  'activity',
  'social',
  'admin',
];

const expectedRowKeys = [
  'signup',
  'waitlist',
  'cancelled',
  'changed',
  'relisted',
  'comment',
  'digest',
  'private',
  'friend',
  'club',
  'tournament',
  'targeted',
  'everyone',
];

function checkKeys(
  value: object,
  expected: readonly string[],
): void {
  expect(Object.keys(value).sort())
    .toStrictEqual([...expected].sort());
}

function checkText(value: unknown): void {
  if (typeof value === 'string') {
    expect(value.trim().length).toBeGreaterThan(0);
    expect(value).not.toMatch(/[\r\n]/);
    expect(value).not.toContain('admin-notif.');
    return;
  }

  expect(value).not.toBeNull();
  expect(typeof value).toBe('object');
  expect(Array.isArray(value)).toBe(false);

  for (const entry of Object.values(
    value as Record<string, unknown>,
  )) {
    checkText(entry);
  }
}

describe('推播通知設定字典', () => {
  it('包含指定的七種語言', () => {
    expect(Object.keys(dictionaries)).toStrictEqual([
      'zh-TW',
      'zh-CN',
      'en',
      'ja',
      'ko',
      'th',
      'vi',
    ]);
  });

  it.each(Object.entries(dictionaries))(
    '%s 使用完整的新鍵名且沒有遺留舊鍵',
    (_locale, dictionary) => {
      checkKeys(dictionary, expectedRootKeys);
      checkKeys(dictionary.status, expectedStatusKeys);
      checkKeys(dictionary.group, expectedGroupKeys);
      checkKeys(dictionary.row, expectedRowKeys);
    },
  );

  it.each(Object.entries(dictionaries))(
    '%s 每個翻譯都有內容且沒有手動換行',
    (_locale, dictionary) => {
      checkText(dictionary);
    },
  );

  it('繁體中文狀態與指定文字完全一致', () => {
    expect(zhTW.appPush).toBe('App 推播');

    expect(zhTW.status).toStrictEqual({
      on: '運作中',
      off: '暫停',
      test: '測試中',
      limited: '只送報名、候補、新活動',
      unavailable: '讀不到',
    });

    expect(zhTW.fixed).toBe('會送');
    expect(zhTW.none).toBe('不發送');
  });
});
