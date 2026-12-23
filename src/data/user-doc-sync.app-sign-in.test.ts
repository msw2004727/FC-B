import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// App 憑證登入（A2）沒有 LIFF 登入：會員文件的名字與頭像不動，只補最後登入時間。
const TS = { __sentinel: 'serverTimestamp' };
const fs = vi.hoisted(() => ({
  doc: vi.fn((_db: unknown, col: string, id: string, ...rest: string[]) => ({ path: [col, id, ...rest].join('/') })),
  collection: vi.fn((_db: unknown, col: string) => ({ col })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  limit: vi.fn((n: number) => ({ limit: n })),
  query: vi.fn((...parts: unknown[]) => ({ parts })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  serverTimestamp: vi.fn(),
}));
const liffState = vi.hoisted(() => ({ ready: null as unknown, ensure: vi.fn() }));

vi.mock('firebase/firestore', () => fs);
vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(async () => ({ db: {}, auth: { currentUser: { uid: 'U1' } } })),
}));
vi.mock('./liff-init', () => ({
  getReadyLiff: () => liffState.ready,
  ensureLiffInit: liffState.ensure,
}));

import { _resetUserDocSyncForTest, syncUserDoc } from './user-doc-sync';

const NOW = Date.UTC(2026, 11, 23, 6, 0, 0);
const loggedOutLiff = () => ({
  isLoggedIn: () => false,
  getProfile: vi.fn(async () => { throw new Error('not logged in'); }),
  getDecodedIDToken: () => null,
});
const existing = {
  exists: () => true,
  data: () => ({
    uid: 'U1', displayName: '假名', pictureUrl: 'https://p.example/old', photoURL: 'https://p.example/old',
    lastLogin: { toMillis: () => NOW - 60 * 60_000 },
  }),
};
const missing = { exists: () => false, data: () => undefined };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  for (const fn of Object.values(fs)) fn.mockClear();
  fs.getDoc.mockReset();
  fs.getDocs.mockReset().mockResolvedValue({ docs: [] });
  fs.setDoc.mockReset().mockResolvedValue(undefined);
  fs.updateDoc.mockReset().mockResolvedValue(undefined);
  fs.serverTimestamp.mockReturnValue(TS);
  liffState.ready = null;
  liffState.ensure.mockReset().mockResolvedValue(loggedOutLiff());
  localStorage.clear();
  _resetUserDocSyncForTest();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('沒有 LIFF 登入的會員文件同步', () => {
  it.each([
    ['LIFF 未初始化', () => null],
    ['LIFF 已初始化但未登入', loggedOutLiff],
  ])('已有文件（%s）：只寫 lastLogin，名字與頭像不在寫入內容', async (_label, ready) => {
    liffState.ready = ready();
    fs.getDoc.mockResolvedValue(existing);

    await expect(syncUserDoc('U1')).resolves.toBe('updated');

    expect(fs.updateDoc).toHaveBeenCalledTimes(1);
    const [ref, payload] = fs.updateDoc.mock.calls[0]!;
    expect(ref).toEqual({ path: 'users/U1' });
    expect(payload).toEqual({ lastLogin: TS });
    for (const key of ['displayName', 'pictureUrl', 'photoURL']) expect(payload).not.toHaveProperty(key);
    expect(fs.setDoc).not.toHaveBeenCalled();
  });

  it('沒有文件：不建立文件', async () => {
    fs.getDoc.mockResolvedValue(missing);
    await expect(syncUserDoc('U1')).rejects.toMatchObject({ reason: 'line-profile-unavailable' });
    expect(fs.setDoc).not.toHaveBeenCalled();
    expect(fs.updateDoc).not.toHaveBeenCalled();
  });
});
