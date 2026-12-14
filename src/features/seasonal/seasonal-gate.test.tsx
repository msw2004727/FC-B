// 季節裝飾閘門：開關關閉時不載入裝飾；全年都照開關（站長 12-09 純手動、不設日期窗）；讀取失敗不顯示；
// 後台切換可立即收起或顯示；讀取途中後台切換時舊結果不蓋回。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetSiteDisplayForTest, SITE_DISPLAY_CACHE_KEY, writeSiteDisplayCache } from '@/data/site-display';

const loads = vi.hoisted(() => ({ deco: 0 }));
vi.mock('./xmas/XmasDeco', () => {
  loads.deco += 1;
  return { XmasDeco: function XmasDeco() { return null; }, XmasDecoNoSnow: function XmasDecoNoSnow() { return null; } };
});

import { _resetSeasonalForTest, applyXmas, startSeasonal } from './seasonal-gate';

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
const cache = (xmas: boolean): void => sessionStorage.setItem(SITE_DISPLAY_CACHE_KEY, JSON.stringify({ xmas, contactFab: true, pwaFab: true }));

beforeEach(() => {
  sessionStorage.clear();
  store.data = undefined;
  store.readError = null;
  store.hold = null;
  vi.clearAllMocks();
  _resetSeasonalForTest();
  _resetSiteDisplayForTest();
});

describe('startSeasonal／applyXmas', () => {
  it('快取為關時不下載裝飾、setter 只收到 null', async () => {
    cache(false);
    const before = loads.deco;
    const set = vi.fn();
    await startSeasonal(set, deps);
    expect(loads.deco).toBe(before);
    expect(set).toHaveBeenCalledWith(null);
    expect(sdk.getDoc).not.toHaveBeenCalled();
  });
  it('快取為開時載入裝飾並交給 setter；之後 applyXmas(false) 收起', async () => {
    cache(true);
    const set = vi.fn();
    await startSeasonal(set, deps);
    expect(typeof set.mock.calls.at(-1)?.[0]).toBe('function');
    await applyXmas(false);
    expect(set.mock.calls.at(-1)?.[0]).toBeNull();
  });
  it('下雪子開關（站長 12-13）：文件沒有 xmasSnow＝開，掛含降雪的裝飾', async () => {
    store.data = { xmas: true, contactFab: true, pwaFab: true };
    const set = vi.fn();
    await startSeasonal(set, deps);
    expect(set.mock.calls.at(-1)?.[0]?.name).toBe('XmasDeco');
  });
  it('下雪子開關：xmasSnow 為 false 時掛不含降雪的裝飾', async () => {
    store.data = { xmas: true, xmasSnow: false };
    const set = vi.fn();
    await startSeasonal(set, deps);
    expect(set.mock.calls.at(-1)?.[0]?.name).toBe('XmasDecoNoSnow');
    await applyXmas(true, true);
    expect(set.mock.calls.at(-1)?.[0]?.name).toBe('XmasDeco');
  });
  it('下雪子開關：xmas 為 false 時不管 xmasSnow，整組不載入', async () => {
    store.data = { xmas: false, xmasSnow: true };
    const before = loads.deco;
    const set = vi.fn();
    await startSeasonal(set, deps);
    expect(loads.deco).toBe(before);
    expect(set.mock.calls).toEqual([[null]]);
  });
  it('不設日期窗：七月開著也顯示（站長 12-09 純手動）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-07-01T04:00:00Z'));
    try {
      store.data = { xmas: true };
      const set = vi.fn();
      await startSeasonal(set, deps);
      expect(sdk.getDoc).toHaveBeenCalledTimes(1);
      expect(typeof set.mock.calls.at(-1)?.[0]).toBe('function');
    } finally {
      vi.useRealTimers();
    }
  });
  it('讀取失敗：不顯示、不丟錯', async () => {
    store.readError = new Error('offline');
    const set = vi.fn();
    await expect(startSeasonal(set, deps)).resolves.toBeUndefined();
    expect(set).not.toHaveBeenCalled();
  });
  it('閒置後讀取還沒回來時後台已切成關：舊讀取的「開」不寫快取、不顯示', async () => {
    store.data = { xmas: true };
    let release!: () => void;
    store.hold = new Promise<void>((r) => {
      release = r;
    });
    const set = vi.fn();
    const starting = startSeasonal(set, deps);
    await vi.waitFor(() => expect(sdk.getDoc).toHaveBeenCalledTimes(1), { timeout: 4000 }); // jsdom 無 requestIdleCallback，閘門退回 setTimeout 1500
    writeSiteDisplayCache({ xmas: false, xmasSnow: true, contactFab: true, pwaFab: true }); // 後台頁存檔
    await applyXmas(false);
    release();
    await starting;
    expect(JSON.parse(sessionStorage.getItem(SITE_DISPLAY_CACHE_KEY)!).xmas).toBe(false);
    expect(set.mock.calls.some((c) => typeof c[0] === 'function')).toBe(false);
  });
  it('先開後關同時發生：較晚的「關」不會被較早的「開」在載入完成後蓋回', async () => {
    cache(false);
    const set = vi.fn();
    await startSeasonal(set, deps);
    set.mockClear();
    const opening = applyXmas(true);
    await applyXmas(false);
    await opening;
    expect(set.mock.calls.at(-1)?.[0]).toBeNull();
    expect(set.mock.calls.some((c) => typeof c[0] === 'function')).toBe(false);
  });
});
