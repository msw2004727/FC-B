// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allList, deferred, friendList, kitUser, tick } from '@/features/events/data/directory-scope-test-kit';
import type { TeamFormProps } from './use-team-form';

const mocks = vi.hoisted(() => ({
  uid: 'me',
  auth: null as Promise<void> | null,
  callFn: vi.fn(),
  read: vi.fn(),
  members: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@/data/auth', () => ({ getCurrentUser: async () => { await mocks.auth; return { uid: mocks.uid }; } }));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn }));
vi.mock('@/features/profile/friends/friends-cache', () => ({ loadGraph: async () => ({}) }));
vi.mock('@/features/profile/data/viewer', () => ({ getSettledViewerRole: () => 'admin' }));
vi.mock('@/features/profile/data/member-search-scope', async original => ({
  ...await original<object>(),
  readMemberSearchScope: mocks.read,
}));
vi.mock('../../data/teams-repo', () => ({ loadTeamMembers: mocks.members }));
vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.toast } }));

const FAILED = { message: '資料載入失敗，請重試', tone: 'error' };
const manager = {
  uid: 'me', role: 'admin', displayName: '我',
  hasPermission: (code: string) => ['team.create', 'team.assign_coach', 'team.manage_all'].includes(code),
};
const chair = { uid: 'me', displayName: '主席', hasPermission: (code: string) => code === 'team.assign_coach' };

async function open(extra: Partial<TeamFormProps> = {}) {
  const { TeamFormModal } = await import('./TeamFormModal');
  const view = render(
    <TeamFormModal open mode="create" viewer={manager} onClose={() => undefined} onSaved={() => undefined} {...extra} />,
  );
  const input = (id: string) => document.getElementById(id) as HTMLInputElement;
  const text = (id: string) => document.getElementById(id)?.textContent ?? '';
  const type = async (value: string, id = 'ct-leader-search') => {
    await act(async () => { fireEvent.input(input(id), { target: { value } }); });
    await tick();
  };
  const focus = async (id = 'ct-leader-search') => {
    await act(async () => { input(id).blur(); input(id).focus(); });
    await tick();
  };
  return { view, input, text, type, focus };
}

const editing = (viewer: TeamFormProps['viewer'], team: Record<string, unknown> = {}) =>
  ({ mode: 'edit' as const, viewer, team: { id: 't1', captainUid: 'me', ...team } as never });

beforeEach(() => {
  vi.resetModules();
  document.documentElement.lang = 'zh-TW';
  mocks.uid = 'me';
  mocks.auth = null;
  mocks.callFn.mockReset().mockResolvedValue(allList());
  mocks.read.mockReset().mockResolvedValue('all');
  mocks.members.mockReset().mockResolvedValue([]);
  mocks.toast.mockReset();
});
afterEach(cleanup);

describe('俱樂部表單：找人範圍', () => {
  it('開關關閉後重抓還沒回來時，搜不到非好友', async () => {
    const form = await open();
    await tick();
    await form.type('甲');
    expect(form.text('ct-leader-suggest')).toContain('路人甲');
    mocks.read.mockResolvedValue('connections');
    const slow = deferred<unknown>();
    mocks.callFn.mockReturnValue(slow.promise);
    await form.focus();
    await vi.waitFor(() => expect(mocks.callFn).toHaveBeenCalledTimes(2));
    expect(form.text('ct-leader-suggest')).not.toContain('甲');
    await act(async () => { slow.resolve(friendList()); });
    await tick();
    expect(form.text('ct-leader-suggest')).toContain('好友甲');
    expect(form.text('ct-leader-suggest')).not.toContain('路人甲');
  });

  it('換帳號後開表單，看不到前一位的名單', async () => {
    mocks.uid = 'previous';
    const directory = await import('@/features/events/data/user-directory');
    await directory.loadUserDirectory();
    mocks.uid = 'me';
    mocks.auth = new Promise(() => undefined);
    const form = await open();
    await form.type('甲');
    expect(form.text('ct-leader-suggest')).toBe('');
  });

  it.each(['ct-leader-search', 'ct-coach-search'])('%s focus 重讀開關，灰字與上限提示跟著換', async (id) => {
    const form = await open();
    await tick();
    expect(form.input(id).placeholder).toBe('搜尋用戶...');
    mocks.read.mockResolvedValue('connections');
    mocks.callFn.mockResolvedValue({ ...friendList(), truncated: true });
    await form.focus(id);
    await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1));
    await tick();
    expect(form.input(id).placeholder).toBe('僅能搜尋已關注與好友的用戶...');
    await form.type('甲', id);
    expect(form.text(id.replace('search', 'suggest'))).toContain('只列出前 500 位');
  });

  it('名錄失敗後連打兩字，提示只有 1 次', async () => {
    mocks.callFn.mockRejectedValue(new Error('offline'));
    const form = await open();
    await tick();
    await form.type('甲');
    await form.type('甲甲');
    expect(mocks.callFn.mock.calls.length).toBeGreaterThan(1);
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith(FAILED);
  });

  it('名錄重試成功後帶入既有幹部名字，改過的欄位不蓋', async () => {
    mocks.callFn.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ users: [kitUser('u1', '阿一'), kitUser('u2', '阿二')], scope: 'all' });
    const form = await open(editing(manager, { leaderUids: ['u1'], coachUids: ['u2'] }));
    await tick();
    expect(form.text('ct-leaders-tags')).not.toContain('阿一');
    await act(async () => { fireEvent.click(document.querySelector('#ct-coach-tags button')!); });
    await form.type('阿');
    await tick();
    expect(form.text('ct-leaders-tags')).toContain('阿一');
    expect(form.text('ct-coach-tags')).toBe('');
  });

  it('只能選成員時成員讀取失敗：提示一次、打字安靜重試、focus 重試後恢復', async () => {
    mocks.members.mockRejectedValue(new Error('offline'));
    const form = await open(editing(chair));
    await tick();
    expect(mocks.toast.mock.calls).toEqual([[FAILED]]);
    await form.type('成');
    await form.type('成員');
    expect(mocks.members.mock.calls.length).toBeGreaterThan(1);
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    mocks.members.mockResolvedValue([{ uid: 'm', name: '成員甲' }]);
    await form.focus();
    await tick();
    expect(form.text('ct-leader-suggest')).toContain('成員甲');
    expect(mocks.toast).toHaveBeenCalledTimes(1);
  });

  it('受限的管理者成員讀取失敗也提示，focus 再失敗再提示', async () => {
    mocks.callFn.mockResolvedValue(friendList());
    mocks.members.mockRejectedValue(new Error('offline'));
    const form = await open(editing(manager));
    await tick();
    await tick();
    expect(mocks.toast.mock.calls).toEqual([[FAILED]]);
    await form.focus('ct-coach-search');
    await tick();
    expect(mocks.toast).toHaveBeenCalledTimes(2);
  });
});
