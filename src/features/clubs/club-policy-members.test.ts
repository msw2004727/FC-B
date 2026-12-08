import { describe, expect, it } from 'vitest';

import {
  buildMemberRoleUpdates,
  canChangeMemberRole,
  canEditMemberNote,
  canEditTeamSettings,
  canKickMember,
  canManageMembers,
  canShowInviteQr,
  canViewMemberNote,
  getMemberRoleChangeTarget,
  getMemberRoleChangeTargetForUser, // 測試同步更新
  isRoleChangeTargetInTeam, // 測試同步更新
  getTeamLeaderUidList, // 測試同步更新
} from './club-policy';
import type {
  MemberRoleDirection,
  MemberRoleKey,
  MemberRoleTarget,
} from './club-policy';
import type { ClubViewer as ClubMemberViewer, TeamDoc } from './data/types';

function makeViewer(
  uid: string | null,
  {
    teamIds = new Set<string>(),
    perms = new Set<string>(),
  }: {
    teamIds?: ReadonlySet<string>;
    perms?: ReadonlySet<string>;
  } = {},
): ClubMemberViewer {
  return {
    uid,
    teamIds,
    hasPermission: (code) => perms.has(code),
  };
}

function makeTeam(overrides: Partial<TeamDoc> = {}): TeamDoc {
  return {
    id: 'T-club',
    captainUid: 'U-cap',
    captain: 'Alice',
    creatorUid: 'U-creator',
    ownerUid: 'U-owner',
    leaderUids: ['U-lead'],
    leaders: ['Leader'],
    leaderUid: 'U-legacy',
    leader: 'Leader',
    coachUids: ['U-coach'],
    coaches: ['Coach'],
    ...overrides,
  };
}

type BooleanPolicy = (
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
) => boolean;

const booleanPolicies: ReadonlyArray<readonly [string, BooleanPolicy]> = [
  ['成員管理', canManageMembers],
  ['角色調整', canChangeMemberRole],
  ['設定編輯', canEditTeamSettings],
  ['備註編輯', canEditMemberNote],
  ['備註檢視', canViewMemberNote],
  ['邀請 QR', canShowInviteQr],
  ['剔除成員', (viewer, team) => canKickMember(viewer, team, 'U-mem')],
];

describe('成員權限共同守衛', () => {
  for (const [label, policy] of booleanPolicies) {
    it(`${label}拒絕缺少檢視者或隊伍`, () => {
      for (const missing of [null, undefined]) {
        expect(policy(missing, makeTeam())).toBe(false);
        expect(policy(makeViewer('U-cap'), missing)).toBe(false);
      }
    });

    it(`${label}拒絕未登入、空字串及純空白 UID，即使具有全域權限`, () => {
      for (const uid of [null, '', ' \t\n ']) {
        const viewer = makeViewer(uid, {
          teamIds: new Set(['T-club']),
          perms: new Set(['team.manage_all']),
        });
        const team = makeTeam({
          captainUid: uid ?? '',
          creatorUid: uid ?? '',
          ownerUid: uid ?? '',
          leaderUids: [uid],
          coachUids: [uid],
        });
        expect(policy(viewer, team)).toBe(false);
      }
    });

    it(`${label}允許主席並拒絕陌生人`, () => {
      expect(policy(makeViewer('U-cap'), makeTeam())).toBe(true);
      expect(policy(makeViewer('U-stranger'), makeTeam())).toBe(false);
    });
  }
});

describe('成員管理與備註編輯', () => {
  // 測試同步更新（站長 2026-12-02）：備註編輯改跟編輯模式同一批身分（canEnterMemberEditMode），另列於下方；成員管理守衛不變。
  for (const [label, policy] of [
    ['成員管理', canManageMembers],
  ] as const) {
    it(`${label}允許主席、經理與教練`, () => {
      for (const uid of ['U-cap', 'U-lead', 'U-coach']) {
        expect(policy(makeViewer(uid), makeTeam())).toBe(true);
      }
    });

    it(`${label}拒絕一般成員、僅建立者、僅擁有者及僅全域管理者`, () => {
      expect(policy(makeViewer('U-mem', {
        teamIds: new Set(['T-club']),
      }), makeTeam())).toBe(false);
      expect(policy(makeViewer('U-creator'), makeTeam())).toBe(false);
      expect(policy(makeViewer('U-owner'), makeTeam())).toBe(false);
      expect(policy(makeViewer('U-admin', {
        perms: new Set(['team.manage_all']),
      }), makeTeam())).toBe(false);
    });

    it(`${label}不退回 legacy 經理也不以同名辨識身分`, () => {
      expect(policy(makeViewer('U-legacy'), makeTeam())).toBe(false);
      expect(policy(makeViewer('U-legacy'), makeTeam({
        leaderUids: undefined,
      }))).toBe(false);
      const sameNameViewer = {
        ...makeViewer('U-other'),
        displayName: 'Alice',
      };
      expect(policy(sameNameViewer, makeTeam())).toBe(false);
    });
  }

  it('備註編輯（站長 2026-12-02 放寬）：主席、經理、教練、建立者、擁有者、舊 leaderUid、全站管理可；一般成員與同名陌生人不可', () => {
    for (const uid of ['U-cap', 'U-lead', 'U-coach', 'U-creator', 'U-owner', 'U-legacy']) {
      expect(canEditMemberNote(makeViewer(uid), makeTeam())).toBe(true);
    }
    expect(canEditMemberNote(makeViewer('U-admin', { perms: new Set(['team.manage_all']) }), makeTeam())).toBe(true);
    expect(canEditMemberNote(makeViewer('U-mem', { teamIds: new Set(['T-club']) }), makeTeam())).toBe(false);
    const sameNameViewer = { ...makeViewer('U-other'), displayName: 'Alice' };
    expect(canEditMemberNote(sameNameViewer, makeTeam())).toBe(false);
  });
});

describe('角色與設定編輯權限', () => {
  for (const [label, policy] of [
    ['角色調整', canChangeMemberRole],
    ['設定編輯', canEditTeamSettings],
  ] as const) {
    // 測試同步更新（12-07 俱樂部統一 §13.7）：擁有者只認現任主席；主席空白時才認建立者／擁有者。
    it(`${label}允許現任主席及全域管理者；有主席時建立者、擁有者不可`, () => {
      expect(policy(makeViewer('U-cap'), makeTeam())).toBe(true);
      for (const uid of ['U-creator', 'U-owner']) {
        expect(policy(makeViewer(uid), makeTeam())).toBe(false);
        expect(policy(makeViewer(uid), makeTeam({ captainUid: '' }))).toBe(true);
      }
      expect(policy(makeViewer('U-admin', {
        perms: new Set(['team.manage_all']),
      }), makeTeam())).toBe(true);
    });

    it(`${label}比成員管理嚴格，經理與教練不可操作`, () => {
      for (const uid of ['U-lead', 'U-coach']) {
        const viewer = makeViewer(uid);
        expect(canManageMembers(viewer, makeTeam())).toBe(true);
        expect(policy(viewer, makeTeam())).toBe(false);
      }
    });

    it(`${label}擁有者欄位嚴格相等（對齊 Functions isCurrentTeamOwner，不 trim）`, () => {
      expect(policy(makeViewer('U-owner'), makeTeam({
        captainUid: '',
        ownerUid: ' U-owner ',
      }))).toBe(false);
      expect(policy(makeViewer('U-cap'), makeTeam({ captainUid: ' U-cap ' }))).toBe(false);
    });
  }
});

describe('私人備註檢視', () => {
  it('允許三種幹部、建立者與擁有者', () => {
    for (const uid of ['U-cap', 'U-lead', 'U-coach', 'U-creator', 'U-owner']) {
      expect(canViewMemberNote(makeViewer(uid), makeTeam())).toBe(true);
    }
  });

  it('建立者與擁有者採用去除前後空白的 UID 比對', () => {
    expect(canViewMemberNote(makeViewer(' U-creator '), makeTeam({
      creatorUid: ' U-creator ',
    }))).toBe(true);
    expect(canViewMemberNote(makeViewer(' U-owner '), makeTeam({
      ownerUid: ' U-owner ',
    }))).toBe(true);
  });

  // 測試同步更新（站長 2026-12-02）：能編輯備註的人（含舊 leaderUid、全站管理）也看得到備註。
  it('拒絕一般成員及同名陌生人；舊 leaderUid 與全站管理可看', () => {
    expect(canViewMemberNote(makeViewer('U-mem', {
      teamIds: new Set(['T-club']),
    }), makeTeam())).toBe(false);
    expect(canViewMemberNote(makeViewer('U-legacy'), makeTeam())).toBe(true);
    expect(canViewMemberNote(makeViewer('U-admin', {
      perms: new Set(['team.manage_all']),
    }), makeTeam())).toBe(true);
    const viewer = { ...makeViewer('U-other'), displayName: 'Alice' };
    expect(canViewMemberNote(viewer, makeTeam())).toBe(false);
  });
});

describe('邀請 QR 權限', () => {
  it('主席與教練不受成員邀請開關限制', () => {
    for (const uid of ['U-cap', 'U-coach']) {
      expect(canShowInviteQr(makeViewer(uid), makeTeam({
        allowMemberInvite: false,
      }))).toBe(true);
    }
  });

  it('一般成員在開關未設定或開啟時可邀請，關閉時不可邀請', () => {
    const viewer = makeViewer('U-mem', { teamIds: new Set(['T-club']) });
    expect(canShowInviteQr(viewer, makeTeam())).toBe(true);
    expect(canShowInviteQr(viewer, makeTeam({ allowMemberInvite: true }))).toBe(true);
    expect(canShowInviteQr(viewer, makeTeam({ allowMemberInvite: false }))).toBe(false);
  });

  it('拒絕非成員、只有經理身分者及僅全域管理者', () => {
    expect(canShowInviteQr(makeViewer('U-other'), makeTeam())).toBe(false);
    expect(canShowInviteQr(makeViewer('U-lead'), makeTeam())).toBe(false);
    expect(canShowInviteQr(makeViewer('U-admin', {
      perms: new Set(['team.manage_all']),
    }), makeTeam())).toBe(false);
  });

  it('沿用標頭對隊伍 ID 與幹部 UID 的空白處理', () => {
    expect(canShowInviteQr(makeViewer('U-mem', {
      teamIds: new Set(['T-club']),
    }), makeTeam({ id: ' T-club ' }))).toBe(true);
    expect(canShowInviteQr(makeViewer('U-cap'), makeTeam({
      captainUid: ' U-cap ',
    }))).toBe(true);
    expect(canShowInviteQr(makeViewer('U-coach'), makeTeam({
      coachUids: [' U-coach '],
    }))).toBe(true);
  });

  it('空隊伍 ID 不授予一般成員邀請權限', () => {
    expect(canShowInviteQr(makeViewer('U-mem', {
      teamIds: new Set(['']),
    }), makeTeam({ id: ' ' }))).toBe(false);
  });
});

describe('剔除成員純判斷', () => {
  it('主席、經理與教練可剔除一般隊員', () => {
    for (const uid of ['U-cap', 'U-lead', 'U-coach']) {
      expect(canKickMember(makeViewer(uid), makeTeam(), ' U-mem ')).toBe(true);
    }
  });

  it('不可剔除主席、經理、教練或自己', () => {
    for (const targetUid of ['U-cap', 'U-lead', 'U-coach']) {
      expect(canKickMember(makeViewer('U-cap'), makeTeam(), targetUid)).toBe(false);
    }
    expect(canKickMember(makeViewer('U-lead'), makeTeam(), ' U-lead ')).toBe(false);
  });

  it('拒絕一般成員操作與空白目標', () => {
    expect(canKickMember(makeViewer('U-mem'), makeTeam(), 'U-other')).toBe(false);
    for (const targetUid of ['', ' \t ']) {
      expect(canKickMember(makeViewer('U-cap'), makeTeam(), targetUid)).toBe(false);
    }
  });

  it('幹部保護採用身分集合的空白處理與 legacy 優先序', () => {
    expect(canKickMember(makeViewer('U-cap'), makeTeam({
      leaderUids: [' U-lead '],
    }), ' U-lead ')).toBe(false);
    expect(canKickMember(makeViewer('U-cap'), makeTeam({
      leaderUids: undefined,
    }), 'U-legacy')).toBe(false);
    expect(canKickMember(makeViewer('U-cap'), makeTeam({
      leaderUids: [],
    }), 'U-legacy')).toBe(true);
  });
});

 // 測試同步更新：共用 helper 保留既有角色更新的正規化與回退語意。
describe('經理 UID 清單', () => {
  it('陣列優先，修剪空白、去空並保序去重', () => {
    expect(getTeamLeaderUidList({
      leaderUids: [' U-other ', '', 'U-lead', 'U-other', ' \t ', ' U-lead '],
      leaderUid: 'U-legacy',
    })).toEqual(['U-other', 'U-lead']);
  });

  it('缺少或非陣列主欄位時回退 legacy 單值', () => {
    expect(getTeamLeaderUidList({ leaderUid: ' U-lead ' })).toEqual(['U-lead']);
    for (const leaderUids of [undefined, null, 'invalid', 123]) {
      expect(getTeamLeaderUidList({
        leaderUids,
        leaderUid: ' U-lead ',
      })).toEqual(['U-lead']);
    }
  });

  it('空陣列與正規化後為空的陣列均不回退 legacy', () => {
    for (const leaderUids of [[], ['', ' \t ']]) {
      expect(getTeamLeaderUidList({
        leaderUids,
        leaderUid: 'U-lead',
      })).toEqual([]);
    }
  });

  it('沒有有效來源時回傳空陣列', () => {
    expect(getTeamLeaderUidList({})).toEqual([]);
    expect(getTeamLeaderUidList({ leaderUid: ' \t ' })).toEqual([]);
  });

  it('非字串值沿用 String(value || "") 的既有轉換語意', () => {
    expect(getTeamLeaderUidList({
      leaderUids: [null, undefined, false, 0, 123, ' 123 ', true, 'true'],
    })).toEqual(['123', 'true']);
    // 刻意傳入非字串驗證容錯
    expect(getTeamLeaderUidList({ leaderUid: 123 } as unknown as TeamDoc)).toEqual(['123']);
    expect(getTeamLeaderUidList({ leaderUid: false } as unknown as TeamDoc)).toEqual([]);
  });
});

describe('角色升降目標', () => {
  const cases: ReadonlyArray<{
    name: string;
    targetUid: string;
    direction: MemberRoleDirection;
    expected: MemberRoleTarget | null;
  }> = [
    {
      name: '一般隊員晉升為教練',
      targetUid: 'U-mem',
      direction: 'promote',
      expected: { key: 'coach', level: 1, direction: 'promote' },
    },
    {
      name: '教練晉升為經理',
      targetUid: 'U-coach',
      direction: 'promote',
      expected: { key: 'leader', level: 2, direction: 'promote' },
    },
    {
      name: '經理不可繼續晉升',
      targetUid: 'U-lead',
      direction: 'promote',
      expected: null,
    },
    {
      name: '經理降級為教練',
      targetUid: 'U-lead',
      direction: 'demote',
      expected: { key: 'coach', level: 1, direction: 'demote' },
    },
    {
      name: '教練降級為一般隊員',
      targetUid: 'U-coach',
      direction: 'demote',
      expected: { key: 'member', level: 0, direction: 'demote' },
    },
    {
      name: '一般隊員不可繼續降級',
      targetUid: 'U-mem',
      direction: 'demote',
      expected: null,
    },
  ];

  for (const entry of cases) {
    it(entry.name, () => {
      expect(getMemberRoleChangeTarget(
        makeViewer('U-cap'),
        makeTeam(),
        entry.targetUid,
        entry.direction,
      )).toEqual(entry.expected);
    });
  }

  it('缺少檢視者、隊伍或登入 UID 時回傳空值', () => {
    for (const missing of [null, undefined]) {
      expect(getMemberRoleChangeTarget(missing, makeTeam(), 'U-mem', 'promote'))
        .toBeNull();
      expect(getMemberRoleChangeTarget(makeViewer('U-cap'), missing, 'U-mem', 'promote'))
        .toBeNull();
    }
    for (const uid of [null, '', ' \t ']) {
      expect(getMemberRoleChangeTarget(makeViewer(uid, {
        perms: new Set(['team.manage_all']),
      }), makeTeam(), 'U-mem', 'promote')).toBeNull();
    }
  });

  it('主席目標不可升降，即使操作者具有全域管理權限', () => {
    const viewer = makeViewer('U-admin', { perms: new Set(['team.manage_all']) });
    for (const direction of ['promote', 'demote'] as const) {
      expect(getMemberRoleChangeTarget(viewer, makeTeam(), ' U-cap ', direction))
        .toBeNull();
    }
  });

  it('不可自我升降，包括具有全域管理權限的教練', () => {
    const viewer = makeViewer('U-coach', { perms: new Set(['team.manage_all']) });
    for (const direction of ['promote', 'demote'] as const) {
      expect(getMemberRoleChangeTarget(viewer, makeTeam(), ' U-coach ', direction))
        .toBeNull();
    }
  });

  it('經理與教練沒有全域權限時不可調整他人角色', () => {
    for (const uid of ['U-lead', 'U-coach']) {
      expect(getMemberRoleChangeTarget(makeViewer(uid), makeTeam(), 'U-mem', 'promote'))
        .toBeNull();
    }
  });

  it('非擁有者的全域管理者仍可晉升一般隊員', () => {
    expect(getMemberRoleChangeTarget(makeViewer('U-admin', {
      perms: new Set(['team.manage_all']),
    }), makeTeam(), 'U-mem', 'promote')).toEqual({
      key: 'coach',
      level: 1,
      direction: 'promote',
    });
  });

  // 測試同步更新（12-07 §13.7）：主席空白時建立者與擁有者才可調整角色。
  it('主席空白時建立者與擁有者可調整角色；有主席時不可', () => {
    for (const uid of ['U-creator', 'U-owner']) {
      expect(getMemberRoleChangeTarget(makeViewer(uid), makeTeam({ captainUid: '' }), 'U-coach', 'promote'))
        .toEqual({ key: 'leader', level: 2, direction: 'promote' });
      expect(getMemberRoleChangeTarget(makeViewer(uid), makeTeam(), 'U-coach', 'promote')).toBeNull();
    }
  });

  it('拒絕空白目標與執行期未知方向', () => {
    for (const targetUid of ['', ' \t ']) {
      expect(getMemberRoleChangeTarget(makeViewer('U-cap'), makeTeam(), targetUid, 'promote'))
        .toBeNull();
    }
    expect(getMemberRoleChangeTarget(
      makeViewer('U-cap'),
      makeTeam(),
      'U-mem',
      'unknown' as MemberRoleDirection,
    )).toBeNull();
  });

  it('同時是經理與教練時採用較高層級', () => {
    const team = makeTeam({ coachUids: ['U-coach', 'U-lead'] });
    expect(getMemberRoleChangeTarget(makeViewer('U-cap'), team, 'U-lead', 'promote'))
      .toBeNull();
    expect(getMemberRoleChangeTarget(makeViewer('U-cap'), team, 'U-lead', 'demote'))
      .toEqual({ key: 'coach', level: 1, direction: 'demote' });
  });

  // 測試同步更新：缺少經理陣列時採 legacy UID，但仍不採名稱欄位。
  it('只有 legacy 經理時不可再晉升，降級目標為教練', () => {
    const team: TeamDoc = {
      captainUid: 'U-cap',
      leaderUid: 'U-lead',
      leaders: ['U-mem'],
      coachUids: [' U-coach '],
    };
    expect(getMemberRoleChangeTarget(makeViewer('U-cap'), team, 'U-lead', 'promote'))
      .toBeNull();
    expect(getMemberRoleChangeTarget(makeViewer('U-cap'), team, 'U-lead', 'demote'))
      .toEqual({ key: 'coach', level: 1, direction: 'demote' });
    expect(getMemberRoleChangeTarget(makeViewer('U-cap'), team, 'U-mem', 'promote'))
      .toEqual({ key: 'coach', level: 1, direction: 'promote' });
    expect(getMemberRoleChangeTarget(makeViewer('U-cap'), team, ' U-coach ', 'promote'))
      .toEqual({ key: 'leader', level: 2, direction: 'promote' });
  });

  // 測試同步更新：陣列存在時，即使為空也不得回退 legacy。
  it.each([[], ['U-other']])('經理陣列 %j 優先於 legacy 單值', (...leaderUids) => {
    const team = makeTeam({
      leaderUids,
      leaderUid: 'U-lead',
    });
    expect(getMemberRoleChangeTarget(makeViewer('U-cap'), team, 'U-lead', 'promote'))
      .toEqual({ key: 'coach', level: 1, direction: 'promote' });
    expect(getMemberRoleChangeTarget(makeViewer('U-cap'), team, 'U-lead', 'demote'))
      .toBeNull();
  });

  it('所有允許的目標層級均嚴格低於操作者層級', () => {
    // 公開契約中操作者至少為 3、目標最高為 2，無法合法建構等級拒絕分支。
    // 此測試驗證所有可達轉換皆維持嚴格小於，而不偽造資料層權限。
    const actors = [
      { viewer: makeViewer('U-cap'), level: 3 },
      {
        viewer: makeViewer('U-admin', { perms: new Set(['team.manage_all']) }),
        level: 4,
      },
    ];
    for (const actor of actors) {
      for (const entry of cases) {
        const result = getMemberRoleChangeTarget(
          actor.viewer,
          makeTeam(),
          entry.targetUid,
          entry.direction,
        );
        expect(result).toEqual(entry.expected);
        if (result) expect(result.level).toBeLessThan(actor.level);
      }
    }
  });
});

// 測試同步更新：新增成員資格守衛；既有純層級判斷案例保持不變。
describe('使用者文件的角色升降資格', () => {
  it('teamIds 或只有 legacy teamId 含該隊時允許，並修剪隊伍 ID', () => {
    const viewer = makeViewer('U-cap');
    const team = makeTeam({ id: ' T-club ' });
    for (const user of [
      { uid: 'U-mem', teamIds: ['T-other', ' T-club '] },
      { uid: 'U-mem', teamId: ' T-club ' },
      { uid: 'U-mem', teamIds: [], teamId: 'T-club' },
    ]) {
      expect(isRoleChangeTargetInTeam(team, user)).toBe(true);
      expect(getMemberRoleChangeTargetForUser(viewer, team, user, 'promote'))
        .toEqual(getMemberRoleChangeTarget(viewer, team, 'U-mem', 'promote'));
    }
  });

  it('幹部 UID 仍掛名但使用者已離隊時拒絕升降', () => {
    const viewer = makeViewer('U-cap');
    const team = makeTeam({ coachUids: ['U-coach'] });
    for (const user of [
      { uid: 'U-coach', teamIds: [] },
      { uid: 'U-coach', teamIds: ['T-other'] },
      { uid: 'U-coach', teamId: 'T-other' },
      { uid: 'U-coach' },
    ]) {
      expect(isRoleChangeTargetInTeam(team, user)).toBe(false);
      for (const direction of ['promote', 'demote'] as const) {
        expect(getMemberRoleChangeTargetForUser(viewer, team, user, direction))
          .toBeNull();
      }
    }
    expect(getMemberRoleChangeTarget(viewer, team, 'U-coach', 'promote'))
      .toEqual({ key: 'leader', level: 2, direction: 'promote' });
  });

  it('缺少使用者或隊伍時拒絕', () => {
    const viewer = makeViewer('U-cap');
    const user = { uid: 'U-mem', teamIds: ['T-club'] };
    for (const missing of [null, undefined]) {
      expect(isRoleChangeTargetInTeam(makeTeam(), missing)).toBe(false);
      expect(isRoleChangeTargetInTeam(missing, user)).toBe(false);
      expect(getMemberRoleChangeTargetForUser(viewer, makeTeam(), missing, 'promote'))
        .toBeNull();
      expect(getMemberRoleChangeTargetForUser(viewer, missing, user, 'promote'))
        .toBeNull();
    }
  });

  it('隊伍 ID 空白或缺少時拒絕；只有缺少 id 才使用 _docId', () => {
    const viewer = makeViewer('U-cap');
    const user = { uid: 'U-mem', teamIds: ['', 'T-club'] };
    for (const team of [
      makeTeam({ id: '' }),
      makeTeam({ id: ' \t ' }),
      makeTeam({ id: undefined, _docId: undefined }),
      makeTeam({ id: '', _docId: 'T-club' }),
    ]) {
      expect(isRoleChangeTargetInTeam(team, user)).toBe(false);
      expect(getMemberRoleChangeTargetForUser(viewer, team, user, 'promote'))
        .toBeNull();
    }

    const fallbackTeam = makeTeam({ id: undefined, _docId: ' T-club ' });
    expect(isRoleChangeTargetInTeam(fallbackTeam, user)).toBe(true);
    expect(getMemberRoleChangeTargetForUser(viewer, fallbackTeam, user, 'promote'))
      .toEqual({ key: 'coach', level: 1, direction: 'promote' });
  });

  it('在隊成員的所有升降結果與既有純層級判斷相同', () => {
    const team = makeTeam();
    for (const viewer of [
      makeViewer('U-cap'),
      makeViewer('U-creator'),
      makeViewer('U-owner'),
      makeViewer('U-admin', { perms: new Set(['team.manage_all']) }),
      makeViewer('U-coach'),
      makeViewer(null),
    ]) {
      for (const targetUid of ['U-mem', 'U-coach', 'U-lead', 'U-cap']) {
        for (const direction of ['promote', 'demote'] as const) {
          expect(getMemberRoleChangeTargetForUser(
            viewer,
            team,
            { uid: targetUid, teamIds: ['T-club'] },
            direction,
          )).toEqual(getMemberRoleChangeTarget(viewer, team, targetUid, direction));
        }
      }
    }
  });

  it('使用者 uid 缺少時使用 _docId，並修剪 UID', () => {
    const viewer = makeViewer('U-cap');
    const team = makeTeam();
    expect(getMemberRoleChangeTargetForUser(
      viewer,
      team,
      { _docId: ' U-coach ', teamIds: ['T-club'] },
      'promote',
    )).toEqual({ key: 'leader', level: 2, direction: 'promote' });
    expect(getMemberRoleChangeTargetForUser(
      viewer,
      team,
      { uid: ' U-mem ', _docId: 'U-coach', teamIds: ['T-club'] },
      'promote',
    )).toEqual({ key: 'coach', level: 1, direction: 'promote' });
  });

  it('沒有有效使用者 UID 時拒絕，空白 uid 不回退 _docId', () => {
    for (const user of [
      { teamIds: ['T-club'] },
      { uid: '', teamIds: ['T-club'] },
      { uid: ' \t ', _docId: 'U-mem', teamIds: ['T-club'] },
      { _docId: ' \t ', teamIds: ['T-club'] },
    ]) {
      expect(getMemberRoleChangeTargetForUser(
        makeViewer('U-cap'), makeTeam(), user, 'promote',
      )).toBeNull();
    }
  });
});

describe('角色更新欄位純計算', () => {
  // 測試同步更新：legacy 經理降為教練，既有更新欄位契約不變。
  it('只有 legacy 經理時降為教練並清除經理單值', () => {
    expect(buildMemberRoleUpdates({
      leaderUid: 'U-lead',
      leader: 'Leader',
      coachUids: ['U-coach'],
      coaches: ['Coach'],
    }, 'U-lead', 'coach', 'Leader')).toEqual({
      leaderUids: [],
      leaders: [],
      leaderNames: [],
      leaderUid: null,
      leader: '',
      coachUids: ['U-coach', 'U-lead'],
      coaches: ['Coach', 'Leader'],
      coachNames: ['Coach', 'Leader'],
    });
  });
  it('一般隊員加入教練陣列，保留經理欄位並同步名稱', () => {
    expect(buildMemberRoleUpdates(makeTeam(), ' U-mem ', 'coach', ' Bob '))
      .toEqual({
        leaderUids: ['U-lead'],
        leaders: ['Leader'],
        leaderNames: ['Leader'],
        leaderUid: 'U-lead',
        leader: 'Leader',
        coachUids: ['U-coach', 'U-mem'],
        coaches: ['Coach', 'Bob'],
        coachNames: ['Coach', 'Bob'],
      });
  });

  it('教練晉升為經理時從教練移除並加入經理', () => {
    expect(buildMemberRoleUpdates(makeTeam(), 'U-coach', 'leader', 'Coach'))
      .toEqual({
        leaderUids: ['U-lead', 'U-coach'],
        leaders: ['Leader', 'Coach'],
        leaderNames: ['Leader', 'Coach'],
        leaderUid: 'U-lead',
        leader: 'Leader',
        coachUids: [],
        coaches: [],
        coachNames: [],
      });
  });

  it('經理降為一般隊員時從兩邊移除', () => {
    const team = makeTeam({
      coachUids: ['U-coach', 'U-lead'],
      coaches: ['Coach', 'LEADER'],
    });
    expect(buildMemberRoleUpdates(team, 'U-lead', 'member', 'Leader'))
      .toEqual({
        leaderUids: [],
        leaders: [],
        leaderNames: [],
        leaderUid: null,
        leader: '',
        coachUids: ['U-coach'],
        coaches: ['Coach'],
        coachNames: ['Coach'],
      });
  });

  it('經理改任教練時移除經理並加入教練', () => {
    expect(buildMemberRoleUpdates(makeTeam(), 'U-lead', 'coach', 'Leader'))
      .toEqual({
        leaderUids: [],
        leaders: [],
        leaderNames: [],
        leaderUid: null,
        leader: '',
        coachUids: ['U-coach', 'U-lead'],
        coaches: ['Coach', 'Leader'],
        coachNames: ['Coach', 'Leader'],
      });
  });

  it('空經理欄位回傳空陣列、空值與空字串，空名稱使用 UID', () => {
    expect(buildMemberRoleUpdates({}, ' U-mem ', 'coach', ' \t '))
      .toEqual({
        leaderUids: [],
        leaders: [],
        leaderNames: [],
        leaderUid: null,
        leader: '',
        coachUids: ['U-mem'],
        coaches: ['U-mem'],
        coachNames: ['U-mem'],
      });
  });

  it('UID 保序去重、名稱以小寫去重並保留第一次的字串', () => {
    const result = buildMemberRoleUpdates(makeTeam({
      leaderUids: [' U-lead ', 'U-lead', '', 'U-lead2'],
      leaders: [' Bob ', 'bob', '', 'ALICE', 'alice'],
      coachUids: [' U-coach ', 'U-coach', ''],
      coaches: [' Coach ', 'coach', ''],
    }), 'U-mem', 'coach', 'Carol');

    expect(result?.leaderUids).toEqual(['U-lead', 'U-lead2']);
    expect(result?.leaders).toEqual(['Bob', 'ALICE']);
    expect(result?.coachUids).toEqual(['U-coach', 'U-mem']);
    expect(result?.coaches).toEqual(['Coach', 'Carol']);
  });

  it('名稱同步可移除同名快取，但不會移除另一個人的 UID', () => {
    const result = buildMemberRoleUpdates(makeTeam({
      leaderUids: ['U-lead', 'U-other'],
      leaders: ['Bob', 'Other'],
    }), 'U-mem', 'coach', 'bob');

    expect(result?.leaderUids).toEqual(['U-lead', 'U-other']);
    expect(result?.leaders).toEqual(['Other']);
    expect(result?.coachUids).toEqual(['U-coach', 'U-mem']);
    expect(result?.coaches).toEqual(['Coach', 'bob']);
  });

  it('重複指派先移除再加入尾端，不產生重複 UID 或名稱', () => {
    const team = makeTeam({
      leaderUids: ['U-lead', 'U-lead2'],
      leaders: ['Leader', 'Second'],
      coachUids: ['U-coach', 'U-coach2'],
      coaches: ['Coach', 'Other'],
    });
    const leaderResult = buildMemberRoleUpdates(team, 'U-lead', 'leader', 'LEADER');
    expect(leaderResult?.leaderUids).toEqual(['U-lead2', 'U-lead']);
    expect(leaderResult?.leaders).toEqual(['Second', 'LEADER']);
    expect(leaderResult?.leaderUid).toBe('U-lead2');
    expect(leaderResult?.leader).toBe('Second');

    const coachResult = buildMemberRoleUpdates(team, 'U-coach', 'coach', 'COACH');
    expect(coachResult?.coachUids).toEqual(['U-coach2', 'U-coach']);
    expect(coachResult?.coaches).toEqual(['Other', 'COACH']);
  });

  it('經理 UID 非陣列時帶入 legacy 欄位與名稱備援', () => {
    const result = buildMemberRoleUpdates({
      leaderUids: 'invalid',
      leaderUid: ' U-legacy ',
      leaders: 'invalid',
      leader: ' Legacy ',
      coachNames: [' Coach ', 'coach'],
      coachUids: ['U-coach'],
    }, 'U-mem', 'coach', 'Member');

    expect(result).toEqual({
      leaderUids: ['U-legacy'],
      leaders: ['Legacy'],
      leaderNames: ['Legacy'],
      leaderUid: 'U-legacy',
      leader: 'Legacy',
      coachUids: ['U-coach', 'U-mem'],
      coaches: ['Coach', 'Member'],
      coachNames: ['Coach', 'Member'],
    });
  });

  it('名稱主欄位非陣列時使用名稱陣列備援', () => {
    const result = buildMemberRoleUpdates({
      leaderUid: 'U-legacy',
      leaders: null,
      leaderNames: [' First ', 'first', 'Second'],
      leader: 'Ignored',
      coaches: null,
      coachNames: [' Coach ', 'coach'],
    }, 'U-mem', 'member', 'Member');

    expect(result?.leaders).toEqual(['First', 'Second']);
    expect(result?.leader).toBe('First');
    expect(result?.coaches).toEqual(['Coach']);
  });

  it('既有空陣列優先，不回退 legacy 或名稱備援欄位', () => {
    const result = buildMemberRoleUpdates({
      leaderUids: [],
      leaderUid: 'U-legacy',
      leaders: [],
      leaderNames: ['Ignored'],
      leader: 'Ignored',
      coaches: [],
      coachNames: ['Ignored'],
    }, 'U-mem', 'member', 'Member');

    expect(result?.leaderUids).toEqual([]);
    expect(result?.leaders).toEqual([]);
    expect(result?.leaderUid).toBeNull();
    expect(result?.leader).toBe('');
    expect(result?.coaches).toEqual([]);
  });

  it('回傳欄位只包含契約允許的角色欄位', () => {
    const result = buildMemberRoleUpdates(makeTeam({
      members: 99,
      captainName: 'Alice',
    }), 'U-mem', 'coach', 'Member');

    expect(result).not.toBeNull();
    expect(Object.keys(result ?? {}).sort()).toEqual([
      'leaderUids',
      'leaders',
      'leaderNames',
      'leaderUid',
      'leader',
      'coachUids',
      'coaches',
      'coachNames',
    ].sort());
    expect(result).not.toHaveProperty('members');
    expect(result).not.toHaveProperty('captainUid');
    expect(result).not.toHaveProperty('captainName');
  });

  it('名稱別名陣列內容相等但參考分離，且不修改輸入文件', () => {
    const team = Object.freeze(makeTeam({
      leaderUids: Object.freeze(['U-lead']),
      leaders: Object.freeze(['Leader']),
      coachUids: Object.freeze(['U-coach']),
      coaches: Object.freeze(['Coach']),
    }));
    const result = buildMemberRoleUpdates(team, 'U-mem', 'coach', 'Member');

    expect(result).not.toBeNull();
    if (!result) throw new Error('預期角色更新成功');
    expect(result.leaderNames).toEqual(result.leaders);
    expect(result.leaderNames).not.toBe(result.leaders);
    expect(result.coachNames).toEqual(result.coaches);
    expect(result.coachNames).not.toBe(result.coaches);
    expect(result.leaderUids).not.toBe(team.leaderUids);
    expect(result.coachUids).not.toBe(team.coachUids);
    expect(team.leaderUids).toEqual(['U-lead']);
    expect(team.leaders).toEqual(['Leader']);
    expect(team.coachUids).toEqual(['U-coach']);
    expect(team['coaches']).toEqual(['Coach']);

    result.leaderNames.push('Independent');
    result.coachNames.push('Independent');
    expect(result.leaders).toEqual(['Leader']);
    expect(result.coaches).toEqual(['Coach', 'Member']);
  });

  it('拒絕缺少隊伍、空白目標或未知角色鍵', () => {
    for (const missing of [null, undefined]) {
      expect(buildMemberRoleUpdates(missing, 'U-mem', 'coach', 'Member')).toBeNull();
    }
    for (const targetUid of ['', ' \t ']) {
      expect(buildMemberRoleUpdates(makeTeam(), targetUid, 'coach', 'Member')).toBeNull();
    }
    expect(buildMemberRoleUpdates(
      makeTeam(),
      'U-mem',
      'unknown' as MemberRoleKey,
      'Member',
    )).toBeNull();
  });
});
