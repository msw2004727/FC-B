import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// iOS App 登入存下的暱稱頭像拿來建檔與更新。
const TS = { __sentinel: 'serverTimestamp' };
const fs = vi.hoisted(() => ({
  doc: vi.fn((_db: unknown, col: string, id: string, ...rest: string[]) => ({ path: [col, id, ...rest].join('/') })),
  collection: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  serverTimestamp: vi.fn(),
}));
const ensure = vi.hoisted(() => vi.fn());
vi.mock('firebase/firestore', () => fs);
vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(async () => ({ db: {}, auth: { currentUser: { uid: 'U1' } } })),
}));
vi.mock('./liff-init', () => ({ getReadyLiff: () => null, ensureLiffInit: ensure }));

import { APP_PROFILE_KEY, saveAppProfile } from './app-profile';
import {
  _resetUserDocSyncForTest, startUserDocSync, syncUserDoc, USER_DOC_FAILED_KEY_PREFIX, USER_DOC_SYNCED_KEY,
} from './user-doc-sync';

const NOW = Date.UTC(2026, 11, 24, 6, 0, 0);
const APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile/15E148 ToosterXiOS/1.0';
const missing = { exists: () => false, data: () => undefined };
const existing = {
  exists: () => true,
  data: () => ({ uid: 'U1', displayName: '舊名', pictureUrl: 'https://p.example/old', lastLogin: { toMillis: () => NOW - 60_000 } }),
};
const stored = () => localStorage.getItem(APP_PROFILE_KEY);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP);
  for (const fn of Object.values(fs)) fn.mockClear();
  fs.getDoc.mockReset().mockResolvedValue(missing);
  fs.getDocs.mockReset().mockResolvedValue({ docs: [] });
  fs.setDoc.mockReset().mockResolvedValue(undefined);
  fs.updateDoc.mockReset().mockResolvedValue(undefined);
  fs.serverTimestamp.mockReturnValue(TS);
  ensure.mockReset();
  localStorage.clear();
  _resetUserDocSyncForTest();
});
afterEach(() => {
  expect(ensure).not.toHaveBeenCalled(); // App 內一律不載入 LIFF
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('新會員', () => {
  it('用存下的暱稱頭像建檔，只建一份，成功後刪除暫存', async () => {
    saveAppProfile('U1', { displayName: '假名', pictureUrl: 'https://p.example/a' });
    await expect(syncUserDoc('U1')).resolves.toBe('created');
    expect(fs.setDoc).toHaveBeenCalledTimes(1);
    expect(fs.setDoc.mock.calls[0]![0]).toEqual({ path: 'users/U1' });
    expect(fs.setDoc.mock.calls[0]![1]).toMatchObject({
      uid: 'U1', lineUserId: 'U1', displayName: '假名', pictureUrl: 'https://p.example/a', role: 'user',
    });
    expect(stored()).toBeNull();
  });

  it('沒有暱稱與頭像：照網站現有建檔', async () => {
    saveAppProfile('U1', { displayName: ' ', pictureUrl: 'http://p.example/a' });
    await expect(syncUserDoc('U1')).resolves.toBe('created');
    expect(fs.setDoc.mock.calls[0]![1]).toMatchObject({ displayName: 'U1', pictureUrl: null });
  });

  it('途中斷網：暫存留著，下次開啟接著做完', async () => {
    saveAppProfile('U1', { displayName: '假名', pictureUrl: null });
    fs.setDoc.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
    await expect(syncUserDoc('U1')).rejects.toThrow('offline');
    expect(stored()).not.toBeNull();
    _resetUserDocSyncForTest();
    await expect(syncUserDoc('U1')).resolves.toBe('created');
    expect(stored()).toBeNull();
  });

  it('沒有暫存（舊版 App）：不建檔，記暫時失敗', async () => {
    await expect(syncUserDoc('U1')).rejects.toMatchObject({ reason: 'line-profile-unavailable' });
    expect(fs.setDoc).not.toHaveBeenCalled();
    expect(localStorage.getItem(`${USER_DOC_FAILED_KEY_PREFIX}U1`)).toBeNull();
  });

  it('別人的暫存：不採用並刪除', async () => {
    saveAppProfile('U2', { displayName: '別人', pictureUrl: null });
    await expect(syncUserDoc('U1')).rejects.toMatchObject({ reason: 'line-profile-unavailable' });
    expect(fs.setDoc).not.toHaveBeenCalled();
    expect(stored()).toBeNull();
  });
});

describe('已有會員文件', () => {
  beforeEach(() => { fs.getDoc.mockResolvedValue(existing); });

  it('更新暱稱頭像後刪除暫存；十分鐘內同步過也照做', async () => {
    localStorage.setItem(USER_DOC_SYNCED_KEY, `U1|${NOW - 1000}`);
    saveAppProfile('U1', { displayName: '新名', pictureUrl: 'https://p.example/new' });
    await expect(syncUserDoc('U1')).resolves.toBe('updated');
    expect(fs.updateDoc.mock.calls[0]![1]).toEqual({ displayName: '新名', pictureUrl: 'https://p.example/new' });
    expect(stored()).toBeNull();
  });

  it.each([
    ['暱稱頭像都沒有', { displayName: null, pictureUrl: null }],
    ['空物件', {}],
    ['只有頭像', { displayName: ' ', pictureUrl: 'https://p.example/new' }],
  ])('%s：當成沒有個人資料，暱稱頭像都不動，暫存照樣刪除', async (_name, profile) => {
    saveAppProfile('U1', profile);
    await expect(syncUserDoc('U1')).resolves.toBe('unchanged');
    expect(fs.updateDoc).not.toHaveBeenCalled();
    expect(stored()).toBeNull();
  });

  it('沒有暱稱、超過十分鐘：只補最後登入時間', async () => {
    fs.getDoc.mockResolvedValue({
      exists: () => true, data: () => ({ ...existing.data(), lastLogin: { toMillis: () => NOW - 11 * 60_000 } }),
    });
    saveAppProfile('U1', { displayName: null, pictureUrl: null });
    await expect(syncUserDoc('U1')).resolves.toBe('updated');
    expect(fs.updateDoc.mock.calls[0]![1]).toEqual({ lastLogin: TS });
    expect(stored()).toBeNull();
  });

  it('有暱稱、沒頭像：照網站現況，頭像一起更新', async () => {
    saveAppProfile('U1', { displayName: '新名', pictureUrl: null });
    await expect(syncUserDoc('U1')).resolves.toBe('updated');
    expect(fs.updateDoc.mock.calls[0]![1]).toEqual({ displayName: '新名', pictureUrl: null });
  });

  it('別人的暫存：不寫入', async () => {
    saveAppProfile('U2', { displayName: '別人', pictureUrl: null });
    await expect(syncUserDoc('U1')).resolves.toBe('unchanged');
    expect(fs.updateDoc).not.toHaveBeenCalled();
  });
});

it('先前確定失敗過：剛用 App 登入可重試一次，之後照樣等待', async () => {
  localStorage.setItem(`${USER_DOC_FAILED_KEY_PREFIX}U1`, String(NOW - 1000));
  saveAppProfile('U1', { displayName: '假名', pictureUrl: null });
  fs.getDocs.mockResolvedValue({ docs: [{ data: () => ({ teamId: 'T1' }) }] });
  await expect(syncUserDoc('U1')).rejects.toMatchObject({ reason: 'legacy-not-migratable:has-team' });
  await expect(syncUserDoc('U1')).resolves.toBe('backoff');
});

it('失敗紀錄不含代號與暱稱', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  saveAppProfile('U1', { displayName: '假名', pictureUrl: null });
  fs.setDoc.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
  await startUserDocSync('U1');
  expect(warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/假名|U1/);
});
