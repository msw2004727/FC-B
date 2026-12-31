// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewerView } from '@/features/profile/data/viewer';
import { allList, deferred, friendList, tick } from '../../data/directory-scope-test-kit';
import { getUserDirectory, loadUserDirectory } from '../../data/user-directory';
import { useDelegatePicker } from './use-delegate-picker';

const mocks = vi.hoisted(() => ({ callFn: vi.fn(), read: vi.fn(), auth: vi.fn() }));
vi.mock('@/data/auth', () => ({ getCurrentUser: mocks.auth }));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn }));
vi.mock('@/features/profile/friends/friends-cache', () => ({ loadGraph: async () => ({}) }));
vi.mock('@/features/profile/data/viewer', () => ({ getSettledViewerRole: () => 'user' }));
vi.mock('@/features/profile/data/member-search-scope', async original => ({
  ...await original<object>(),
  readMemberSearchScope: mocks.read,
}));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));

const viewer = {
  uid: 'me', teamIds: new Set<string>(), hasPermission: () => false, roleLevel: 0, role: 'user',
  displayName: '本人', pictureUrl: null, capabilities: ['user.activity.delegate_assign'],
  permissionSources: { rolePermissions: [], userGrants: [], customRoles: [] },
} as unknown as ViewerView;

beforeEach(() => {
  mocks.auth.mockReset().mockResolvedValue({ uid: 'me' });
  document.documentElement.lang = 'zh-TW';
  mocks.callFn.mockReset().mockResolvedValue(allList());
  mocks.read.mockReset().mockResolvedValue('all');
});
afterEach(cleanup);

describe('委託人：名單清掉時', () => {
  it('只比對目前帳號自己載入的名單', async () => {
    mocks.auth.mockResolvedValue({ uid: 'other' });
    await loadUserDirectory({ force: true });
    expect(getUserDirectory()).toHaveLength(2);
    mocks.auth.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useDelegatePicker({ viewer, existing: null }));
    await act(async () => { result.current.view.onQuery('甲'); });
    expect(result.current.view.results).toEqual([]);
    expect(result.current.view.dropdownStatus).toBe('載入用戶資料…');
  });

  it('開關關閉後重抓還沒回來時，搜不到非好友', async () => {
    const { result } = renderHook(() => useDelegatePicker({ viewer, existing: null }));
    await act(async () => { result.current.view.onQuery('甲'); });
    await tick();
    expect(result.current.view.results.map(user => user.uid)).toEqual(['s', 'f']);

    mocks.read.mockResolvedValue('connections');
    const slow = deferred<unknown>();
    mocks.callFn.mockReturnValue(slow.promise);
    await act(async () => { result.current.view.onFocus(); });
    await tick();
    await vi.waitFor(() => expect(mocks.callFn).toHaveBeenCalledTimes(2));
    expect(result.current.view.results).toEqual([]);
    expect(result.current.view.dropdownStatus).toBe('載入用戶資料…');

    await act(async () => { slow.resolve(friendList()); });
    await tick();
    expect(result.current.view.results.map(user => user.uid)).toEqual(['f']);
  });
});
