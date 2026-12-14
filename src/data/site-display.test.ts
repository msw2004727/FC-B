// 站台顯示設定讀取：同一分頁只讀一次、同時呼叫共用一次讀取、缺欄位用預設、讀取失敗不寫快取、
// 讀取途中後台寫過新值時舊結果不蓋回；光球先照上次的值、讀到最新值再更正、讀取失敗照原本顯示。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetSiteDisplayForTest,
  parseSiteDisplay,
  readSiteDisplay,
  SITE_DISPLAY_CACHE_KEY,
  SITE_DISPLAY_LAST_KEY,
  watchSiteDisplayFlag,
  writeSiteDisplayCache,
} from './site-display';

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
  localStorage.clear();
  store.data = undefined;
  store.readError = null;
  store.hold = null;
  vi.clearAllMocks();
  _resetSiteDisplayForTest();
});

describe('parseSiteDisplay', () => {
  it('缺文件＝聖誕關、下雪開、兩顆光球開；只收 boolean', () => {
    expect(parseSiteDisplay(null)).toEqual({ xmas: false, xmasSnow: true, contactFab: true, pwaFab: true });
    expect(parseSiteDisplay({ xmas: 1, xmasSnow: 'no', contactFab: 'no', pwaFab: false, other: true })).toEqual({ xmas: false, xmasSnow: true, contactFab: true, pwaFab: false });
  });
  it('舊文件沒有 xmasSnow：當成開；明寫 false 才關', () => {
    expect(parseSiteDisplay({ xmas: true, contactFab: true, pwaFab: true }).xmasSnow).toBe(true);
    expect(parseSiteDisplay({ xmas: true, xmasSnow: false }).xmasSnow).toBe(false);
  });
});

describe('readSiteDisplay', () => {
  it('讀 siteThemes/siteDisplay 一次後寫分頁快取，第二次不再讀', async () => {
    store.data = { xmas: true, contactFab: false };
    expect(await readSiteDisplay(deps)).toEqual({ xmas: true, xmasSnow: true, contactFab: false, pwaFab: true });
    expect(sdk.doc).toHaveBeenCalledWith({}, 'siteThemes', 'siteDisplay');
    expect(JSON.parse(sessionStorage.getItem(SITE_DISPLAY_CACHE_KEY)!)).toEqual({ xmas: true, xmasSnow: true, contactFab: false, pwaFab: true });
    expect(await readSiteDisplay(deps)).toEqual({ xmas: true, xmasSnow: true, contactFab: false, pwaFab: true });
    expect(sdk.getDoc).toHaveBeenCalledTimes(1);
  });
  it('同時多處呼叫只讀一次（聖誕裝飾＋兩顆光球）', async () => {
    store.data = { pwaFab: false };
    const all = await Promise.all([readSiteDisplay(deps), readSiteDisplay(deps), readSiteDisplay(deps)]);
    expect(all.every((v) => v.pwaFab === false)).toBe(true);
    expect(sdk.getDoc).toHaveBeenCalledTimes(1);
  });
  it('讀取失敗丟錯、不寫快取，之後可以重讀', async () => {
    store.readError = new Error('offline');
    await expect(readSiteDisplay(deps)).rejects.toThrow('offline');
    expect(sessionStorage.getItem(SITE_DISPLAY_CACHE_KEY)).toBeNull();
    store.readError = null;
    store.data = { xmas: true };
    expect((await readSiteDisplay(deps)).xmas).toBe(true);
  });
  it('讀取途中後台寫過新值：舊讀取結果不蓋回快取，回傳後台的新值', async () => {
    store.data = { xmas: true };
    let release!: () => void;
    store.hold = new Promise<void>((r) => {
      release = r;
    });
    const reading = readSiteDisplay(deps);
    await vi.waitFor(() => expect(sdk.getDoc).toHaveBeenCalledTimes(1));
    writeSiteDisplayCache({ xmas: false, xmasSnow: true, contactFab: true, pwaFab: true });
    release();
    expect((await reading).xmas).toBe(false);
    expect(JSON.parse(sessionStorage.getItem(SITE_DISPLAY_CACHE_KEY)!).xmas).toBe(false);
  });
  it('快取缺欄位也視為壞掉、重讀', async () => {
    sessionStorage.setItem(SITE_DISPLAY_CACHE_KEY, JSON.stringify({ xmas: true }));
    store.data = { xmas: false };
    expect((await readSiteDisplay(deps)).xmas).toBe(false);
    expect(sdk.getDoc).toHaveBeenCalledTimes(1);
  });
  it('xmasSnow 上線前寫的快取（只有三欄）照用、不重讀，下雪當成開', async () => {
    sessionStorage.setItem(SITE_DISPLAY_CACHE_KEY, JSON.stringify({ xmas: true, contactFab: true, pwaFab: false }));
    expect(await readSiteDisplay(deps)).toEqual({ xmas: true, xmasSnow: true, contactFab: true, pwaFab: false });
    expect(sdk.getDoc).not.toHaveBeenCalled();
  });
  it('快取的 xmasSnow 型別不對視為壞掉、重讀', async () => {
    sessionStorage.setItem(SITE_DISPLAY_CACHE_KEY, JSON.stringify({ xmas: true, xmasSnow: 'no', contactFab: true, pwaFab: true }));
    store.data = { xmas: true, xmasSnow: false };
    expect((await readSiteDisplay(deps)).xmasSnow).toBe(false);
    expect(sdk.getDoc).toHaveBeenCalledTimes(1);
  });
  it('快取內容壞掉就重讀', async () => {
    sessionStorage.setItem(SITE_DISPLAY_CACHE_KEY, '{bad');
    store.data = { contactFab: false };
    expect((await readSiteDisplay(deps)).contactFab).toBe(false);
    expect(sdk.getDoc).toHaveBeenCalledTimes(1);
  });
});

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

describe('watchSiteDisplayFlag', () => {
  it('沒有上次的值：讀到才回呼一次（不閃）', async () => {
    store.data = { contactFab: false };
    const seen: boolean[] = [];
    watchSiteDisplayFlag('contactFab', (v) => seen.push(v), deps);
    expect(seen).toEqual([]);
    await settle();
    expect(seen).toEqual([false]);
  });
  it('xmasSnow 上線前存的上次值（三欄）照樣先顯示，不必等讀取', async () => {
    localStorage.setItem(SITE_DISPLAY_LAST_KEY, JSON.stringify({ xmas: false, contactFab: false, pwaFab: true }));
    store.data = { contactFab: false };
    const seen: boolean[] = [];
    watchSiteDisplayFlag('contactFab', (v) => seen.push(v), deps);
    expect(seen).toEqual([false]);
  });
  it('有上次的值：立刻同步回呼，讀到相同值不再回呼', async () => {
    localStorage.setItem(SITE_DISPLAY_LAST_KEY, JSON.stringify({ xmas: false, contactFab: false, pwaFab: true }));
    store.data = { contactFab: false };
    const seen: boolean[] = [];
    watchSiteDisplayFlag('contactFab', (v) => seen.push(v), deps);
    expect(seen).toEqual([false]);
    await settle();
    expect(seen).toEqual([false]);
  });
  it('上次的值過時：先照舊值，讀到新值再更正一次', async () => {
    localStorage.setItem(SITE_DISPLAY_LAST_KEY, JSON.stringify({ xmas: false, contactFab: true, pwaFab: true }));
    store.data = { contactFab: false };
    const seen: boolean[] = [];
    watchSiteDisplayFlag('contactFab', (v) => seen.push(v), deps);
    await settle();
    expect(seen).toEqual([true, false]);
    expect(JSON.parse(localStorage.getItem(SITE_DISPLAY_LAST_KEY) ?? '{}').contactFab).toBe(false);
  });
  it('讀取失敗：有上次的值就維持，沒有就照預設顯示', async () => {
    store.readError = new Error('offline');
    const a: boolean[] = [];
    watchSiteDisplayFlag('pwaFab', (v) => a.push(v), deps);
    await settle();
    expect(a).toEqual([true]);
    _resetSiteDisplayForTest();
    localStorage.setItem(SITE_DISPLAY_LAST_KEY, JSON.stringify({ xmas: false, contactFab: false, pwaFab: false }));
    const b: boolean[] = [];
    watchSiteDisplayFlag('pwaFab', (v) => b.push(v), deps);
    await settle();
    expect(b).toEqual([false]);
  });
  it('取消後不再回呼（卸載）', async () => {
    store.data = { contactFab: false };
    const seen: boolean[] = [];
    const stop = watchSiteDisplayFlag('contactFab', (v) => seen.push(v), deps);
    stop();
    await settle();
    expect(seen).toEqual([]);
  });
  it('後台寫入也更新上次的值', () => {
    writeSiteDisplayCache({ xmas: true, xmasSnow: false, contactFab: false, pwaFab: true });
    expect(JSON.parse(localStorage.getItem(SITE_DISPLAY_LAST_KEY) ?? '{}')).toEqual({ xmas: true, xmasSnow: false, contactFab: false, pwaFab: true });
  });
});
