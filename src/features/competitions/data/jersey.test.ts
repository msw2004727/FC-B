// 測試 jersey.ts 的背號解析、顯示與俱樂部背號查找邏輯。
import { describe, expect, it } from 'vitest';
import {
  clubJerseyOf,
  hasWho,
  jerseyInputOf,
  jerseyText,
  parseJersey,
  rosterNumberOf,
  whoLabel,
} from './jersey';

describe('rosterNumberOf', () => {
  it.each([
    [0, 0],
    [999, 999],
    [1000, null],
    [-1, null],
    [1.5, null],
    ['7', null],
    [null, null],
    [undefined, null],
    [Number.NaN, null],
  ])('rosterNumberOf(%p) -> %p', (value, expected) => {
    expect(rosterNumberOf(value)).toBe(expected);
  });
});

describe('jerseyText', () => {
  it('null 顯示「—」，整數照原值顯示', () => {
    expect(jerseyText(null)).toBe('—');
    expect(jerseyText(0)).toBe('0');
    expect(jerseyText(7)).toBe('7');
    expect(jerseyText(999)).toBe('999');
  });

  it('原始碼不另行過濾非整數或超範圍數字，照 String() 顯示', () => {
    expect(jerseyText(1.5 as unknown as number)).toBe('1.5');
    expect(jerseyText(1000 as unknown as number)).toBe('1000');
  });
});

describe('hasWho', () => {
  it('有背號或名字非空才算指定球員', () => {
    expect(hasWho(7, '')).toBe(true);
    expect(hasWho(0, '')).toBe(true);
    expect(hasWho(null, '王')).toBe(true);
    expect(hasWho(null, '')).toBe(false);
    expect(hasWho(1000 as unknown as number, '')).toBe(true);
  });
});

describe('whoLabel', () => {
  it('有背號時「背號 名字」，沒背號只顯示名字', () => {
    expect(whoLabel(7, '王')).toBe('7 王');
    expect(whoLabel(0, '王')).toBe('0 王');
    expect(whoLabel(null, '王')).toBe('王');
    expect(whoLabel(null, '')).toBe('');
    expect(whoLabel(7, '')).toBe('7 ');
  });
});

describe('jerseyInputOf', () => {
  it.each([
    ['7', 7],
    ['0', 0],
    ['999', 999],
    ['007', 7],
    ['', null],
    ['  ', null],
    [' 7 ', 7],
    ['1000', 'bad'],
    ['7.5', 'bad'],
    ['-1', 'bad'],
    ['7a', 'bad'],
    ['#7', 'bad'],
    ['０８', 'bad'],
  ] as const)('jerseyInputOf(%p) -> %p', (raw, expected) => {
    expect(jerseyInputOf(raw)).toBe(expected);
  });
});

describe('parseJersey', () => {
  it.each([
    ['7', 7],
    ['0', 0],
    ['999', 999],
    ['007', 7],
    ['', null],
    ['  ', null],
    ['1000', null],
    ['7.5', null],
    ['-1', null],
    ['7a', null],
    ['#7', 7],
    [' # 007 ', 7],
    ['０８', 8],
  ] as const)('parseJersey(%p) -> %p', (raw, expected) => {
    expect(parseJersey(raw)).toBe(expected);
  });

  it('數字只收 0～999 整數', () => {
    expect(parseJersey(0)).toBe(0);
    expect(parseJersey(7)).toBe(7);
    expect(parseJersey(999)).toBe(999);
    expect(parseJersey(1000)).toBeNull();
    expect(parseJersey(-1)).toBeNull();
    expect(parseJersey(1.5)).toBeNull();
    expect(parseJersey(Number.NaN)).toBeNull();
  });

  it('非數字、非字串一律 null', () => {
    expect(parseJersey(null)).toBeNull();
    expect(parseJersey(undefined)).toBeNull();
    expect(parseJersey({})).toBeNull();
    expect(parseJersey([])).toBeNull();
  });
});

describe('clubJerseyOf', () => {
  it('沒有 memberMatchData 或不是物件時回 null', () => {
    expect(clubJerseyOf(null, 'u', 'd')).toBeNull();
    expect(clubJerseyOf({ memberMatchData: null }, 'u', 'd')).toBeNull();
    expect(clubJerseyOf({ memberMatchData: [] }, 'u', 'd')).toBeNull();
    expect(clubJerseyOf({ memberMatchData: 'x' }, 'u', 'd')).toBeNull();
  });

  it('依 uidField → docId 順序找，命中第一個物件就停', () => {
    const data = {
      memberMatchData: {
        u1: { jerseyNumber: 7 },
        d1: { jerseyNumber: 8 },
      },
    };
    expect(clubJerseyOf(data, 'u1', 'd1')).toBe(7);
    expect(clubJerseyOf(data, 'missing', 'd1')).toBe(8);
    expect(clubJerseyOf(data, null, 'd1')).toBe(8);
    expect(clubJerseyOf(data, 'u1', 'u1')).toBe(7);
  });

  it('欄位依序 jerseyNumber → jerseyNo → shirtNumber → number，第一個非空值解析失敗即 null', () => {
    expect(clubJerseyOf({ memberMatchData: { u: { jerseyNumber: null, jerseyNo: '12', shirtNumber: '13', number: '14' } } }, 'u', 'd')).toBe(12);
    expect(clubJerseyOf({ memberMatchData: { u: { jerseyNumber: '', jerseyNo: '  ', shirtNumber: '15' } } }, 'u', 'd')).toBe(15);
    expect(clubJerseyOf({ memberMatchData: { u: { jerseyNumber: 'abc', jerseyNo: '12' } } }, 'u', 'd')).toBeNull();
  });

  it('第一個命中的 key 有物件但沒有可用欄位時回 null，不再試下一個 key', () => {
    const data = {
      memberMatchData: {
        u: {},
        d: { jerseyNumber: 9 },
      },
    };
    expect(clubJerseyOf(data, 'u', 'd')).toBeNull();
  });

  it('第一個 key 不是物件時跳過，繼續試下一個 key', () => {
    const data = {
      memberMatchData: {
        u: 'bad',
        d: { jerseyNumber: 9 },
      },
    };
    expect(clubJerseyOf(data, 'u', 'd')).toBe(9);
  });

  it('0 是有效背號，超範圍或小數回 null', () => {
    expect(clubJerseyOf({ memberMatchData: { u: { jerseyNumber: 0 } } }, 'u', 'd')).toBe(0);
    expect(clubJerseyOf({ memberMatchData: { u: { jerseyNumber: 1000 } } }, 'u', 'd')).toBeNull();
    expect(clubJerseyOf({ memberMatchData: { u: { jerseyNumber: 1.5 } } }, 'u', 'd')).toBeNull();
  });
});
