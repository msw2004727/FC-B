import { describe, expect, it } from 'vitest';
import { cpRosterRolesOf } from './cp-repo';

describe('cpRosterRolesOf', () => {
  it('非陣列一律回空', () => {
    for (const raw of [undefined, null, 'host', {}]) {
      expect(cpRosterRolesOf(raw)).toEqual([]);
    }
  });

  it('只留白名單值、去重、照固定順序', () => {
    expect(cpRosterRolesOf(['scorer', 'host', 'x', 'host', 3])).toEqual(['host', 'scorer']);
    expect(cpRosterRolesOf(['coHost', 'referee'])).toEqual(['coHost', 'referee']);
  });
});
