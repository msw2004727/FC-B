import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ owner: 'me', scope: null as 'all' | 'connections' | null, truncated: false }));
vi.mock('./user-directory', () => ({
  getUserDirectoryOwner: () => mocks.owner,
  getUserDirectoryScope: () => mocks.scope,
  isUserDirectoryTruncated: () => mocks.truncated,
}));

import { isDirectoryCapped, isDirectoryLimited } from './directory-scope-text';

const viewer = (role: string, disabledCodes: string[] = []) => ({ uid: 'me', role, permissionSources: { disabledCodes } });

beforeEach(() => {
  mocks.owner = 'me';
  mocks.scope = null;
  mocks.truncated = false;
});

describe('灰字範圍', () => {
  it('教練以上看 member.search_all，一般用戶看 user.member.search_all', () => {
    expect(isDirectoryLimited(viewer('coach', ['member.search_all']))).toBe(true);
    expect(isDirectoryLimited(viewer('coach', ['user.member.search_all']))).toBe(false);
    expect(isDirectoryLimited(viewer('user', ['user.member.search_all']))).toBe(true);
    expect(isDirectoryLimited(viewer('user', ['member.search_all']))).toBe(false);
  });

  it('別的帳號載入的名單不算數，改看本人的關閉紀錄', () => {
    mocks.owner = 'previous';
    mocks.scope = 'connections';
    mocks.truncated = true;
    expect(isDirectoryLimited(viewer('user'))).toBe(false);
    expect(isDirectoryCapped('me')).toBe(false);
    mocks.scope = 'all';
    expect(isDirectoryLimited(viewer('user', ['user.member.search_all']))).toBe(true);
  });
});
