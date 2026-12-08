// 退回籌備入口的顯示條件真值表（對齊後端 host.ts unpublishCompetition 守衛）。
import { describe, expect, it } from 'vitest';
import { unpublishAccess, type UnpublishAccessInput } from './unpublish-access';

const FIRST = 2_000_000;
const BEFORE = FIRST - 1;

function input(partial: Partial<UnpublishAccessInput> = {}): UnpublishAccessInput {
  return {
    uid: 'uid_x',
    role: 'user',
    hostType: 'personal',
    hostTeamId: null,
    staffRoles: ['host'],
    repClubIds: [],
    status: 'published',
    hidden: false,
    deletingAt: null,
    endedAt: null,
    rostersLockedAt: null,
    firstMatchAt: FIRST,
    withdrawJob: false,
    now: BEFORE,
    ...partial,
  };
}

describe('unpublishAccess 身分', () => {
  it('個人主辦（staff host）可以', () => {
    expect(unpublishAccess(input())).toBe('ok');
  });

  it('俱樂部目前代表可以（不必是 staff）', () => {
    expect(unpublishAccess(input({ hostType: 'club', hostTeamId: 'club_a', staffRoles: [], repClubIds: ['club_a'] }))).toBe('ok');
  });

  it('管理員可以（不必是主辦）', () => {
    expect(unpublishAccess(input({ role: 'admin', staffRoles: [] }))).toBe('ok');
    expect(unpublishAccess(input({ role: 'super_admin', staffRoles: [] }))).toBe('ok');
  });

  it('協辦不行（後端 NOT_PRIMARY_HOST）', () => {
    expect(unpublishAccess(input({ staffRoles: ['coHost'] }))).toBeNull();
    expect(unpublishAccess(input({ hostType: 'club', hostTeamId: 'club_a', staffRoles: ['coHost'] }))).toBeNull();
  });

  it('俱樂部前代表（staff 仍有 host）不行', () => {
    expect(unpublishAccess(input({ hostType: 'club', hostTeamId: 'club_a', staffRoles: ['host'], repClubIds: [] }))).toBeNull();
  });

  it('一般用戶、未登入不行', () => {
    expect(unpublishAccess(input({ staffRoles: [] }))).toBeNull();
    expect(unpublishAccess(input({ uid: null }))).toBeNull();
    expect(unpublishAccess(input({ uid: null, role: 'admin' }))).toBeNull();
  });
});

describe('unpublishAccess 狀態', () => {
  it('published、postponed 可以；draft、cancelled 不行', () => {
    expect(unpublishAccess(input({ status: 'postponed' }))).toBe('ok');
    expect(unpublishAccess(input({ status: 'draft' }))).toBeNull();
    expect(unpublishAccess(input({ status: 'cancelled' }))).toBeNull();
  });

  it('下架：主辦不行、管理員可以', () => {
    expect(unpublishAccess(input({ hidden: true }))).toBeNull();
    expect(unpublishAccess(input({ hidden: true, role: 'admin', staffRoles: [] }))).toBe('ok');
  });

  it('名單已鎖定：入口照樣出現但是 locked（管理員也一樣）', () => {
    expect(unpublishAccess(input({ rostersLockedAt: 1 }))).toBe('locked');
    expect(unpublishAccess(input({ rostersLockedAt: 1, role: 'admin', staffRoles: [] }))).toBe('locked');
  });

  it('首場時間到了（含剛好等於）不行，管理員也一樣', () => {
    expect(unpublishAccess(input({ now: FIRST }))).toBeNull();
    expect(unpublishAccess(input({ now: FIRST + 1 }))).toBeNull();
    expect(unpublishAccess(input({ now: FIRST, role: 'admin', staffRoles: [] }))).toBeNull();
    expect(unpublishAccess(input({ now: FIRST, rostersLockedAt: 1 }))).toBeNull();
  });

  it('已結束、刪除中、有退件工作在跑都不行', () => {
    expect(unpublishAccess(input({ endedAt: 1 }))).toBeNull();
    expect(unpublishAccess(input({ deletingAt: 1 }))).toBeNull();
    expect(unpublishAccess(input({ withdrawJob: true }))).toBeNull();
    expect(unpublishAccess(input({ withdrawJob: true, role: 'admin', staffRoles: [] }))).toBeNull();
  });
});
