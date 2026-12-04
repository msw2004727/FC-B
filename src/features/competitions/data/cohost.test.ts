import { describe, expect, it } from 'vitest';
import type { StaffAssignment } from './types';
import {
  canManageCoHosts,
  coHostList,
  coHostRemaining,
  pickerExclude,
} from './cohost';

function staff(uid: string, roles: StaffAssignment['roles']): StaffAssignment {
  return { uid, roles, matchIds: [], expiresAt: null };
}

describe('coHostList', () => {
  it('只留 coHost、self 標記、名字 map 沒就用 fallback', () => {
    const list = [
      staff('a', ['host']),
      staff('b', ['coHost']),
      staff('c', ['coHost', 'scorer']),
      staff('d', ['scorer']),
    ];
    const names = new Map<string, string>([['b', '小明']]);
    const out = coHostList(list, names, 'c', '（未知）');
    expect(out.map(x => x.uid)).toEqual(['b', 'c']);
    expect(out[0]).toEqual({ uid: 'b', name: '小明', self: false });
    expect(out[1]).toEqual({ uid: 'c', name: '（未知）', self: true });
  });
});

describe('canManageCoHosts', () => {
  it('只有 host、staffOpen、未結束三者都成立才可管理', () => {
    expect(canManageCoHosts({ viewer: 'host', staffOpen: true, endedAt: null })).toBe(true);
    expect(canManageCoHosts({ viewer: 'coHost', staffOpen: true, endedAt: null })).toBe(false);
    expect(canManageCoHosts({ viewer: null, staffOpen: true, endedAt: null })).toBe(false);
    expect(canManageCoHosts({ viewer: 'host', staffOpen: false, endedAt: null })).toBe(false);
    expect(canManageCoHosts({ viewer: 'host', staffOpen: true, endedAt: 1_700_000_000_000 })).toBe(false);
  });
});

describe('pickerExclude', () => {
  it('自己最先、host 與 coHost 都排除、去重', () => {
    const list = [
      staff('a', ['host']),
      staff('b', ['coHost']),
      staff('b', ['coHost']),
      staff('c', ['scorer']),
    ];
    expect(pickerExclude('self', list)).toEqual(['self', 'a', 'b']);
  });
});

describe('coHostRemaining', () => {
  it('6→0', () => expect(coHostRemaining(6)).toBe(0));
  it('3→2', () => expect(coHostRemaining(3)).toBe(2));
});
