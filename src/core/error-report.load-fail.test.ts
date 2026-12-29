import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 資料庫程式檔（含遮蔽）整個載不到：import() 直接失敗，或守門攔下後回空值。
const addDoc = vi.hoisted(() => vi.fn(async () => ({ id: 'err-1' })));
vi.mock('firebase/firestore', () => ({ addDoc, collection: vi.fn(), serverTimestamp: vi.fn() }));

const fail = (): never => { throw new Error('Failed to fetch dynamically imported module'); };

describe('資料庫程式檔載不到', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    addDoc.mockClear();
  });
  afterEach(() => {
    vi.doUnmock('@/data/firebase');
    vi.restoreAllMocks();
  });

  it.each([
    ['import() 失敗', fail],
    ['守門攔下後拿不到內容', () => ({ getFirebase: undefined, scrubReport: undefined })],
  ])('%s：什麼都不寫，原文不外流', async (_name, factory) => {
    vi.doMock('@/data/firebase', factory);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { reportClientError } = await import('./error-report');
    for (let i = 0; i < 3; i += 1) reportClientError(`c${i}`, new Error('open ?code=RAW_VALUE'));
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(3));
    expect(addDoc).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(warn.mock.calls.flat().map((item) => `${String(item)} ${(item as Error).stack ?? ''} ${String((item as Error).cause ?? '')}`).join('\n'))
      .not.toContain('RAW_VALUE');
  });
});
