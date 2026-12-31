// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getUserDirectory,
  loadUserDirectory,
  searchUserDirectory,
  verifyUserDirectorySelection,
} from '@/features/events/data/user-directory';
import type { DirectoryUser, DirectoryVerification } from '@/features/events/data/user-directory';
import { useCoHostPicker } from './use-cohost-picker';
import type { CoHostPickerApi } from './use-cohost-picker';

vi.mock('@/features/events/data/user-directory', () => ({
  onUserDirectoryChange: () => () => {},
  getUserDirectoryOwner: () => 'me',
  getUserDirectoryScope: vi.fn(() => null),
  isUserDirectoryTruncated: vi.fn(() => false),
  getUserDirectory: vi.fn(),
  loadUserDirectory: vi.fn(),
  searchUserDirectory: vi.fn(),
  verifyUserDirectorySelection: vi.fn(),
}));

function user(uid: string, name = uid, displayName = name): DirectoryUser {
  return { uid, name, displayName, pictureUrl: '', role: 'user' };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

let api: CoHostPickerApi;
function Harness(props: {
  enabled: boolean;
  excludeUids: string[];
  existingCount: number;
}) {
  api = useCoHostPicker(props);
  return null;
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getUserDirectory).mockReturnValue([]);
  vi.mocked(loadUserDirectory).mockResolvedValue(true);
  vi.mocked(searchUserDirectory).mockImplementation((users, query, excluded) =>
    users.filter(item =>
      !excluded.includes(item.uid)
      && [item.name, item.displayName, item.uid]
        .some(value => value.toLowerCase().includes(query.trim().toLowerCase())),
    ).slice(0, 5),
  );
  vi.mocked(verifyUserDirectorySelection).mockImplementation(async uids => ({
    ok: true,
    // 驗證回傳目錄裡的同一位（名字一致），目錄沒有才用預設
    users: uids.map(uid => vi.mocked(getUserDirectory)().find(item => item.uid === uid) ?? user(uid)),
    missingUids: [],
    reason: '',
  }));
});
afterEach(cleanup);

describe('useCoHostPicker', () => {
  it('enabled 為 true 且第一次輸入搜尋字才載入目錄', async () => {
    const { rerender } = render(<Harness enabled={false} excludeUids={[]} existingCount={0} />);
    await flush();
    act(() => api.setQuery('a'));
    await flush();
    expect(loadUserDirectory).not.toHaveBeenCalled();
    expect(api.dirState).toBe('idle');

    rerender(<Harness enabled excludeUids={[]} existingCount={0} />);
    await flush();
    // 已輸入過搜尋字（armed），enabled 變 true 時才載入；只有空白不算
    expect(loadUserDirectory).toHaveBeenCalledTimes(1);
    expect(api.dirState).toBe('ready');
  });

  it('enabled 但還沒輸入搜尋字（或只有空白）時不載入目錄', async () => {
    render(<Harness enabled excludeUids={[]} existingCount={0} />);
    await flush();
    act(() => api.setQuery('   '));
    await flush();
    expect(loadUserDirectory).not.toHaveBeenCalled();
    expect(api.dirState).toBe('idle');
    act(() => api.setQuery('b'));
    await flush();
    expect(loadUserDirectory).toHaveBeenCalledTimes(1);
  });

  it('suggestions 排除 exclude 與已選，最多 5 筆', async () => {
    const many = Array.from({ length: 8 }, (_, i) => user(`u${i}`, `name${i}`));
    vi.mocked(getUserDirectory).mockReturnValue(many);
    render(<Harness enabled excludeUids={['u0']} existingCount={0} />);
    await flush();
    act(() => api.setQuery('name'));
    expect(api.suggestions.length).toBeLessThanOrEqual(5);
    expect(api.suggestions.every(s => s.uid !== 'u0')).toBe(true);

    let ok = false;
    await act(async () => { ok = await api.pick('u1'); });
    expect(ok).toBe(true);
    expect(api.suggestions.every(s => s.uid !== 'u1')).toBe(true);
  });

  it('pick 驗證成功加入並清空 query', async () => {
    vi.mocked(getUserDirectory).mockReturnValue([user('u1', 'AAA')]);
    render(<Harness enabled excludeUids={[]} existingCount={0} />);
    await flush();
    act(() => api.setQuery('AAA'));
    let ok = false;
    await act(async () => { ok = await api.pick('u1'); });
    expect(ok).toBe(true);
    expect(api.picked).toEqual([{ uid: 'u1', name: 'AAA' }]);
    expect(api.query).toBe('');
    expect(api.verifyFailed).toBe(false);
  });

  it('驗證失敗 → verifyFailed 並回 false', async () => {
    vi.mocked(getUserDirectory).mockReturnValue([user('u1', 'AAA')]);
    vi.mocked(verifyUserDirectorySelection).mockResolvedValueOnce({
      ok: false, users: [], missingUids: ['u1'], reason: 'missing-users',
    });
    render(<Harness enabled excludeUids={[]} existingCount={0} />);
    await flush();
    let ok = true;
    await act(async () => { ok = await api.pick('u1'); });
    expect(ok).toBe(false);
    expect(api.verifyFailed).toBe(true);
    expect(api.picked).toEqual([]);
  });

  it('remaining 0 時 pick 直接回 false、不呼叫驗證', async () => {
    vi.mocked(getUserDirectory).mockReturnValue([user('u1', 'AAA')]);
    render(<Harness enabled excludeUids={[]} existingCount={5} />);
    await flush();
    let ok = true;
    await act(async () => { ok = await api.pick('u1'); });
    expect(ok).toBe(false);
    expect(verifyUserDirectorySelection).not.toHaveBeenCalled();
  });

  it('reset 後舊驗證回應被丟棄', async () => {
    vi.mocked(getUserDirectory).mockReturnValue([user('u1', 'AAA')]);
    const d = deferred<DirectoryVerification>();
    vi.mocked(verifyUserDirectorySelection).mockReturnValueOnce(d.promise);
    render(<Harness enabled excludeUids={[]} existingCount={0} />);
    await flush();

    let pickPromise: Promise<boolean> | null = null;
    act(() => { pickPromise = api.pick('u1'); });
    act(() => { api.reset(); });

    let ok = true;
    await act(async () => {
      d.resolve({ ok: true, users: [user('u1', 'AAA')], missingUids: [], reason: '' });
      ok = await (pickPromise as Promise<boolean>);
    });
    expect(ok).toBe(false);
    expect(api.picked).toEqual([]);
  });

  it('existingCount 4 時只能選 1 位', async () => {
    const users = [user('u1', 'A', 'A'), user('u2', 'B', 'B')];
    vi.mocked(getUserDirectory).mockReturnValue(users);
    render(<Harness enabled excludeUids={[]} existingCount={4} />);
    await flush();

    let first = false;
    await act(async () => { first = await api.pick('u1'); });
    expect(first).toBe(true);

    let second = true;
    await act(async () => { second = await api.pick('u2'); });
    expect(second).toBe(false);
    expect(api.picked.map(p => p.uid)).toEqual(['u1']);
  });
});
