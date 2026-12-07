// T-090：一般用戶建立俱樂部能力開關與自建俱樂部（createdVia === 'user_capability'）的入口政策。
//
// 修正前應失敗的理由：
// - canCreateTeam 修正前只看 team.create，role=user＋user.activity.team_create 會回 false（入口不出現）；
// - isUserCapabilityTeamCreator／isUserCapabilityTeam 修正前不存在；
// - canTransferCaptain、canDeleteTeam：12-07 俱樂部統一改成不分自建／官方（見各案註記）。
import { describe, expect, it } from 'vitest';

import {
  canCreateTeam,
  canDeleteTeam,
  canTransferCaptain,
  isCurrentTeamOwner,
  isUserCapabilityTeam,
  isUserCapabilityTeamCreator,
} from './club-policy';
import type { ClubCreateTeamViewer, TeamDeleteViewer } from './club-policy';
import type { TeamDoc } from './data/types';

function viewer(
  role: string,
  capabilities: readonly string[],
  permissions: readonly string[] = [],
  uid: string | null = 'u1',
): ClubCreateTeamViewer {
  return { uid, role, capabilities, hasPermission: (code) => permissions.includes(code) };
}

describe('canCreateTeam／isUserCapabilityTeamCreator（T-090）', () => {
  it('一般用戶有 user.activity.team_create 時可建立，且判定走能力開關路徑', () => {
    const v = viewer('user', ['user.activity.team_create']);
    expect(canCreateTeam(v)).toBe(true);
    expect(isUserCapabilityTeamCreator(v)).toBe(true);
  });

  it('一般用戶沒有能力碼不可建立', () => {
    expect(canCreateTeam(viewer('user', ['user.activity.basic_create']))).toBe(false);
  });

  it('教練以上不走能力開關（顧問裁定），只看 team.create', () => {
    expect(isUserCapabilityTeamCreator(viewer('coach', ['user.activity.team_create']))).toBe(false);
    expect(canCreateTeam(viewer('coach', ['user.activity.team_create']))).toBe(false);
    expect(canCreateTeam(viewer('coach', [], ['team.create']))).toBe(true);
  });

  it('訪客或空 UID 一律不可', () => {
    expect(canCreateTeam(viewer('user', ['user.activity.team_create'], [], null))).toBe(false);
    expect(canCreateTeam(viewer('user', ['user.activity.team_create'], [], '  '))).toBe(false);
  });

  it('未提供 role／capabilities 的舊呼叫端行為不變', () => {
    expect(canCreateTeam({ uid: 'u1', hasPermission: () => false })).toBe(false);
    expect(canCreateTeam({ uid: 'u1', hasPermission: (c) => c === 'team.create' })).toBe(true);
  });
});

describe('自建俱樂部政策（T-090）', () => {
  const own: TeamDoc = {
    id: 'tm_1', _docId: 'tm_1', captainUid: 'u1', creatorUid: 'u1', createdVia: 'user_capability',
  };
  const legacy: TeamDoc = { id: 'tm_2', _docId: 'tm_2', captainUid: 'u1', creatorUid: 'u1' };

  it('isUserCapabilityTeam 只認 createdVia === user_capability', () => {
    expect(isUserCapabilityTeam(own)).toBe(true);
    expect(isUserCapabilityTeam(legacy)).toBe(false);
    expect(isUserCapabilityTeam({ createdVia: 'admin' })).toBe(false);
    expect(isUserCapabilityTeam(null)).toBe(false);
  });

  // 測試同步更新（12-07 俱樂部統一 F6、Q3）：取代「自建俱樂部不開放主席轉移」，不分來源都可轉（伺服器 transferUserTeam）。
  it('自建與既有俱樂部都可轉移：主席本人或 manage_all', () => {
    expect(canTransferCaptain(viewer('user', []), own)).toBe(true);
    expect(canTransferCaptain(viewer('admin', [], ['team.manage_all'], 'u9'), own)).toBe(true);
    expect(canTransferCaptain(viewer('user', []), legacy)).toBe(true);
    expect(canTransferCaptain(viewer('user', [], [], 'u9'), own)).toBe(false);
  });

  function deleter(uid: string, role: string, roleLevel: number): TeamDeleteViewer {
    return { uid, role, roleLevel, teamIds: new Set<string>(), hasPermission: () => false };
  }

  // 測試同步更新（12-07 俱樂部統一 F4）：既有俱樂部的一般用戶主席也可刪（伺服器 deleteTeam 擁有者免教練以上）。
  it('一般用戶主席可刪，不分自建／既有；非擁有者不可', () => {
    expect(canDeleteTeam(deleter('u1', 'user', 0), own)).toBe(true);
    expect(canDeleteTeam(deleter('u9', 'user', 0), own)).toBe(false);
    expect(canDeleteTeam(deleter('u1', 'user', 0), legacy)).toBe(true);
  });
});

// 12-07 俱樂部統一 §13.7：取代 canOwnerDeleteUserTeam（三欄任一、只限自建）；擁有者只認現任主席，對齊 Functions isCurrentTeamOwner。
describe('isCurrentTeamOwner（§13.7）', () => {
  it('主席非空白時只認主席，嚴格相等', () => {
    expect(isCurrentTeamOwner({ captainUid: 'u1', creatorUid: 'u2', ownerUid: 'u3' }, 'u1')).toBe(true);
    expect(isCurrentTeamOwner({ captainUid: 'u1', creatorUid: 'u2', ownerUid: 'u3' }, 'u2')).toBe(false);
    expect(isCurrentTeamOwner({ captainUid: 'u1', creatorUid: 'u2', ownerUid: 'u3' }, 'u3')).toBe(false);
    expect(isCurrentTeamOwner({ captainUid: ' u1 ' }, 'u1')).toBe(false);
  });

  it('主席空白、缺或非字串時才認建立者／擁有者', () => {
    expect(isCurrentTeamOwner({ captainUid: '  ', creatorUid: 'u2' }, 'u2')).toBe(true);
    expect(isCurrentTeamOwner({ ownerUid: 'u3' }, 'u3')).toBe(true);
    expect(isCurrentTeamOwner({ captainUid: 42 as unknown as string, creatorUid: 'u2' }, 'u2')).toBe(true);
    expect(isCurrentTeamOwner({ creatorUid: ' u2' }, 'u2')).toBe(false);
  });

  it('未登入或沒有俱樂部一律 false', () => {
    expect(isCurrentTeamOwner({ captainUid: 'u1' }, null)).toBe(false);
    expect(isCurrentTeamOwner({ captainUid: '' }, '')).toBe(false);
    expect(isCurrentTeamOwner(null, 'u1')).toBe(false);
  });
});
