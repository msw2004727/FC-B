// 俱樂部小組權限：與共用 Rules teams/{teamId}/subgroups 同一套身分。
import { describe, expect, it } from 'vitest';
import { canManageSubgroups, canReadSubgroups, canTagSubgroups } from './club-policy';
import type { ClubViewer, TeamDoc } from './data/types';

function viewer(uid: string | null, teamIds: string[] = [], perms: string[] = []): ClubViewer {
  return { uid, teamIds: new Set(teamIds), hasPermission: (code) => perms.includes(code) };
}

const team: TeamDoc = {
  id: 'legacy-key',
  _docId: 'doc-1',
  name: '雷霆 FC',
  captainUid: 'cap',
  creatorUid: 'creator',
  ownerUid: 'owner',
  leaderUids: ['lead'],
  coachUids: ['coach'],
};

describe('俱樂部小組權限', () => {
  it('建立／改名／刪除：經理、建立者、擁有者、領隊、全站管理', () => {
    for (const uid of ['cap', 'creator', 'owner', 'lead']) expect(canManageSubgroups(viewer(uid), team)).toBe(true);
    expect(canManageSubgroups(viewer('admin', [], ['team.manage_all']), team)).toBe(true);
    expect(canManageSubgroups(viewer('coach', ['doc-1']), team)).toBe(false);
    expect(canManageSubgroups(viewer('m1', ['doc-1']), team)).toBe(false);
    expect(canManageSubgroups(viewer(null), team)).toBe(false);
  });

  it('舊 leaderUid 欄位也算領隊', () => {
    expect(canManageSubgroups(viewer('old-lead'), { id: 't', leaderUid: 'old-lead' })).toBe(true);
  });

  it('貼標：上列加教練；一般成員不行', () => {
    expect(canTagSubgroups(viewer('coach'), team)).toBe(true);
    expect(canTagSubgroups(viewer('cap'), team)).toBe(true);
    expect(canTagSubgroups(viewer('m1', ['doc-1']), team)).toBe(false);
  });

  it('讀取：teamIds 含文件代號或 id 欄位（舊俱樂部雙鍵）、幹部、全站管理；非成員與訪客不讀', () => {
    expect(canReadSubgroups(viewer('m1', ['doc-1']), team)).toBe(true);
    expect(canReadSubgroups(viewer('m2', ['legacy-key']), team)).toBe(true);
    expect(canReadSubgroups(viewer('coach'), team)).toBe(true);
    expect(canReadSubgroups(viewer('admin', [], ['team.manage_all']), team)).toBe(true);
    expect(canReadSubgroups(viewer('outsider', ['other']), team)).toBe(false);
    expect(canReadSubgroups(viewer(null), team)).toBe(false);
  });
});
