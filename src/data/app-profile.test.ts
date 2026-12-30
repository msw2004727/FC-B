import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_PROFILE_KEY, dropAppProfile, readAppProfile, saveAppProfile, takeFreshAppProfile } from './app-profile';

const PIC = 'https://p.example/a';
const nameOf = (displayName: unknown): string | null => {
  saveAppProfile('U1', { displayName, pictureUrl: PIC });
  return readAppProfile('U1')!.displayName;
};

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('暱稱', () => {
  it.each([
    ['去頭尾空白', '  假名  ', '假名'],
    ['空白', '   ', null],
    ['沒給', undefined, null],
    ['不是字串', 5, null],
    ['剛好 80 字', '名'.repeat(80), '名'.repeat(80)],
    ['81 字截到 80', '名'.repeat(81), '名'.repeat(80)],
  ])('%s', (_label, input, expected) => {
    expect(nameOf(input)).toBe(expected);
  });

  it('截短不把表情符號切半', () => {
    const family = '👨‍👩‍👧'; // 由多個字元組成的一個圖
    expect(nameOf('a'.repeat(78) + family)).toBe('a'.repeat(78));
    expect(nameOf('a'.repeat(79) + '😀')).toBe('a'.repeat(79));
    expect(nameOf('a'.repeat(78) + '😀b')).toBe('a'.repeat(78) + '😀');
  });
});

describe('頭像只收 https', () => {
  it.each([
    [PIC, PIC],
    ['http://p.example/a', null],
    ['javascript:alert(1)', null],
    ['data:image/png;base64,AA', null],
    ['', null],
    [undefined, null],
    [{}, null],
  ])('%s', (input, expected) => {
    saveAppProfile('U1', { displayName: '假名', pictureUrl: input });
    expect(readAppProfile('U1')!.pictureUrl).toBe(expected);
  });
});

describe('存取', () => {
  it('只存代號、暱稱、頭像；App 給的代號不採用', () => {
    saveAppProfile('U1', { displayName: '假名', pictureUrl: PIC, uid: 'U2', userId: 'U2', token: 'x' });
    expect(JSON.parse(localStorage.getItem(APP_PROFILE_KEY)!)).toEqual({ uid: 'U1', displayName: '假名', pictureUrl: PIC });
  });

  it('別人的不回傳', () => {
    saveAppProfile('U1', { displayName: '假名' });
    expect(readAppProfile('U2')).toBeNull();
    expect(takeFreshAppProfile('U2')).toBe(false);
  });

  it.each([undefined, null, 'x', 1])('沒有個人資料（%s）不存', (profile) => {
    expect(saveAppProfile('U1', profile)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('內容壞掉或儲存空間不可用：當成沒有，不丟錯', () => {
    localStorage.setItem(APP_PROFILE_KEY, '{');
    expect(readAppProfile('U1')).toBeNull();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(saveAppProfile('U1', { displayName: '假名' })).toBeNull();
    expect(readAppProfile('U1')).toBeNull();
    expect(() => dropAppProfile()).not.toThrow();
  });

  it('刪除：內容已換成新的一份就不刪', () => {
    const old = saveAppProfile('U1', { displayName: '舊' })!;
    saveAppProfile('U1', { displayName: '新' });
    dropAppProfile(old);
    expect(readAppProfile('U1')!.displayName).toBe('新');
    dropAppProfile();
    expect(readAppProfile('U1')).toBeNull();
  });

  it('剛存的那一份只算一次', () => {
    saveAppProfile('U1', { displayName: '假名' });
    expect(takeFreshAppProfile('U1')).toBe(true);
    expect(takeFreshAppProfile('U1')).toBe(false);
  });
});
