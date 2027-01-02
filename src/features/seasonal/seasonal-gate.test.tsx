// 季節裝飾閘門：開關關閉時不載入裝飾；全年都照開關（站長 12-09 純手動、不設日期窗）；讀取失敗不顯示；
// 後台切換可立即收起或顯示；讀取途中後台切換時舊結果不蓋回。
import { cleanup, render } from '@testing-library/preact';
import { Fragment, h, type ComponentType } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetSiteDisplayForTest, SITE_DISPLAY_CACHE_KEY, writeSiteDisplayCache } from '@/data/site-display';

const loads = vi.hoisted(() => ({ names: [] as string[] }));
vi.mock('./xmas/XmasDeco', () => (loads.names.push('xmas'), { XmasDeco: () => h('i', { id: 'xmas' }) }));
vi.mock('./newyear/NewYearDeco', () => (loads.names.push('newYear'), { NewYearDeco: () => h('i', { id: 'newYear' }) }));
vi.mock('./fx/SnowLayer', () => (loads.names.push('snow'), { SnowLayer: () => h('i', { id: 'snow' }) }));
vi.mock('./fx/FireworksLayer', () => ({
  get Fireworks() {
    if (broken.fireworks) throw new Error('chunk failed');
    return () => h('i', { id: 'fireworks' });
  },
}));
const broken = vi.hoisted(() => ({ fireworks: false }));

import { _resetSeasonalForTest, applySeasonal, startSeasonal } from './seasonal-gate';

const OFF = { xmas: false, newYear: false, snow: false, fireworks: false, contactFab: true, pwaFab: true, dailyAppPrompt: false };
const shown = (set: ReturnType<typeof vi.fn>): string[] => {
  cleanup();
  const list = set.mock.calls.at(-1)?.[0] as ComponentType[];
  return Array.from(render(h(Fragment, null, ...list.map((C) => h(C, null)))).container.querySelectorAll('i'), (el) => el.id);
};
afterEach(cleanup);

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

describe('startSeasonal／applySeasonal', () => {
  it('快取為關時不下載裝飾、setter 只收到空清單', async () => {
    cache(false);
    const before = loads.names.length;
    const set = vi.fn();
    await startSeasonal(set, deps);
    expect(loads.names.length).toBe(before);
    expect(set).toHaveBeenCalledWith([]);
    expect(sdk.getDoc).not.toHaveBeenCalled();
  });
  it('快取為開時載入裝飾並交給 setter；之後 applySeasonal(OFF) 收起', async () => {
    cache(true);
    const set = vi.fn();
    await startSeasonal(set, deps);
    expect(shown(set)).toEqual(['xmas']);
    await applySeasonal(OFF);
    expect(set.mock.calls.at(-1)?.[0]).toEqual([]);
  });
  it('舊文件只有 xmasSnow：只掛聖誕，不下雪（效果要手動開）', async () => {
    store.data = { xmas: true, xmasSnow: true };
    const set = vi.fn();
    await startSeasonal(set, deps);
    expect(shown(set)).toEqual(['xmas']);
  });
  it('主題 × 效果全部 12 種組合都照開關顯示', async () => {
    const set = vi.fn();
    cache(false);
    await startSeasonal(set, deps);
    for (const theme of [null, 'xmas', 'newYear'] as const) {
      for (const snow of [false, true]) {
        for (const fireworks of [false, true]) {
          await applySeasonal({ ...OFF, ...(theme ? { [theme]: true } : {}), snow, fireworks });
          expect(shown(set)).toEqual([theme, snow && 'snow', fireworks && 'fireworks'].filter(Boolean));
        }
      }
    }
  });
  it('兩個主題都是開（舊版後台寫的）：只顯示跨年，不疊在一起', async () => {
    const set = vi.fn();
    cache(false);
    await startSeasonal(set, deps);
    await applySeasonal({ ...OFF, xmas: true, newYear: true });
    expect(shown(set)).toEqual(['newYear']);
  });
  it('其中一個下載失敗：其他照常顯示', async () => {
    broken.fireworks = true;
    const set = vi.fn();
    cache(false);
    await startSeasonal(set, deps);
    await applySeasonal({ ...OFF, newYear: true, fireworks: true });
    broken.fireworks = false;
    expect(shown(set)).toEqual(['newYear']);
  });
  it('不設日期窗：七月開著也顯示（站長 12-09 純手動）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-07-01T04:00:00Z'));
    try {
      store.data = { xmas: true };
      const set = vi.fn();
      await startSeasonal(set, deps);
      expect(sdk.getDoc).toHaveBeenCalledTimes(1);
      expect(shown(set)).toEqual(['xmas']);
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
    writeSiteDisplayCache(OFF); // 後台頁存檔
    await applySeasonal(OFF);
    release();
    await starting;
    expect(JSON.parse(sessionStorage.getItem(SITE_DISPLAY_CACHE_KEY)!).xmas).toBe(false);
    expect(set.mock.calls.some((c) => c[0].length > 0)).toBe(false);
  });
  it('先開後關同時發生：較晚的「關」不會被較早的「開」在載入完成後蓋回', async () => {
    cache(false);
    const set = vi.fn();
    await startSeasonal(set, deps);
    set.mockClear();
    const opening = applySeasonal({ ...OFF, xmas: true });
    await applySeasonal(OFF);
    await opening;
    expect(set.mock.calls.at(-1)?.[0]).toEqual([]);
    expect(set.mock.calls.some((c) => c[0].length > 0)).toBe(false);
  });
});
