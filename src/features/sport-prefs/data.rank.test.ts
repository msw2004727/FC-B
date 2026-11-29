import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFirebase: vi.fn<(...args: unknown[]) => unknown>(),
  doc: vi.fn<(...args: unknown[]) => unknown>(),
  getDoc: vi.fn<(...args: unknown[]) => unknown>(),
}));

vi.mock('@/data/firebase', () => ({
  getFirebase: (...a: unknown[]) => mocks.getFirebase(...a),
}));

vi.mock('firebase/firestore', () => ({
  doc: (...a: unknown[]) => mocks.doc(...a),
  getDoc: (...a: unknown[]) => mocks.getDoc(...a),
}));

import { loadSportRank, _resetSportPrefsDataForTest } from './data';

function snap(exists: boolean, data?: unknown): { exists: () => boolean; data: () => unknown } {
  return {
    exists: () => exists,
    data: () => data,
  };
}

describe('sport-prefs/data loadSportRank', () => {
  beforeEach(() => {
    _resetSportPrefsDataForTest();
    mocks.getFirebase.mockReset();
    mocks.doc.mockReset();
    mocks.getDoc.mockReset();
    mocks.getFirebase.mockResolvedValue({ db: {} });
    mocks.doc.mockReturnValue({ path: 'siteConfig/sportRank' });
  });

  it('getDoc reject 時回空陣列', async () => {
    mocks.getDoc.mockRejectedValueOnce(new Error('offline'));
    await expect(loadSportRank()).resolves.toEqual([]);
  });

  it('例外後清快取，第二次可重新讀取', async () => {
    mocks.getDoc.mockRejectedValueOnce(new Error('offline'));
    mocks.getDoc.mockResolvedValueOnce(snap(true, { order: ['football'] }));
    await expect(loadSportRank()).resolves.toEqual([]);
    await expect(loadSportRank()).resolves.toEqual(['football']);
    expect(mocks.getDoc).toHaveBeenCalledTimes(2);
  });

  it('getFirebase reject 時回空陣列且不呼叫 getDoc', async () => {
    mocks.getFirebase.mockRejectedValueOnce(new Error('offline'));
    await expect(loadSportRank()).resolves.toEqual([]);
    expect(mocks.getDoc).not.toHaveBeenCalled();
  });

  it('文件不存在時回空陣列', async () => {
    mocks.getDoc.mockResolvedValueOnce(snap(false));
    await expect(loadSportRank()).resolves.toEqual([]);
  });

  it('order 不是陣列或欄位缺少時回空陣列', async () => {
    mocks.getDoc.mockResolvedValueOnce(snap(true, { order: 'football' }));
    await expect(loadSportRank()).resolves.toEqual([]);

    _resetSportPrefsDataForTest();
    mocks.getDoc.mockResolvedValueOnce(snap(true, {}));
    await expect(loadSportRank()).resolves.toEqual([]);
  });

  it('過濾非字串與重複值', async () => {
    mocks.getDoc.mockResolvedValueOnce(
      snap(true, { order: ['basketball', 3, 'basketball', null, 'hiking'] }),
    );
    await expect(loadSportRank()).resolves.toEqual(['basketball', 'hiking']);
  });

  it('成功時快取，第二次不再讀取，並傳入正確 doc 路徑', async () => {
    mocks.getDoc.mockResolvedValueOnce(snap(true, { order: ['football', 'basketball'] }));
    const first = await loadSportRank();
    const second = await loadSportRank();
    expect(first).toEqual(['football', 'basketball']);
    expect(second).toEqual(first);
    expect(mocks.getDoc).toHaveBeenCalledTimes(1);
    expect(mocks.doc.mock.calls[0]?.[1]).toBe('siteConfig');
    expect(mocks.doc.mock.calls[0]?.[2]).toBe('sportRank');
  });
});
