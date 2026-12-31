import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GraphView } from '@/features/profile/friends/friends-cache';

const mocks = vi.hoisted(() => ({
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  loadGraph: vi.fn(),
}));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  getDoc: mocks.getDoc,
  getDocs: mocks.getDocs,
  collection: (_db: unknown, path: string) => path,
  documentId: () => '__name__',
  where: (field: unknown, op: string, value: unknown) => ({ field, op, value }),
  query: (path: string, filter: { value: string[] }) => ({ path, filter }),
}));
vi.mock('@/features/profile/friends/friends-cache', () => ({ loadGraph: mocks.loadGraph }));

import {
  loadConnections,
  MEMBER_SEARCH_CODE,
  readMemberSearchScope,
  readUserDocs,
  selectConnections,
  USER_MEMBER_SEARCH_CODE,
} from './member-search-scope';

const snap = (data: Record<string, unknown> | null) => ({ exists: () => data !== null, data: () => data ?? undefined });

function view(entries: Record<string, { f: boolean; fr: boolean }>): GraphView {
  return { owner: 'me', entries, pendingOut: {}, pendingIn: {}, counts: { following: 0, friends: 0 }, prefs: {}, loadedAt: 0 };
}

beforeEach(() => {
  mocks.getDoc.mockReset();
  mocks.getDocs.mockReset();
  mocks.loadGraph.mockReset();
});

const ROLES = [
  { role: 'user', path: 'roleActivityCapabilities/user', code: USER_MEMBER_SEARCH_CODE },
  { role: 'reviewer', path: 'roleActivityCapabilities/user', code: USER_MEMBER_SEARCH_CODE },
  { role: 'coach', path: 'rolePermissions/coach', code: MEMBER_SEARCH_CODE },
  { role: 'captain', path: 'rolePermissions/captain', code: MEMBER_SEARCH_CODE },
  { role: 'venue_owner', path: 'rolePermissions/venue_owner', code: MEMBER_SEARCH_CODE },
  { role: 'admin', path: 'rolePermissions/admin', code: MEMBER_SEARCH_CODE },
  { role: 'custom_x', path: 'rolePermissions/custom_x', code: MEMBER_SEARCH_CODE },
];

describe.each(ROLES)('readMemberSearchScope：$role', ({ role, path, code }) => {
  it.each([
    ['沒欄位', {}, 'all'],
    ['空陣列', { disabledCodes: [] }, 'all'],
    ['含碼', { disabledCodes: [code] }, 'connections'],
  ])('%s', async (_name, data, expected) => {
    mocks.getDoc.mockResolvedValue(snap(data));
    expect(await readMemberSearchScope(role)).toBe(expected);
    expect(mocks.getDoc).toHaveBeenCalledWith(path);
  });

  it.each([[null], ['x'], [{}], [1]])('壞值 %j 丟錯', async (bad) => {
    mocks.getDoc.mockResolvedValue(snap({ disabledCodes: bad }));
    await expect(readMemberSearchScope(role)).rejects.toThrow();
  });

  it('讀取失敗往外丟', async () => {
    mocks.getDoc.mockRejectedValue(new Error('offline'));
    await expect(readMemberSearchScope(role)).rejects.toThrow('offline');
  });
});

describe('readMemberSearchScope：其他情況', () => {
  it('總管全部、訪客與空字串受限，都不讀', async () => {
    expect(await readMemberSearchScope('super_admin')).toBe('all');
    expect(await readMemberSearchScope('')).toBe('connections');
    expect(await readMemberSearchScope('guest')).toBe('connections');
    expect(mocks.getDoc).not.toHaveBeenCalled();
  });

  it('文件不存在：內建角色與審查帳號開，未知角色受限', async () => {
    mocks.getDoc.mockResolvedValue(snap(null));
    for (const role of ['user', 'reviewer', 'coach', 'admin']) expect(await readMemberSearchScope(role)).toBe('all');
    expect(await readMemberSearchScope('custom_x')).toBe('connections');
  });
});

describe('selectConnections', () => {
  const many = (count: number) => view(Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`u${i}`, { f: true, fr: false }]),
  ));

  it.each([[0, 0, false], [500, 500, false], [501, 500, true]])('%i 人', (count, size, truncated) => {
    const result = selectConnections(many(count), 'me');
    expect(result.uids).toHaveLength(size);
    expect(result.truncated).toBe(truncated);
  });

  it('只被關注、本人、空字串都不算；好友排在前面', () => {
    const result = selectConnections(view({
      follow: { f: true, fr: false },
      onlyFollowsMe: { f: false, fr: false },
      friend: { f: false, fr: true },
      me: { f: true, fr: true },
      '': { f: true, fr: true },
    }), 'me');
    expect(result.uids).toEqual(['friend', 'follow']);
  });

  it('超過上限時好友不會被擠掉', () => {
    const entries = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`u${i}`, { f: true, fr: false }]));
    const result = selectConnections(view({ ...entries, friend: { f: true, fr: true } }), 'me');
    expect(result.uids[0]).toBe('friend');
    expect(result.truncated).toBe(true);
  });

  it('loadConnections 一定重讀好友資料，失敗往外丟', async () => {
    mocks.loadGraph.mockResolvedValueOnce(view({ a: { f: true, fr: false } }));
    expect(await loadConnections('me')).toEqual({ uids: ['a'], truncated: false });
    expect(mocks.loadGraph).toHaveBeenCalledWith('me', { force: true });
    mocks.loadGraph.mockRejectedValueOnce(new Error('offline'));
    await expect(loadConnections('me')).rejects.toThrow('offline');
  });
});

describe('readUserDocs', () => {
  it('去重去空白、每批 30、不存在的略過', async () => {
    mocks.getDocs.mockImplementation(async (q: { filter: { value: string[] } }) => ({
      docs: q.filter.value.filter(id => id !== 'u1').map(id => ({ id, data: () => ({ name: id }) })),
    }));
    const ids = [...Array.from({ length: 31 }, (_, i) => `u${i}`), ' u0 ', '', ' '];
    const result = await readUserDocs(ids);
    expect(mocks.getDocs).toHaveBeenCalledTimes(2);
    expect(mocks.getDocs.mock.calls.map(call => call[0].filter.value.length)).toEqual([30, 1]);
    expect(result).toHaveLength(30);
    expect(result[0]).toEqual({ id: 'u0', data: { name: 'u0' } });
  });

  it('空清單不讀；任一批失敗就丟', async () => {
    expect(await readUserDocs([])).toEqual([]);
    expect(mocks.getDocs).not.toHaveBeenCalled();
    mocks.getDocs.mockResolvedValueOnce({ docs: [] }).mockRejectedValueOnce(new Error('offline'));
    await expect(readUserDocs(Array.from({ length: 31 }, (_, i) => `u${i}`))).rejects.toThrow('offline');
  });
});
