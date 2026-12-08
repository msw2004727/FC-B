import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getDocs: vi.fn(),
  where: vi.fn((field: unknown, op: string, value: unknown) => ({ field, op, value })),
  query: vi.fn((_col: unknown, w: unknown) => w),
}));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ name }),
  documentId: () => '__id__',
  getDocs: mocks.getDocs,
  query: mocks.query,
  where: mocks.where,
  doc: vi.fn(),
  getDoc: vi.fn(),
}));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));

import { _resetPublicProfileCacheForTest, peekPublicSummary, primePublicSummaries } from './public-profile-cache';

function snapOf(ids: string[]) {
  return { docs: ids.map((id) => ({ id, data: () => ({ totalCount: 3, completedCount: 2, attendRate: 50 }) })) };
}

beforeEach(() => {
  _resetPublicProfileCacheForTest();
  mocks.getDocs.mockReset();
  mocks.where.mockClear();
});

describe('primePublicSummaries（好友列表三格統計）', () => {
  it('每 30 人一組 in 查詢；有文件與沒文件的都寫快取', async () => {
    const uids = Array.from({ length: 31 }, (_, i) => `u${i}`);
    mocks.getDocs.mockImplementation(async (w: { value: string[] }) => snapOf(w.value.filter((id) => id !== 'u1')));
    await primePublicSummaries([...uids, 'u0']);
    expect(mocks.getDocs).toHaveBeenCalledTimes(2);
    expect(mocks.where.mock.calls.map((c) => (c[2] as string[]).length)).toEqual([30, 1]);
    expect(mocks.where.mock.calls[0]?.[1]).toBe('in');
    expect(peekPublicSummary('u0')).not.toBeNull();
    expect(peekPublicSummary('u1')).not.toBeNull();
    expect(peekPublicSummary('u30')).not.toBeNull();
  });

  it('快取內的不重讀；同時呼叫共用進行中的查詢', async () => {
    mocks.getDocs.mockImplementation(async (w: { value: string[] }) => snapOf(w.value));
    await primePublicSummaries(['a']);
    expect(mocks.getDocs).toHaveBeenCalledTimes(1);
    await Promise.all([primePublicSummaries(['a', 'b']), primePublicSummaries(['b'])]);
    expect(mocks.getDocs).toHaveBeenCalledTimes(2);
    expect(mocks.where.mock.calls[1]?.[2]).toEqual(['b']);
  });

  it('讀取失敗不寫快取、整體 reject，下次重讀', async () => {
    mocks.getDocs.mockRejectedValueOnce(new Error('x'));
    await expect(primePublicSummaries(['a'])).rejects.toThrow('x');
    expect(peekPublicSummary('a')).toBeNull();
    mocks.getDocs.mockImplementation(async (w: { value: string[] }) => snapOf(w.value));
    await primePublicSummaries(['a']);
    expect(mocks.getDocs).toHaveBeenCalledTimes(2);
    expect(peekPublicSummary('a')).not.toBeNull();
  });
});
