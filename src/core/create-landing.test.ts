import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLanding, createMarkQuery, detectCreateLanding, restoreCreateLanding } from './create-landing';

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
    restoreCreateLanding();
    expect(here()).toBe('/create-event?utm_source=a%20b#part');
    expect(history.state).toEqual({ keep: 1 });
    expect(history.length).toBe(before);
    createLanding.here = createLanding.waiting = false;
    detectCreateLanding();
    expect(createLanding.waiting).toBe(true);
  });

  it('進站超過 10 分鐘：不換回，日後不相干的重載只是首頁', () => {
    go('/create-event?a=1');
    detectCreateLanding();
    vi.spyOn(Date, 'now').mockReturnValue(createLanding.at + 600_001);
    restoreCreateLanding();
    expect(here()).toBe('/?a=1');
  });

  it.each([['一般首頁', '/?a=1', false], ['已經換到別頁', '/activities', true]])('%s：不動網址', (_name, url, landed) => {
    if (landed) {
      go('/create-event');
      detectCreateLanding();
    }
    go(url);
    restoreCreateLanding();
    expect(here()).toBe(url);
  });
});
