// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allList, deferred, friendList, tick } from '@/features/events/data/directory-scope-test-kit';
import { loadUserDirectory } from '@/features/events/data/user-directory';
import { CoHostPickField } from './cohost-pick-field';

const mocks = vi.hoisted(() => ({ callFn: vi.fn(), read: vi.fn() }));
vi.mock('@/data/auth', () => ({ getCurrentUser: async () => ({ uid: 'me' }) }));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn }));
vi.mock('@/features/profile/friends/friends-cache', () => ({ loadGraph: async () => ({}) }));
vi.mock('@/features/profile/data/viewer', () => ({
  useViewer: () => ({ uid: 'me', role: 'user' }),
  getSettledViewerRole: () => 'user',
}));
vi.mock('@/features/profile/data/member-search-scope', async original => ({
  ...await original<object>(),
  readMemberSearchScope: mocks.read,
}));

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
  mocks.callFn.mockReset().mockResolvedValue(allList());
  mocks.read.mockReset().mockResolvedValue('all');
});
afterEach(cleanup);

describe('協辦人：名單清掉時', () => {
  it('開關關閉後重抓還沒回來時，搜不到非好友', async () => {
    const view = render(<CoHostPickField ct={k => k} value={[]} onChange={() => undefined} excludeUids={[]} />);
    const input = view.container.querySelector<HTMLInputElement>('.cpco-find input')!;
    await act(async () => { fireEvent.input(input, { target: { value: '甲' } }); });
    await tick();
    expect(view.container.textContent).toContain('路人甲');

    mocks.read.mockResolvedValue('connections');
    const slow = deferred<unknown>();
    mocks.callFn.mockReturnValue(slow.promise);
    await act(async () => { fireEvent.focusIn(input); input.focus(); });
    await tick();
    await vi.waitFor(() => expect(mocks.callFn).toHaveBeenCalledTimes(2));
    expect(view.container.textContent).not.toContain('路人甲');
    expect(view.container.textContent).toContain('cohostLoading');

    await act(async () => { slow.resolve(friendList()); });
    await tick();
    expect(view.container.textContent).toContain('好友甲');
    expect(view.container.textContent).not.toContain('路人甲');
  });

  it('別處清掉並載入新名單，手上這份跟著換', async () => {
    const view = render(<CoHostPickField ct={k => k} value={[]} onChange={() => undefined} excludeUids={[]} />);
    const input = view.container.querySelector<HTMLInputElement>('.cpco-find input')!;
    await act(async () => { fireEvent.input(input, { target: { value: '甲' } }); });
    await tick();
    mocks.read.mockResolvedValue('connections');
    mocks.callFn.mockResolvedValue(friendList());
    await act(async () => { await loadUserDirectory({ recheck: true }); });
    expect(view.container.textContent).toContain('好友甲');
    expect(view.container.textContent).not.toContain('路人甲');
  });
});
