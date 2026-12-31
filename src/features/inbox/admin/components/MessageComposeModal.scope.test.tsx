import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn<() => Promise<{ uid: string }>>(),
  callFn: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  read: vi.fn<(role: string) => Promise<'all' | 'connections'>>(),
}));
vi.mock('@/data/auth', () => ({ getCurrentUser: mocks.auth }));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn }));
vi.mock('@/features/profile/friends/friends-cache', () => ({ loadGraph: async () => ({}) }));
vi.mock('@/features/profile/data/viewer', () => ({ getSettledViewerRole: () => 'admin' }));
vi.mock('@/features/profile/data/member-search-scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/features/profile/data/member-search-scope')>(),
  readMemberSearchScope: mocks.read,
}));
vi.mock('@/features/clubs/data/teams-repo', () => ({ loadTeams: vi.fn(async () => []) }));

const user = (uid: string, name: string) => ({ uid, name, displayName: name, pictureUrl: '', role: 'user' });
const HINT = '僅能搜尋已關注與好友的用戶...';

async function flush(): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

async function open() {
  const { MessageComposeModal } = await import('./MessageComposeModal');
  const view = render(
    <MessageComposeModal
      viewer={{ uid: 'me', role: 'admin', displayName: '我', hasPermission: () => true }}
      onClose={() => undefined}
      onSaved={() => undefined}
    />,
  );
  const select = view.container.ownerDocument.getElementById('msg-target') as HTMLSelectElement;
  await act(async () => {
    select.value = 'individual';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const input = () => document.getElementById('msg-individual-target') as HTMLInputElement;
  const dropdown = () => document.getElementById('msg-user-dropdown')!.textContent ?? '';
  const type = async (value: string) => {
    await act(async () => { fireEvent.input(input(), { target: { value } }); });
    await flush();
  };
  const focus = async () => {
    await act(async () => { input().blur(); input().focus(); });
    await flush();
  };
  return { input, dropdown, type, focus };
}

beforeEach(() => {
  vi.resetModules();
  document.documentElement.lang = 'zh-TW';
  mocks.auth.mockReset().mockResolvedValue({ uid: 'me' });
  mocks.callFn.mockReset();
  mocks.read.mockReset().mockResolvedValue('all');
});
afterEach(cleanup);

describe('站內信單一收件人：找人範圍', () => {
  it('只比對目前帳號自己載入的名單', async () => {
    mocks.auth.mockResolvedValue({ uid: 'other' });
    mocks.callFn.mockResolvedValue({ users: [user('s', '路人甲')], scope: 'all' });
    const directory = await import('@/features/events/data/user-directory');
    await directory.loadUserDirectory();
    expect(directory.getUserDirectory()).toHaveLength(1);
    mocks.auth.mockReturnValue(new Promise(() => undefined));
    const modal = await open();
    await modal.type('甲');
    expect(modal.dropdown()).not.toBe('');
    expect(modal.dropdown()).not.toContain('路人甲');
  });

  it('先在別處載入過全部名單，開關關閉後 focus 就不留舊範圍', async () => {
    mocks.callFn.mockResolvedValueOnce({ users: [user('s', '路人甲'), user('f', '好友甲')], scope: 'all' });
    const directory = await import('@/features/events/data/user-directory');
    await directory.loadUserDirectory();
    mocks.read.mockResolvedValue('connections');
    mocks.callFn.mockResolvedValue({ users: [user('f', '好友甲')], scope: 'connections', truncated: true });
    const modal = await open();
    await modal.focus();
    await vi.waitFor(() => expect(mocks.callFn).toHaveBeenCalledTimes(2));
    await flush();
    expect(modal.input().placeholder).toBe(HINT);
    await modal.type('甲');
    expect(modal.dropdown()).toContain('好友甲');
    expect(modal.dropdown()).not.toContain('路人甲');
    expect(modal.dropdown()).toContain('只列出前 500 位');
    await modal.type('沒有');
    expect(modal.dropdown()).toContain('找不到符合的好友或關注');
  });

  it('載入失敗顯示共用文字，再 focus 重試成功', async () => {
    mocks.callFn.mockRejectedValue(new Error('offline'));
    const modal = await open();
    await modal.type('甲');
    expect(modal.dropdown()).toContain('資料載入失敗，請重試');
    mocks.callFn.mockResolvedValue({ users: [user('f', '好友甲')], scope: 'connections' });
    await modal.focus();
    expect(modal.dropdown()).toContain('好友甲');
    expect(modal.input().placeholder).toBe(HINT);
  });
  it('開關關閉後重抓還沒回來時，搜不到非好友', async () => {
    mocks.callFn.mockResolvedValue({ users: [user('s', '路人甲'), user('f', '好友甲')], scope: 'all' });
    const modal = await open();
    await modal.type('甲');
    expect(modal.dropdown()).toContain('路人甲');
    mocks.read.mockResolvedValue('connections');
    let done!: (value: unknown) => void;
    mocks.callFn.mockReturnValue(new Promise(resolve => { done = resolve; }));
    await modal.focus();
    await vi.waitFor(() => expect(mocks.callFn).toHaveBeenCalledTimes(2));
    expect(modal.dropdown()).not.toContain('路人甲');
    expect(modal.dropdown()).toMatch(/載入|loadingUsers/);
    await act(async () => { done({ users: [user('f', '好友甲')], scope: 'connections' }); });
    await flush();
    expect(modal.dropdown()).toContain('好友甲');
    expect(modal.dropdown()).not.toContain('路人甲');
  });
});
