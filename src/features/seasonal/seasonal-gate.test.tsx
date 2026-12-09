// 季節裝飾閘門：開關關閉時不載入裝飾；同一分頁只讀一次；讀取失敗不顯示、不寫快取；後台切換可立即收起或顯示。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loads = vi.hoisted(() => ({ deco: 0 }));
vi.mock('./xmas/XmasDeco', () => {
  loads.deco += 1;
  return { XmasDeco: () => null };
});

// startSeasonal 走預設連線：換成下方同一個 sdk 替身（閉包延後取值，避開 hoist 時 sdk 尚未宣告）
vi.mock('@/data/firebase', () => ({ getFirebaseCore: async () => ({ db: {} }) }));
vi.mock('@/data/firestore-sdk', () => ({ loadFirestoreSdk: async () => sdk }));

import { _resetSeasonalForTest, applyXmas, inXmasWindow, readXmasEnabled, startSeasonal } from './seasonal-gate';
import { SEASONAL_CACHE_KEY } from './seasonal-config';

const store = { data: undefined as Record<string, unknown> | undefined, readError: null as unknown, hold: null as Promise<void> | null };
const sdk = {
  doc: vi.fn((_db: unknown, c: string, id: string) => ({ path: `${c}/${id}` })),
  getDoc: vi.fn(async () => {
    if (store.hold) await store.hold;
    if (store.readError) throw store.readError;
    return { exists: () => store.data !== undefined, data: () => store.data };
  }),
};
const deps = { getFirebase: async () => ({ db: {} as never }), loadSdk: async () => sdk as never };

beforeEach(() => {
  sessionStorage.clear();
  store.data = undefined;
  store.readError = null;
  store.hold = null;
  vi.clearAllMocks();
  _resetSeasonalForTest();
  // 只假 Date（檔期內），setTimeout 照真的跑
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T04:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('inXmasWindow（台北時間 12/1～1/5）', () => {
  it.each([
    ['2026-11-30T15:59:59Z', false], // 台北 11/30 23:59:59
    ['2026-11-30T16:00:00Z', true], // 台北 12/1 00:00
    ['2026-12-31T23:00:00Z', true],
    ['2027-01-05T15:59:59Z', true], // 台北 1/5 23:59:59
    ['2027-01-05T16:00:00Z', false], // 台北 1/6 00:00
    ['2027-07-01T00:00:00Z', false],
  ])('%s → %s', (iso, want) => {
    expect(inXmasWindow(new Date(iso))).toBe(want);
  });
  it('檔期外 startSeasonal 不讀文件、不載入裝飾', async () => {
    vi.setSystemTime(new Date('2027-03-01T04:00:00Z'));
    store.data = { enabled: true };
    const set = vi.fn();
    await startSeasonal(set);
    expect(sdk.getDoc).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });
});

describe('readXmasEnabled', () => {
  it('讀一次後寫入分頁快取，第二次不再讀', async () => {
    store.data = { enabled: true };
    expect(await readXmasEnabled(deps)).toBe(true);
    expect(sessionStorage.getItem(SEASONAL_CACHE_KEY)).toBe('1');
    expect(await readXmasEnabled(deps)).toBe(true);
    expect(sdk.getDoc).toHaveBeenCalledTimes(1);
  });
  it('文件不存在＝關，也寫快取', async () => {
    expect(await readXmasEnabled(deps)).toBe(false);
    expect(sessionStorage.getItem(SEASONAL_CACHE_KEY)).toBe('0');
  });
  it('讀取失敗丟錯且不寫快取', async () => {
    store.readError = new Error('offline');
    await expect(readXmasEnabled(deps)).rejects.toThrow('offline');
    expect(sessionStorage.getItem(SEASONAL_CACHE_KEY)).toBeNull();
  });
});

describe('startSeasonal／applyXmas', () => {
  it('快取為關時不下載裝飾、setter 收到 null 以外的值都沒有', async () => {
    sessionStorage.setItem(SEASONAL_CACHE_KEY, '0');
    const before = loads.deco;
    const set = vi.fn();
    await startSeasonal(set);
    expect(loads.deco).toBe(before);
    expect(set).toHaveBeenCalledWith(null);
  });
  it('快取為開時載入裝飾並交給 setter；之後 applyXmas(false) 收起', async () => {
    sessionStorage.setItem(SEASONAL_CACHE_KEY, '1');
    const set = vi.fn();
    await startSeasonal(set);
    expect(typeof set.mock.calls.at(-1)?.[0]).toBe('function');
    await applyXmas(false);
    expect(set.mock.calls.at(-1)?.[0]).toBeNull();
  });
  it('閒置後讀取還沒回來時後台已切成關：舊讀取的「開」不寫快取、不顯示', async () => {
    store.data = { enabled: true };
    let release!: () => void;
    store.hold = new Promise<void>((r) => { release = r; });
    const set = vi.fn();
    const starting = startSeasonal(set);
    await vi.waitFor(() => expect(sdk.getDoc).toHaveBeenCalledTimes(1), { timeout: 4000 }); // jsdom 無 requestIdleCallback，閘門退回 setTimeout 1500
    sessionStorage.setItem(SEASONAL_CACHE_KEY, '0'); // 後台頁 writeSeasonalCache(false)
    await applyXmas(false);
    release();
    await starting;
    expect(sessionStorage.getItem(SEASONAL_CACHE_KEY)).toBe('0');
    expect(set.mock.calls.some((c) => typeof c[0] === 'function')).toBe(false);
  });
  it('先開後關同時發生：較晚的「關」不會被較早的「開」在載入完成後蓋回', async () => {
    sessionStorage.setItem(SEASONAL_CACHE_KEY, '0');
    const set = vi.fn();
    await startSeasonal(set);
    set.mockClear();
    const opening = applyXmas(true);
    await applyXmas(false);
    await opening;
    expect(set.mock.calls.at(-1)?.[0]).toBeNull();
    expect(set.mock.calls.some((c) => typeof c[0] === 'function')).toBe(false);
  });
});
