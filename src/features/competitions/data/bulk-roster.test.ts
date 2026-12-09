import { describe, expect, it } from 'vitest';
import type { TeamRosterRow } from '@/features/clubs/data/types';
import type { CpBulkAddRosterResult } from './cp-callables';
import {
  BULK_MAX,
  BULK_UNKNOWN_NAME,
  bulkCanSubmit,
  bulkMembersOfGroup,
  bulkOverLimit,
  chunkUids,
  emptyBulkGroups,
  enIdOfRegister,
  filterBulkMembers,
  groupBulkResult,
  joinedAtMsOf,
  mergeBulkGroups,
  namesOf,
  sortBulkMembers,
  toBulkMembers,
  type BulkGroups,
  type BulkMember,
} from './bulk-roster';

function makeRow(over: Partial<TeamRosterRow> & { uid: string }): TeamRosterRow {
  return {
    uid: over.uid,
    name: over.name ?? '',
    isMember: over.isMember ?? true,
    roles: over.roles ?? [],
    user: over.user ?? null,
    labelKey: over.labelKey ?? 'clubs.roster.member',
    isMissingName: over.isMissingName ?? false,
  };
}

function makeMember(over: Partial<BulkMember> & { uid: string }): BulkMember {
  return {
    uid: over.uid,
    name: over.name ?? over.uid,
    role: over.role ?? 'member',
    joinedAtMs: over.joinedAtMs ?? null,
  };
}

describe('toBulkMembers', () => {
  it('只收成員列、uid 去重、角色三種、主席兼教練算 staff、lineDisplayName 優先、沒名字用佔位、保序', () => {
    const rows: TeamRosterRow[] = [
      makeRow({ uid: 'u1', name: '非成員', isMember: false }),
      makeRow({ uid: 'u2', name: '阿華', roles: ['clubs.role.captain'] }),
      makeRow({ uid: 'u2', name: '重複' }),
      makeRow({ uid: 'u3', name: '教練', roles: ['clubs.role.coach'] }),
      makeRow({ uid: 'u4', name: '主席兼教練', roles: ['clubs.role.captain', 'clubs.role.coach'] }),
      makeRow({ uid: 'u5', name: '', user: { lineDisplayName: 'LINE 名', name: '其他' } }),
      makeRow({ uid: 'u6', name: '', user: { lineDisplayName: '   ' } }),
      makeRow({ uid: 'u7', name: '一般' }),
      makeRow({ uid: '', name: '沒有 uid' }),
      makeRow({ uid: 'u8', name: '  ', user: { lineDisplayName: '  ' } }),
    ];
    const out = toBulkMembers(rows);
    expect(out.map((m) => m.uid)).toEqual(['u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8']);
    expect(out[0]).toEqual({ uid: 'u2', name: '阿華', role: 'staff', joinedAtMs: null });
    expect(out[1]?.role).toBe('coach');
    expect(out[2]?.role).toBe('staff');
    expect(out[3]?.name).toBe('LINE 名');
    expect(out[4]?.name).toBe(BULK_UNKNOWN_NAME);
    expect(out[5]?.role).toBe('member');
    expect(out[6]?.name).toBe(BULK_UNKNOWN_NAME);
  });

  it('名字不截斷', () => {
    const long = '長'.repeat(80);
    const out = toBulkMembers([makeRow({ uid: 'u1', name: long })]);
    expect(out[0]?.name).toBe(long);
  });

  it('joinedAtMs 帶入 joined 欄位', () => {
    const out = toBulkMembers([makeRow({ uid: 'u1', name: '甲', user: { teamJoinedAt: 1_700_000_000 } })]);
    expect(out[0]?.joinedAtMs).toBe(1_700_000_000_000);
  });
});

describe('joinedAtMsOf', () => {
  it('秒與毫秒', () => {
    expect(joinedAtMsOf({ teamJoinedAt: 1_700_000_000 })).toBe(1_700_000_000_000);
    expect(joinedAtMsOf({ joinedAt: 1_700_000_000_000 })).toBe(1_700_000_000_000);
  });

  it('toMillis、{seconds}、ISO 字串', () => {
    expect(joinedAtMsOf({ joinedAt: { toMillis: () => 12345 } })).toBe(12345);
    expect(joinedAtMsOf({ joinedAt: { seconds: 1700 } })).toBe(1_700_000);
    expect(joinedAtMsOf({ joinedAt: '2024-01-01T00:00:00.000Z' })).toBe(Date.parse('2024-01-01T00:00:00.000Z'));
  });

  it('無效字串、無欄位、createdAt 不看、非正數略過', () => {
    expect(joinedAtMsOf({ joinedAt: 'not a date' })).toBeNull();
    expect(joinedAtMsOf({})).toBeNull();
    expect(joinedAtMsOf({ createdAt: 1_700_000_000 })).toBeNull();
    expect(joinedAtMsOf({ joinedAt: 0 })).toBeNull();
    expect(joinedAtMsOf({ joinedAt: -1 })).toBeNull();
  });

  it('欄位優先序：teamJoinedAt 先，無效才換下一個', () => {
    expect(joinedAtMsOf({ teamJoinedAt: 1_700_000_000, joinedAt: 1 })).toBe(1_700_000_000_000);
    expect(joinedAtMsOf({ teamJoinedAt: 'bad', joinedAt: 1_700_000_000_000 })).toBe(1_700_000_000_000);
  });
});

describe('bulkMembersOfGroup', () => {
  it('只留指定 uid，順序照 members', () => {
    const members = [makeMember({ uid: 'a' }), makeMember({ uid: 'b' }), makeMember({ uid: 'c' })];
    expect(bulkMembersOfGroup(members, ['c', 'a', 'x']).map((m) => m.uid)).toEqual(['a', 'c']);
  });
});

describe('filterBulkMembers', () => {
  const members = [
    makeMember({ uid: 's', role: 'staff' }),
    makeMember({ uid: 'c', role: 'coach' }),
    makeMember({ uid: 'm', role: 'member' }),
  ];
  const inRoster = new Set(['m', 's']);

  it('all', () => {
    expect(filterBulkMembers(members, 'all', inRoster).map((m) => m.uid)).toEqual(['s', 'c', 'm']);
  });
  it('staff／coach／member', () => {
    expect(filterBulkMembers(members, 'staff', inRoster).map((m) => m.uid)).toEqual(['s']);
    expect(filterBulkMembers(members, 'coach', inRoster).map((m) => m.uid)).toEqual(['c']);
    expect(filterBulkMembers(members, 'member', inRoster).map((m) => m.uid)).toEqual(['m']);
  });
  it('inRoster', () => {
    expect(filterBulkMembers(members, 'inRoster', inRoster).map((m) => m.uid)).toEqual(['s', 'm']);
  });
});

describe('sortBulkMembers', () => {
  it('nickname 用 zh-Hant、不改原陣列', () => {
    const members = [
      makeMember({ uid: 'a', name: '小明' }),
      makeMember({ uid: 'b', name: '阿華' }),
      makeMember({ uid: 'c', name: 'B' }),
    ];
    const before = members.map((m) => m.uid);
    const out = sortBulkMembers(members, 'nickname');
    const expected = [...members].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
    expect(out.map((m) => m.uid)).toEqual(expected.map((m) => m.uid));
    expect(members.map((m) => m.uid)).toEqual(before);
  });

  it('joinedAt 由早到晚、null 排最後、同時間依 name', () => {
    const members = [
      makeMember({ uid: 'a', name: 'A', joinedAtMs: 1000 }),
      makeMember({ uid: 'b', name: 'B', joinedAtMs: 1000 }),
      makeMember({ uid: 'c', name: 'C', joinedAtMs: 2000 }),
      makeMember({ uid: 'd', name: 'D', joinedAtMs: null }),
      makeMember({ uid: 'e', name: 'E', joinedAtMs: null }),
    ];
    expect(sortBulkMembers(members, 'joinedAt').map((m) => m.uid)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('role 依 staff → coach → member，同身分依 name', () => {
    const members = [
      makeMember({ uid: 'm', name: 'A', role: 'member' }),
      makeMember({ uid: 's2', name: 'Z', role: 'staff' }),
      makeMember({ uid: 'c', name: 'B', role: 'coach' }),
      makeMember({ uid: 's1', name: 'A', role: 'staff' }),
    ];
    expect(sortBulkMembers(members, 'role').map((m) => m.uid)).toEqual(['s1', 's2', 'c', 'm']);
  });
});

describe('bulkOverLimit', () => {
  it('剛好等於上限不算超過，多 1 才算', () => {
    expect(bulkOverLimit(5, 5, 10)).toBe(false);
    expect(bulkOverLimit(6, 5, 10)).toBe(true);
    expect(bulkOverLimit(5, 6, 10)).toBe(true);
    expect(bulkOverLimit(0, 0, 0)).toBe(false);
  });
});

describe('chunkUids', () => {
  it('去重保留首次順序後切段', () => {
    expect(chunkUids(['a', 'b', 'a', 'c'], 2)).toEqual([['a', 'b'], ['c']]);
  });
  it('101 筆切成 100＋1', () => {
    const uids = Array.from({ length: 101 }, (_, i) => `u${i}`);
    const chunks = chunkUids(uids);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(100);
    expect(chunks[1]).toHaveLength(1);
  });
  it('空陣列回 []', () => {
    expect(chunkUids([])).toEqual([]);
  });
  it('size 非法當 BULK_MAX', () => {
    const uids = Array.from({ length: 101 }, (_, i) => `u${i}`);
    expect(chunkUids(uids, 0)[0]).toHaveLength(BULK_MAX);
    expect(chunkUids(uids, -1)[0]).toHaveLength(BULK_MAX);
  });
});

describe('groupBulkResult', () => {
  it('新後端：有 attn 的加入者歸 attention 並記原因；NOT_MEMBER 依 detail 分兩組；SELF_LEFT 自成一組；各組去重保序', () => {
    const res = {
      added: [
        { uid: 'a1', plId: 'p1', number: 1, attn: [] },
        { uid: 'a2', plId: 'p2', number: 2, attn: ['minor', 'realName'] },
      ],
      skipped: [
        { uid: 's2', reason: 'ALREADY_JOINED' },
        { uid: 's3', reason: 'ALREADY_IN_ROSTER' },
        { uid: 's4', reason: 'NOT_MEMBER', detail: 'NOT_CLUB_MEMBER' },
        { uid: 's4', reason: 'NOT_MEMBER', detail: 'NOT_CLUB_MEMBER' },
        { uid: 's7', reason: 'NOT_MEMBER', detail: 'ACCOUNT_UNAVAILABLE' },
        { uid: 's5', reason: 'SELF_LEFT' },
        { uid: 's6', reason: 'ROSTER_FULL' },
      ],
    } as unknown as Pick<CpBulkAddRosterResult, 'added' | 'skipped'>;
    expect(groupBulkResult(res)).toEqual({
      ...emptyBulkGroups(),
      added: ['a1', 's2'],
      attention: ['a2'],
      attn: { a2: ['minor', 'realName'] },
      inOther: ['s3'],
      notClub: ['s4'],
      unavailable: ['s7'],
      selfLeft: ['s5'],
      full: ['s6'],
    });
  });

  it('舊後端：沒有 attn 的加入者歸 added；NEEDS_PROXY 與沒 detail 的 NOT_MEMBER 各自保留', () => {
    const res = {
      added: [{ uid: 'a1', plId: 'p1', number: 1 }],
      skipped: [
        { uid: 's1', reason: 'NEEDS_PROXY' },
        { uid: 's4', reason: 'NOT_MEMBER' },
      ],
    } as unknown as Pick<CpBulkAddRosterResult, 'added' | 'skipped'>;
    expect(groupBulkResult(res)).toEqual({ ...emptyBulkGroups(), added: ['a1'], needsProxy: ['s1'], notMember: ['s4'] });
  });

  it('不認得的 attn 代碼丟掉；全被丟掉就算一般加入', () => {
    const res = { added: [{ uid: 'a1', plId: 'p1', number: 1, attn: ['weird'] }], skipped: [] } as unknown as Pick<CpBulkAddRosterResult, 'added' | 'skipped'>;
    expect(groupBulkResult(res)).toEqual({ ...emptyBulkGroups(), added: ['a1'] });
  });
});

describe('mergeBulkGroups', () => {
  it('同一人先 ROSTER_FULL 後 added 只留在 added', () => {
    const prev: BulkGroups = { ...emptyBulkGroups(), added: ['a'], full: ['u'] };
    const next: BulkGroups = { ...emptyBulkGroups(), added: ['u'] };
    const merged = mergeBulkGroups(prev, next);
    expect(merged.added).toEqual(['a', 'u']);
    expect(merged.full).toEqual([]);
  });

  it('next 內出現的 uid 從 prev 所有組移除再加入', () => {
    const prev: BulkGroups = { ...emptyBulkGroups(), added: ['u1'], needsProxy: ['u1', 'old'], full: ['u1', 'u2'] };
    const next: BulkGroups = { ...emptyBulkGroups(), notClub: ['u1'] };
    const merged = mergeBulkGroups(prev, next);
    expect(merged.added).toEqual([]);
    expect(merged.needsProxy).toEqual(['old']);
    expect(merged.full).toEqual(['u2']);
    expect(merged.notClub).toEqual(['u1']);
  });

  it('added 與 attention 的 uid 會從其他組移除；attn 以後一批為準', () => {
    const prev: BulkGroups = { ...emptyBulkGroups(), added: ['x'], needsProxy: ['x', 'y'], full: ['z'] };
    const next: BulkGroups = { ...emptyBulkGroups(), attention: ['z'], attn: { z: ['birthdayMissing'] } };
    const merged = mergeBulkGroups(prev, next);
    expect(merged.added).toEqual(['x']);
    expect(merged.attention).toEqual(['z']);
    expect(merged.attn).toEqual({ z: ['birthdayMissing'] });
    expect(merged.needsProxy).toEqual(['y']);
    expect(merged.full).toEqual([]);
  });
});

describe('namesOf', () => {
  it('依 uids 順序對照，找不到回佔位', () => {
    const members = [makeMember({ uid: 'a', name: 'A' }), makeMember({ uid: 'b', name: 'B' })];
    expect(namesOf(['b', 'x', 'a'], members)).toEqual(['B', BULK_UNKNOWN_NAME, 'A']);
  });
});

describe('enIdOfRegister', () => {
  it('只接受以 en_ 開頭的字串', () => {
    expect(enIdOfRegister({ enId: 'en_abc' })).toBe('en_abc');
    expect(enIdOfRegister({ enId: 'xx' })).toBeNull();
    expect(enIdOfRegister({ enId: '' })).toBeNull();
    expect(enIdOfRegister({ enId: 123 })).toBeNull();
    expect(enIdOfRegister({})).toBeNull();
    expect(enIdOfRegister(null)).toBeNull();
  });
});

describe('bulkCanSubmit', () => {
  it('回 picked 裡不在 inRoster 的 uid，保持插入順序', () => {
    const picked = new Set(['b', 'a', 'c']);
    const inRoster = new Set(['a', 'c']);
    expect(bulkCanSubmit(picked, inRoster)).toEqual(['b']);
    expect(bulkCanSubmit(new Set(), inRoster)).toEqual([]);
  });
});
