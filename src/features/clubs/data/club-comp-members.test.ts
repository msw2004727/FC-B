// clubCompMembers 投影解析與查表鍵（R-ID-002：鍵是 users 文件 id）。
import { describe, expect, it } from 'vitest';
import { clubCompTeamDocId, memberStatsKey, parseClubCompMembers } from './club-comp-members';

describe('parseClubCompMembers', () => {
  it('只留有限數字', () => {
    expect(parseClubCompMembers({ members: { d1: { reg: 3, g: 1, bad: 'x', nan: Number.NaN, inf: Infinity } } })).toEqual({
      d1: { reg: 3, g: 1 },
    });
  });

  it('墓碑與壞形狀回空物件', () => {
    expect(parseClubCompMembers({ deleted: true, members: { d1: { reg: 3 } } })).toEqual({});
    expect(parseClubCompMembers(null)).toEqual({});
    expect(parseClubCompMembers('x')).toEqual({});
    expect(parseClubCompMembers({ members: [] })).toEqual({});
    expect(parseClubCompMembers({ members: { d1: [1], d2: null, d3: 5, d4: { reg: 1 } } })).toEqual({ d4: { reg: 1 } });
    const evil = JSON.parse('{"members":{"__proto__":{"reg":9},"d5":{"reg":2}}}');
    const parsed = parseClubCompMembers(evil);
    expect(Object.keys(parsed)).toEqual(['d5']);
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
  });
});

describe('鍵', () => {
  it('成員鍵用 users 文件 id，不用 row.uid 或 users.uid 欄位', () => {
    expect(memberStatsKey({ user: { uid: 'line-uid', _docId: 'doc-1' } as never })).toBe('doc-1');
    expect(memberStatsKey({ user: { uid: 'line-uid' } as never })).toBe('');
    expect(memberStatsKey({ user: undefined as never })).toBe('');
  });

  it('俱樂部文件 id 優先 _docId', () => {
    expect(clubCompTeamDocId({ id: 'legacy', _docId: 'doc' })).toBe('doc');
    expect(clubCompTeamDocId({ id: 'legacy' })).toBe('legacy');
  });
});
