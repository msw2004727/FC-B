import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Apple 會員的會員文件：只看登入憑證的標記決定要不要建檔。
const TS = { __sentinel: 'serverTimestamp' };
const fs = vi.hoisted(() => ({
  doc: vi.fn((_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` })),
  collection: vi.fn(() => ({})), where: vi.fn(() => ({})), limit: vi.fn(() => ({})), query: vi.fn(() => ({})),
  getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn(), serverTimestamp: vi.fn(),
}));
const h = vi.hoisted(() => ({ ensure: vi.fn(), tokenResult: vi.fn(), user: { uid: 'U1' } as { uid: string } | null }));
vi.mock('firebase/firestore', () => fs);
vi.mock('firebase/auth', () => ({ getIdTokenResult: h.tokenResult }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {}, auth: { get currentUser() { return h.user; } } }) }));
vi.mock('./liff-init', () => ({ getReadyLiff: () => null, ensureLiffInit: h.ensure }));

import { saveAppProfile } from './app-profile';
import { APPLE_MEMBER_NAME, buildAppleUserDoc } from './user-doc-payload';
import { _resetUserDocSyncForTest, syncUserDoc, USER_DOC_FAILED_KEY_PREFIX } from './user-doc-sync';

const NOW = Date.UTC(2026, 11, 24, 6, 0, 0);
const APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile/15E148 ToosterXiOS/1.0';

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP);
  for (const fn of Object.values(fs)) fn.mockClear();
  fs.getDoc.mockReset().mockResolvedValue({ exists: () => false, data: () => undefined });
  fs.getDocs.mockReset().mockResolvedValue({ docs: [] });
  fs.setDoc.mockReset().mockResolvedValue(undefined);
  fs.updateDoc.mockReset().mockResolvedValue(undefined);
  fs.serverTimestamp.mockReturnValue(TS);
  h.ensure.mockReset();
  h.tokenResult.mockReset().mockResolvedValue({ claims: { authSource: 'apple' } });
  h.user = { uid: 'U1' };
  localStorage.clear();
  _resetUserDocSyncForTest();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('沒有會員文件', () => {
  it('Apple 會員：建檔；沒有 lineUserId 與頭像欄位；不查舊資料、不載入 LIFF', async () => {
    await expect(syncUserDoc('U1')).resolves.toBe('created');
    expect(fs.setDoc).toHaveBeenCalledTimes(1);
    const [ref, payload] = fs.setDoc.mock.calls[0]! as [unknown, Record<string, unknown>];
    expect(ref).toEqual({ path: 'users/U1' });
    expect(payload).toEqual({
      uid: 'U1', displayName: '新會員', role: 'user', exp: 0, level: 1,
      gender: null, birthday: null, region: null, sports: null,
      teamId: null, teamName: null, titleBig: null, titleNormal: null,
      totalGames: 0, completedGames: 0, attendanceRate: 0, badgeCount: 0,
      createdAt: TS, lastLogin: TS,
    });
    for (const key of ['lineUserId', 'pictureUrl', 'photoURL']) expect(Object.hasOwn(payload, key)).toBe(false);
    expect(fs.getDocs).not.toHaveBeenCalled();
    expect(h.ensure).not.toHaveBeenCalled();
  });

  it.each([
    ['沒有標記', () => h.tokenResult.mockResolvedValue({ claims: {} })],
    ['標記是別的', () => h.tokenResult.mockResolvedValue({ claims: { authSource: 'line' } })],
    ['讀不到標記', () => h.tokenResult.mockRejectedValue(new Error('offline'))],
  ])('%s：不建檔，下次再試', async (_name, setup) => {
    setup();
    await expect(syncUserDoc('U1')).rejects.toMatchObject({ reason: 'line-profile-unavailable' });
    expect(fs.setDoc).not.toHaveBeenCalled();
    expect(localStorage.getItem(`${USER_DOC_FAILED_KEY_PREFIX}U1`)).toBeNull();
  });

  it('讀標記期間換了人：不寫', async () => {
    h.tokenResult.mockImplementation(async () => { h.user = { uid: 'U2' }; return { claims: { authSource: 'apple' } }; });
    await expect(syncUserDoc('U1')).rejects.toMatchObject({ reason: 'auth-uid-mismatch' });
    expect(fs.setDoc).not.toHaveBeenCalled();
  });

  it('建檔途中斷網：下次開啟補建', async () => {
    fs.setDoc.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
    await expect(syncUserDoc('U1')).rejects.toThrow('offline');
    _resetUserDocSyncForTest();
    await expect(syncUserDoc('U1')).resolves.toBe('created');
  });

  it('LINE 登入（有 App 存的資料）與 App 以外：不讀標記', async () => {
    saveAppProfile('U1', { displayName: '假名', pictureUrl: null });
    await expect(syncUserDoc('U1')).resolves.toBe('created');
    expect(fs.setDoc.mock.calls[0]![1]).toMatchObject({ lineUserId: 'U1', displayName: '假名' });
    localStorage.clear();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone) Safari/604.1');
    h.ensure.mockResolvedValue(null);
    await expect(syncUserDoc('U1')).rejects.toMatchObject({ reason: 'line-profile-unavailable' });
    expect(h.tokenResult).not.toHaveBeenCalled();
  });
});

it('已有會員文件：改過的暱稱不動，只補最後登入時間', async () => {
  fs.getDoc.mockResolvedValue({ exists: () => true, data: () => ({ uid: 'U1', displayName: '我改的', lastLogin: { toMillis: () => NOW - 11 * 60_000 } }) });
  await expect(syncUserDoc('U1')).resolves.toBe('updated');
  expect(fs.updateDoc.mock.calls[0]![1]).toEqual({ lastLogin: TS });
  expect(h.tokenResult).not.toHaveBeenCalled();
});

it('預設暱稱固定', () => {
  expect(buildAppleUserDoc('U1', TS).displayName).toBe(APPLE_MEMBER_NAME);
});
