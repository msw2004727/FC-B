import { describe, expect, it } from 'vitest';
import { cheerCountsFromDoc, myCheersFromDoc } from './cheer-repo';

describe('cheerCountsFromDoc', () => {
  it('只收有限、≥0 的整數；負數、小數、NaN、字串、物件被略過', () => {
    const raw = {
      n: {
        a: 0,
        b: 5,
        neg: -1,
        dec: 1.5,
        nan: Number.NaN,
        inf: Number.POSITIVE_INFINITY,
        str: '3',
        obj: {},
        nul: null,
      },
    };
    expect(cheerCountsFromDoc(raw)).toEqual({ a: 0, b: 5 });
  });

  it('raw 不是物件回空', () => {
    expect(cheerCountsFromDoc(null)).toEqual({});
    expect(cheerCountsFromDoc(undefined)).toEqual({});
    expect(cheerCountsFromDoc(42)).toEqual({});
    expect(cheerCountsFromDoc('x')).toEqual({});
    expect(cheerCountsFromDoc(true)).toEqual({});
  });

  it('沒有 n 或 n 不是物件回空', () => {
    expect(cheerCountsFromDoc({})).toEqual({});
    expect(cheerCountsFromDoc({ n: 'x' })).toEqual({});
    expect(cheerCountsFromDoc({ n: null })).toEqual({});
  });
});

describe('myCheersFromDoc', () => {
  it('只收字串；其餘型別略過', () => {
    expect(myCheersFromDoc({ u: 'someone', ids: ['a', 3, null, undefined, 'b', {}, 'c'] })).toEqual(['a', 'b', 'c']);
  });

  it('非陣列回空', () => {
    expect(myCheersFromDoc(null)).toEqual([]);
    expect(myCheersFromDoc(undefined)).toEqual([]);
    expect(myCheersFromDoc({})).toEqual([]);
    expect(myCheersFromDoc({ ids: 'x' })).toEqual([]);
    expect(myCheersFromDoc({ ids: { 0: 'a' } })).toEqual([]);
  });
});
