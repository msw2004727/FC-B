import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLanding, createMarkQuery, detectCreateLanding, keepCreate, prepareReload } from './create-landing';

// 要測模組載入當下的暫緩判斷，用真的 firebase.ts（只載入、不初始化、不連線）。
vi.unmock('@/data/firebase');

const T = '1767000000000';
const go = (url: string, state: unknown = null): void => history.replaceState(state, '', url);
const here = (): string => location.pathname + location.search + location.hash;

beforeEach(() => { createLanding.here = createLanding.waiting = false; createLanding.url = ''; });
afterEach(() => {
  createLanding.here = createLanding.waiting = false;
  vi.restoreAllMocks();
  go('/');
});

describe('開團專用網址 /create-event', () => {
  it.each(['/create-event', '/create-event/', '/Create-Event', '/CREATE-EVENT/'])('%s：以取代方式換成首頁，參數、hash、state 原樣', (path) => {
    go(`${path}?utm_source=a%20b&fbclid=Xy_1#part`, { keep: 1 });
    const before = history.length;
    detectCreateLanding();
    expect(here()).toBe('/?utm_source=a%20b&fbclid=Xy_1#part');
    expect(history.state).toEqual({ keep: 1 });
    expect(history.length).toBe(before);
    expect(createLanding).toMatchObject({ here: true, waiting: true });
  });

  it.each(['/', '/create-events', '/create-event/x', '/events/create-event', '/create_event', '/?next=/create-event'])('%s：不是專用網址，不動', (url) => {
    go(url);
    const spy = vi.spyOn(history, 'replaceState');
    detectCreateLanding();
    expect(spy).not.toHaveBeenCalled();
    expect(here()).toBe(url);
    expect(createLanding.here).toBe(false);
  });

  it('換過之後重新整理（同一個網址再開一次）：只是首頁', () => {
    go('/create-event?utm_source=meta');
    detectCreateLanding();
    createLanding.here = createLanding.waiting = false; // 重新整理＝記憶體歸零
    detectCreateLanding();
    expect(createLanding).toMatchObject({ here: false, waiting: false });
  });

  it('改不了網址：不丟錯，也不當成專用網址', () => {
    go('/create-event');
    vi.spyOn(history, 'replaceState').mockImplementation(() => { throw new Error('limit'); });
    expect(() => detectCreateLanding()).not.toThrow();
    expect(createLanding.here).toBe(false);
  });

  it('開機順序：早於預載、統計與第一次 render；沒有登記成正式路由', () => {
    const main = readFileSync('src/main.tsx', 'utf8');
    const at = main.indexOf('\ndetectCreateLanding();');
    expect(at).toBeGreaterThan(0);
    for (const later of ['\npreloadEventDetailChunks(location.pathname);', '\nstartTally(', 'render(<App />, root)']) {
      expect(main.indexOf(later)).toBeGreaterThan(at);
    }
    expect(readFileSync('src/features/events/index.ts', 'utf8')).not.toContain('create-event');
  });
});

describe('createMarkQuery', () => {
  it.each([
    ['只有記號', `?fcbCreate=${T}`, `?fcbCreate=${T}`],
    ['記號＋代號，其他參數不帶', `?utm_source=x&fbclid=y&fcbCreate=${T}&fcbAd=m01a`, `?fcbCreate=${T}&fcbAd=m01a`],
    ['other', `?fcbCreate=${T}&fcbAd=other`, `?fcbCreate=${T}&fcbAd=other`],
    ['代號格式不對就只帶記號', `?fcbCreate=${T}&fcbAd=${'x'.repeat(30)}`, `?fcbCreate=${T}`],
    ['沒有記號', '?fcbAd=m01a&utm_source=x', ''],
    ['位數不對', '?fcbCreate=123&fcbAd=m01a', ''],
  ])('%s', (_name, search, expected) => {
    go(`/${search}`);
    expect(createMarkQuery()).toBe(expected);
  });
});

describe('首頁的登入暫緩（T-041）', () => {
  const load = async (path: string): Promise<boolean> => {
    vi.resetModules();
    vi.stubEnv('MODE', 'production');
    localStorage.clear();
    go(path);
    // 和 main.tsx 相同：先載入各模組，之後才換網址。
    const firebase = await import('@/data/firebase');
    (await import('./create-landing')).detectCreateLanding();
    expect(location.pathname).toBe('/');
    const ready = await Promise.race([
      firebase.whenFirebaseAuthAllowed().then(() => true),
      new Promise<boolean>((ok) => { setTimeout(() => ok(false), 50); }),
    ]);
    firebase.releaseFirebaseAuthHold();
    vi.unstubAllEnvs();
    return ready;
  };
  it('從專用網址進站不暫緩登入判斷；一般首頁照舊暫緩', async () => {
    expect(await load('/create-event?utm_source=meta')).toBe(true);
    expect(await load('/')).toBe(false);
  });
});

describe('缺檔整頁重載前換回進站網址', () => {
  it('還沒走完：換回去後再進站一次會重新接手，參數與 hash 原樣', () => {
    go('/create-event?utm_source=a%20b#part', { keep: 1 });
    detectCreateLanding();
    go('/?utm_source=a%20b&fcbCreate=1767000000000&fcbAd=m01a', { keep: 1 });
    const before = history.length;
    prepareReload();
    expect(here()).toBe('/create-event?utm_source=a%20b');
    expect(history.state).toEqual({ keep: 1, fcbStep: 0, fcbAt: createLanding.at });
    expect(history.length).toBe(before);
    createLanding.here = createLanding.waiting = false;
    detectCreateLanding();
    expect(createLanding.waiting).toBe(true);
  });

  it('進站超過 10 分鐘：不換回，日後不相干的重載只是首頁', () => {
    go('/create-event?a=1');
    detectCreateLanding();
    vi.spyOn(Date, 'now').mockReturnValue(createLanding.at + 600_001);
    prepareReload();
    expect(here()).toBe('/?a=1');
  });

  it.each([['一般首頁', '/?a=1', false], ['已經換到別頁', '/activities', true]])('%s：不動網址', (_name, url, landed) => {
    if (landed) {
      go('/create-event');
      detectCreateLanding();
    }
    go(url);
    prepareReload();
    expect(here()).toBe(url);
  });

  it('重載沒有發生：10 秒後換回首頁網址，state 也還原；期間已離開就不動', () => {
    vi.useFakeTimers();
    for (const moved of [false, true]) {
      go('/create-event?a=1', { keep: 1 });
      detectCreateLanding();
      prepareReload();
      if (moved) go('/activities');
      vi.advanceTimersByTime(9_999);
      expect(here()).toBe(moved ? '/activities' : '/create-event?a=1');
      vi.advanceTimersByTime(1);
      expect(here()).toBe(moved ? '/activities' : '/?a=1');
      if (!moved) expect(history.state).toEqual({ keep: 1 });
    }
    vi.useRealTimers();
  });

  it('連續重載兩次：前一次已記的廣告步數不會被蓋回去', () => {
    go('/create-event?a=1');
    detectCreateLanding();
    createLanding.step = 1;
    prepareReload();
    expect(history.state.fcbStep).toBe(1);
    // 第 2 頁還沒開出表單就又重載。
    detectCreateLanding();
    createLanding.step = 0;
    prepareReload();
    expect(here()).toBe('/create-event?a=1');
    expect(history.state.fcbStep).toBe(1);
  });

  it('# 後面的內容用當下的：開頁後已清掉的不放回去', () => {
    go('/create-event#x=1');
    detectCreateLanding();
    go('/');
    prepareReload();
    expect(here()).toBe('/create-event');
  });
});

describe('登入回跳參數不帶進重載', () => {
  const LOGIN = 'code=c1&state=s1&liffClientId=1&liffRedirectUri=x&liff.state=y';
  it.each([
    ['一般頁：只拿掉登入參數', `/teams?a=1&${LOGIN}#h`, '/teams?a=1#h'],
    ['轉交頁：留給主畫面 App', `/?${LOGIN}&fcbHandoff=1`, `/?${LOGIN}&fcbHandoff=1`],
    ['主畫面 App 接手（回跳網址的值裡才有轉交字樣）：拿掉', '/events/e1?code=c1&state=s1&liffClientId=1&liffRedirectUri=https%3A%2F%2Fx.test%2F%3FfcbHandoff%3Dabc', '/events/e1'],
    ['轉交資訊在 liff.state 內：留著', '/?code=c1&state=s1&liffClientId=1&liff.state=%2F%3FfcbHandoff%3Dabc', '/?code=c1&state=s1&liffClientId=1&liff.state=%2F%3FfcbHandoff%3Dabc'],
    ['別的用途的 code：不動', '/teams?code=spring', '/teams?code=spring'],
    ['沒有 code 的分享參數：不動', '/?liff.state=%2Fevents%2Fe1', '/?liff.state=%2Fevents%2Fe1'],
  ])('%s', (_name, url, expected) => {
    go(url, { keep: 1 });
    prepareReload();
    expect(here()).toBe(expected);
    expect(history.state).toEqual({ keep: 1 });
  });

  it('從專用網址帶著登入參數進站：開頁照樣留給登入讀，重載時不放回', () => {
    go(`/create-event?${LOGIN}`);
    detectCreateLanding();
    expect(here()).toBe(`/?${LOGIN}`);
    prepareReload();
    expect(here()).toBe('/create-event');
  });
});

it('放棄後保留的記號：接續程式沒載到時，取消登入也會作廢', () => {
  go('/');
  createLanding.url = '';
  keepCreate(String(Date.now() - 60_000));
  expect(createLanding.url).toBe('/create-event');
  window.dispatchEvent(new Event('fcb:create-void'));
  expect(createLanding.url).toBe('');
});
