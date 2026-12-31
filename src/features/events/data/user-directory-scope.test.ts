import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  uid: 'viewer',
  role: 'user' as string | null,
  callFn: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  read: vi.fn<(role: string) => Promise<'all' | 'connections'>>(),
}));
vi.mock('@/data/auth', () => ({ getCurrentUser: async () => ({ uid: mocks.uid }) }));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn }));
vi.mock('@/features/profile/friends/friends-cache', () => ({ loadGraph: async () => ({}) }));
vi.mock('@/features/profile/data/viewer', () => ({ getSettledViewerRole: () => mocks.role }));
vi.mock('@/features/profile/data/member-search-scope', () => ({ readMemberSearchScope: mocks.read }));

let directory: typeof import('./user-directory');

const user = (uid: string) => ({ uid, name: uid, displayName: uid, pictureUrl: '', role: 'user' });
const all = (...uids: string[]) => ({ users: uids.map(user), scope: 'all' });
const connections = (...uids: string[]) => ({ users: uids.map(user), scope: 'connections' });
const listed = () => directory.getUserDirectory().map(item => item.uid);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(async () => {
  vi.resetModules();
  mocks.uid = 'viewer';
  mocks.role = 'user';
  mocks.callFn.mockReset();
  mocks.read.mockReset().mockResolvedValue('all');
  directory = await import('./user-directory');
});

describe('名錄範圍', () => {
  it('沒帶 scope 視為全部；沒載入過沒有範圍', async () => {
    expect(directory.getUserDirectoryScope()).toBeNull();
    mocks.callFn.mockResolvedValue({ users: [user('a')] });
    await directory.loadUserDirectory();
    expect(directory.getUserDirectoryScope()).toBe('all');
    expect(directory.isUserDirectoryTruncated()).toBe(false);
  });

  it('範圍相同沿用，改變就清空重抓', async () => {
    mocks.callFn.mockResolvedValueOnce(all('a', 'stranger'));
    await directory.loadUserDirectory();
    await directory.loadUserDirectory({ recheck: true });
    expect(mocks.callFn).toHaveBeenCalledTimes(1);

    mocks.read.mockResolvedValue('connections');
    mocks.callFn.mockResolvedValueOnce({ ...connections('a'), truncated: true });
    expect(await directory.loadUserDirectory({ recheck: true })).toBe(true);
    expect(listed()).toEqual(['a']);
    expect(directory.getUserDirectoryScope()).toBe('connections');
    expect(directory.isUserDirectoryTruncated()).toBe(true);
  });

  it('受限名單在同次開啟期間共用：打字與換欄位都不重抓', async () => {
    mocks.read.mockResolvedValue('connections');
    mocks.callFn.mockResolvedValue(connections('friend'));
    await Promise.all([directory.loadUserDirectory(), directory.loadUserDirectory()]);
    for (let field = 0; field < 3; field += 1) {
      expect(await directory.loadUserDirectory({ recheck: true })).toBe(true);
      for (let key = 0; key < 4; key += 1) expect(await directory.loadUserDirectory()).toBe(true);
    }
    expect(mocks.callFn).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledTimes(3);
    expect(listed()).toEqual(['friend']);
  });

  it('開關重新打開後，受限名單清掉改抓全部', async () => {
    mocks.callFn.mockResolvedValueOnce(connections('friend'));
    await directory.loadUserDirectory();
    mocks.read.mockResolvedValue('all');
    mocks.callFn.mockResolvedValueOnce(all('friend', 'other'));
    expect(await directory.loadUserDirectory({ recheck: true })).toBe(true);
    expect(listed()).toEqual(['friend', 'other']);
    expect(directory.getUserDirectoryScope()).toBe('all');
  });

  it('改變後重抓失敗不留舊名單；開關讀失敗也清空重抓', async () => {
    mocks.callFn.mockResolvedValueOnce(all('a', 'stranger'));
    await directory.loadUserDirectory();
    mocks.read.mockRejectedValue(new Error('offline'));
    mocks.callFn.mockRejectedValueOnce(new Error('offline'));
    expect(await directory.loadUserDirectory({ recheck: true })).toBe(false);
    expect(listed()).toEqual([]);
    expect(directory.getUserDirectoryScope()).toBeNull();
  });

  it('層級改變或還不知道層級就重抓，不讀開關', async () => {
    mocks.callFn.mockResolvedValue(all('a'));
    await directory.loadUserDirectory();
    mocks.role = 'coach';
    await directory.loadUserDirectory({ recheck: true });
    mocks.role = null;
    await directory.loadUserDirectory({ recheck: true });
    expect(mocks.callFn).toHaveBeenCalledTimes(3);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it('換帳號清空', async () => {
    mocks.callFn.mockResolvedValueOnce(connections('a'));
    await directory.loadUserDirectory();
    mocks.uid = 'other';
    mocks.callFn.mockRejectedValueOnce(new Error('offline'));
    expect(await directory.loadUserDirectory()).toBe(false);
    expect(listed()).toEqual([]);
    expect(directory.getUserDirectoryScope()).toBeNull();
  });

  it('清空前發出、之後才回來的請求丟棄', async () => {
    mocks.callFn.mockResolvedValueOnce(all('a'));
    await directory.loadUserDirectory();
    const slow = deferred<unknown>();
    mocks.callFn.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(connections('friend'));
    const old = directory.loadUserDirectory({ force: true });
    await vi.waitFor(() => expect(mocks.callFn).toHaveBeenCalledTimes(2));
    mocks.read.mockResolvedValue('connections');
    expect(await directory.loadUserDirectory({ recheck: true })).toBe(true);
    slow.resolve(all('a', 'stranger'));
    expect(await old).toBe(false);
    expect(listed()).toEqual(['friend']);
    expect(directory.getUserDirectoryScope()).toBe('connections');
  });

  it('確認不在名單裡的人，之後仍搜不到', async () => {
    mocks.callFn.mockResolvedValueOnce(connections('friend'));
    await directory.loadUserDirectory();
    mocks.callFn.mockResolvedValueOnce({ users: [user('stranger')] });
    expect((await directory.verifyUserDirectorySelection(['stranger'])).ok).toBe(true);
    expect(listed()).toEqual(['friend']);
    expect(directory.searchUserDirectory(directory.getUserDirectory(), 'stranger', [])).toEqual([]);
  });

  it('scopeUnavailable 算失敗、不寫快取；下一次重新請求成功', async () => {
    mocks.callFn.mockResolvedValueOnce({ ...connections('a'), scopeUnavailable: true });
    expect(await directory.loadUserDirectory()).toBe(false);
    expect(listed()).toEqual([]);
    expect(directory.getUserDirectoryScope()).toBeNull();
    mocks.callFn.mockResolvedValueOnce(connections('a'));
    expect(await directory.loadUserDirectory()).toBe(true);
    expect(listed()).toEqual(['a']);
  });

  it('受限名單重抓失敗保留，但下一次一定重新請求', async () => {
    mocks.callFn.mockResolvedValueOnce(connections('a'));
    await directory.loadUserDirectory();
    mocks.callFn.mockRejectedValueOnce(new Error('offline'));
    expect(await directory.loadUserDirectory({ force: true })).toBe(false);
    expect(listed()).toEqual(['a']);
    mocks.callFn.mockResolvedValueOnce(connections('a', 'b'));
    expect(await directory.loadUserDirectory()).toBe(true);
    expect(listed()).toEqual(['a', 'b']);
  });

  it('剛確認仍可看全部時，重抓失敗保留名單', async () => {
    mocks.callFn.mockResolvedValueOnce(all('a'));
    await directory.loadUserDirectory();
    mocks.callFn.mockRejectedValueOnce(new Error('offline'));
    expect(await directory.loadUserDirectory({ force: true, recheck: true })).toBe(false);
    expect(listed()).toEqual(['a']);
  });

  it('同時多次確認只讀一次，期間的一般載入等確認完', async () => {
    mocks.callFn.mockResolvedValueOnce(all('a'));
    await directory.loadUserDirectory();
    const gate = deferred<'connections'>();
    mocks.read.mockReturnValue(gate.promise);
    mocks.callFn.mockResolvedValue(connections('friend'));
    const first = directory.loadUserDirectory({ recheck: true });
    const second = directory.loadUserDirectory({ recheck: true });
    await vi.waitFor(() => expect(mocks.read).toHaveBeenCalled());
    const plain = directory.loadUserDirectory();
    gate.resolve('connections');
    expect(await Promise.all([first, second, plain])).toEqual([true, true, true]);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.callFn).toHaveBeenCalledTimes(2);
    expect(listed()).toEqual(['friend']);
  });
  it('一般載入要等開關確認完，完成時名單已是受限的', async () => {
    mocks.callFn.mockResolvedValueOnce(all('a', 'stranger'));
    await directory.loadUserDirectory();
    const gate = deferred<'connections'>();
    mocks.read.mockReturnValue(gate.promise);
    mocks.callFn.mockResolvedValue(connections('a'));
    const check = directory.loadUserDirectory({ recheck: true });
    await vi.waitFor(() => expect(mocks.read).toHaveBeenCalled());
    let done: string[] | null = null;
    const plain = directory.loadUserDirectory().then(() => { done = listed(); });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(done).toBeNull();
    gate.resolve('connections');
    await Promise.all([check, plain]);
    expect(done).toEqual(['a']);
  });

  it('確認途中換帳號，舊確認晚回不清掉新名單', async () => {
    mocks.callFn.mockResolvedValueOnce(all('a'));
    await directory.loadUserDirectory();
    const gate = deferred<'connections'>();
    mocks.read.mockReturnValueOnce(gate.promise);
    const old = directory.loadUserDirectory({ recheck: true });
    await vi.waitFor(() => expect(mocks.read).toHaveBeenCalled());
    mocks.uid = 'other';
    mocks.callFn.mockResolvedValueOnce(all('b'));
    await directory.loadUserDirectory();
    gate.resolve('connections');
    await old;
    expect(listed()).toEqual(['b']);
    expect(directory.getUserDirectoryOwner()).toBe('other');
  });

  it('清掉、成功、失敗都通知；訂閱者丟錯不影響清空；取消後不再通知', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    directory.onUserDirectoryChange(() => { throw new Error('listener'); });
    const seen: string[] = [];
    const off = directory.onUserDirectoryChange(change => { seen.push(`${change}:${listed().join()}`); });
    mocks.callFn.mockResolvedValueOnce(all('a'));
    await directory.loadUserDirectory();
    mocks.callFn.mockRejectedValueOnce(new Error('offline'));
    await directory.loadUserDirectory({ force: true });
    expect(seen).toEqual(['cleared:', 'loaded:a', 'cleared:', 'failed:']);
    off();
    mocks.callFn.mockResolvedValueOnce(all('a'));
    await directory.loadUserDirectory();
    expect(seen).toHaveLength(4);
    warn.mockRestore();
  });
});
