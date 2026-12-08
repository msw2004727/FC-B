import { afterEach, describe, expect, it } from 'vitest';

import { friendRankOf, setFriendRankProvider, sortByFriendRank } from './friend-rank';

afterEach(() => setFriendRankProvider(null));

describe('friend-rank', () => {
  it('沒有登錄時一律 2、排序不變（回新陣列）', () => {
    const list = [{ uid: 'b' }, { uid: 'a' }];
    const out = sortByFriendRank(list);
    expect(out).toEqual(list);
    expect(out).not.toBe(list);
    expect(friendRankOf('a')).toBe(2);
  });

  it('好友→關注→其他，同組維持原順序', () => {
    const rank: Record<string, number> = { f1: 0, f2: 0, w1: 1 };
    setFriendRankProvider((uid) => rank[uid] ?? 2);
    const list = ['x1', 'w1', 'f2', 'x2', 'f1'].map((uid) => ({ uid }));
    expect(sortByFriendRank(list).map((u) => u.uid)).toEqual(['f2', 'f1', 'w1', 'x1', 'x2']);
  });

  it('登錄函式丟錯或回怪值時當 2', () => {
    setFriendRankProvider((uid) => {
      if (uid === 'boom') throw new Error('x');
      return uid === 'weird' ? 7 : 0;
    });
    expect(friendRankOf('boom')).toBe(2);
    expect(friendRankOf('weird')).toBe(2);
    expect(friendRankOf('ok')).toBe(0);
  });
});
