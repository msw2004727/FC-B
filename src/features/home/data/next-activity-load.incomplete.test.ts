import { describe, expect, it, vi } from 'vitest';
import type { NextActivityDeps } from './next-activity';

// 小工具只在「讀取完整」時才說「沒有下一場活動」。
const getDocs = vi.hoisted(() => vi.fn());
vi.mock('@/data/firestore-sdk', () => ({
  loadFirestoreSdk: () => Promise.resolve({
    getDocs,
    collection: () => ({}),
    collectionGroup: () => ({}),
    documentId: () => ({}),
    limit: () => ({}),
    query: () => ({}),
    where: () => ({}),
  }),
}));
vi.mock('@/core/error-report', () => ({ reportClientError: vi.fn() }));

import { loadNextActivityInputs, nextActivityReadIncomplete } from './next-activity-load';

const deps = {
  getFirebase: () => Promise.resolve({ db: {} }),
  logger: { warn: () => undefined },
} as unknown as NextActivityDeps;
const empty = (fromCache = false) => ({ docs: [], metadata: { fromCache } });

describe('這次讀取完不完整', () => {
  it('沒讀過算不完整', () => {
    expect(nextActivityReadIncomplete('nobody')).toBe(true);
  });

  it('全部查成功＝完整', async () => {
    getDocs.mockReset().mockResolvedValue(empty());
    await loadNextActivityInputs(deps, 'u1');
    expect(nextActivityReadIncomplete('u1')).toBe(false);
  });

  it.each([0, 1, 2, 3])('第 %i 個查詢失敗＝不完整（畫面照舊不丟錯）', async (index) => {
    let call = 0;
    getDocs.mockReset().mockImplementation(() => (
      call++ === index ? Promise.reject(new Error('unavailable')) : Promise.resolve(empty())
    ));
    await expect(loadNextActivityInputs(deps, 'u2')).resolves.toEqual({ registrations: [], events: [] });
    expect(nextActivityReadIncomplete('u2')).toBe(true);
  });

  it('只拿到本機快取（離線）＝不完整', async () => {
    getDocs.mockReset().mockResolvedValue(empty(true));
    await loadNextActivityInputs(deps, 'u3');
    expect(nextActivityReadIncomplete('u3')).toBe(true);
  });
});
