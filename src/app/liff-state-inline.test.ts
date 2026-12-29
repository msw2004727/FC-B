import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { carryLoginRedirectParams, hasLoginRedirectParams } from '../data/login-redirect';
import { resolveShareLink } from './share-link';

// T-093：把 index.html 的 #fcb-liff-state 放進 node:vm 執行（假的 location／history／sessionStorage）。
// 不連網、不碰真的 DOM。做法照 early-banners.test.ts 取出 script 再 runInNewContext。

const ROOT = resolve(__dirname, '../..');
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8');
const rawHtml = read('index.html');
const script = /<script id="fcb-liff-state">([\s\S]*?)<\/script>/.exec(rawHtml)?.[1] ?? '';
const PUBLIC_ID_LITERAL = '/^[A-Za-z0-9_-]{1,120}$/';

interface ReplaceCall {
  state: unknown;
  title: string;
  url: string;
}

interface RunOptions {
  hostname?: string;
  pathname?: string;
  search?: string;
  hash?: string;
  state?: unknown;
  session?: Map<string, string>;
  /** sessionStorage 讀寫都丟錯。 */
  sessionThrows?: boolean;
  /** replaceState 丟錯。 */
  replaceThrows?: boolean;
  /** 讀 location 就丟錯。 */
  locationThrows?: boolean;
  /** navigator.userAgent；省略時視為一般瀏覽器。 */
  userAgent?: string;
  /** 改用這段 script 執行（測開關常數）。 */
  source?: string;
}

interface RunResult {
  replaceCalls: ReplaceCall[];
  /** replaceState 成功才更新；否則維持進來的網址。 */
  current: string;
  storage: Map<string, string>;
  consoleCalls: string[];
  /** script 看到的 window（檢查自動登入旗標）。 */
  win: Record<string, unknown>;
  /** 執行後 location.hash（R2 丁案：只讀不改）。 */
  hashAfter: string;
}

function run(options: RunOptions = {}): RunResult {
  const pathname = options.pathname ?? '/';
  const search = options.search ?? '';
  const hash = options.hash ?? '';
  const entered = `${pathname}${search}${hash}`;
  const replaceCalls: ReplaceCall[] = [];
  const storage = options.session ?? new Map<string, string>();
  const consoleCalls: string[] = [];
  const historyState = options.state === undefined ? { marker: 1 } : options.state;
  let current = entered;
  const location = options.locationThrows
    ? new Proxy({}, { get: () => { throw new Error('location unavailable'); } })
    : {
        hostname: options.hostname ?? 'toosterx.com',
        pathname,
        search,
        hash,
      };
  const history = {
    state: historyState,
    replaceState: (state: unknown, title: string, url: string): void => {
      if (options.replaceThrows) throw new Error('replace failed');
      replaceCalls.push({ state, title, url });
      current = url;
    },
  };
  const sessionStorage = options.sessionThrows
    ? {
        getItem: (): string => { throw new Error('storage blocked'); },
        setItem: (): void => { throw new Error('storage blocked'); },
        removeItem: (): void => { throw new Error('storage blocked'); },
      }
    : {
        getItem: (key: string): string | null => storage.get(key) ?? null,
        setItem: (key: string, value: string): void => { storage.set(key, value); },
        removeItem: (key: string): void => { storage.delete(key); },
      };
  const win: Record<string, unknown> = {};
  runInNewContext(options.source ?? script, {
    location,
    history,
    sessionStorage,
    navigator: { userAgent: options.userAgent ?? 'Mozilla/5.0 (iPhone) Safari/604.1' },
    window: win,
    URLSearchParams,
    console: new Proxy({}, { get: (_target, name) => () => void consoleCalls.push(String(name)) }),
  });
  const hashAfter = options.locationThrows ? hash : String((location as { hash: string }).hash);
  return { replaceCalls, current, storage, consoleCalls, win, hashAfter };
}

function splitUrl(url: string): { pathname: string; search: string; hash: string } {
  const hashAt = url.indexOf('#');
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : url.slice(hashAt);
  const queryAt = beforeHash.indexOf('?');
  return {
    pathname: queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt),
    search: queryAt === -1 ? '' : beforeHash.slice(queryAt),
    hash,
  };
}

function stored(result: RunResult): unknown {
  return JSON.parse(result.storage.get('fcb:diag-loads') ?? 'null');
}

describe('fcb-liff-state 在 index.html 的位置', () => {
  it('是 <head> 裡第一個 script，比 fcb-early-banners 更前面，且在連線提示之後', () => {
    expect(script).not.toBe('');
    const head = rawHtml.slice(0, rawHtml.indexOf('</head>'));
    const first = head.indexOf('<script');
    expect(head.slice(first, first + '<script id="fcb-liff-state">'.length)).toBe('<script id="fcb-liff-state">');
    expect(first).toBeGreaterThan(head.indexOf('rel="dns-prefetch" href="https://fc-football-6c8dc.firebaseapp.com"'));
    expect(first).toBeLessThan(rawHtml.indexOf('<script id="fcb-early-banners">'));
    expect(rawHtml.match(/<script id="fcb-liff-state">/g)).toHaveLength(1);
  });

  it('與 share-link.ts 的 PUBLIC_ID regex 字面相同，且各只出現一次', () => {
    const share = read('src/app/share-link.ts');
    expect(share.split(PUBLIC_ID_LITERAL).length - 1).toBe(1);
    expect(script.split(PUBLIC_ID_LITERAL).length - 1).toBe(1);
  });

  it('只解碼一次：原始碼沒有 decodeURIComponent，也不寫 console 或 location.href', () => {
    expect(script).not.toContain('decodeURIComponent');
    expect(script).not.toContain('console');
    expect(script).not.toContain('.href');
    expect(script).not.toMatch(/window\.(?!(?:__fcbLiffStateConsumed|__fcbLiffCh)\b)/);
    expect(script).toContain('catch (e) {}');
    expect(script).toContain('catch (e2) {}');
    expect(script).toContain("history.replaceState(history.state, '', target)");
  });
});

describe('fcb-liff-state 改寫', () => {
  const sentinel = { marker: 'keep' };

  it.each([
    {
      shape: 'event',
      search: '?liff.state=%3Fevent%3DX&code=a%2Fb&bare&liff.referrer=https%3A%2F%2Fline.me&x=1+2',
      hash: '#access_token=SECRET_H&id_token=aa%3D%3D',
      url: '/events/X?code=a%2Fb&bare&liff.referrer=https%3A%2F%2Fline.me&x=1+2#access_token=SECRET_H&id_token=aa%3D%3D',
    },
    {
      shape: 'team',
      search: '?utm=1&liff.state=%3Fteam%3Dab_CD-12&liff.hback=2',
      hash: '#h=1',
      url: '/teams/ab_CD-12?utm=1&liff.hback=2#h=1',
    },
    {
      shape: 'profile',
      search: '?code=abc&liff.state=%3Fprofile%3Duid_1',
      hash: '#t=1',
      url: '/profile/uid_1?code=abc#t=1',
    },
  ])('$shape 落在正確路徑，其餘參數與 hash 原樣，只改寫一次', ({ search, hash, url }) => {
    const first = run({ search, hash, state: sentinel });
    expect(first.replaceCalls).toEqual([{ state: sentinel, title: '', url }]);
    expect(first.current).toBe(url);
    expect(first.consoleCalls).toEqual([]);
    const again = run({ ...splitUrl(url), state: sentinel });
    expect(again.replaceCalls).toEqual([]);
    expect(again.current).toBe(url);
  });

  it('ID 長度 120 接受', () => {
    const id = 'A'.repeat(120);
    const result = run({ search: `?liff.state=${encodeURIComponent(`?team=${id}`)}` });
    expect(result.replaceCalls.map((call) => call.url)).toEqual([`/teams/${id}`]);
  });

  it('外層 liff.state=%3Fevent%3DX 改成 /events/X，且網址不再有 liff.state', () => {
    const result = run({ search: '?liff.state=%3Fevent%3DX', hash: '#access_token=keep' });
    expect(result.current).toBe('/events/X#access_token=keep');
    expect(result.current).not.toContain('liff.state');
    expect(splitUrl(result.current).pathname).toBe('/events/X');
  });

  it('profile=qr 不改寫；event=qr 與 profile=qrX 照路徑改寫', () => {
    expect(run({ search: '?liff.state=%3Fprofile%3Dqr', hash: '#a=1' }).replaceCalls).toEqual([]);
    expect(run({ search: '?liff.state=%3Fevent%3Dqr' }).current).toBe('/events/qr');
    expect(run({ search: '?liff.state=%3Fprofile%3DqrX' }).current).toBe('/profile/qrX');
  });

  it.each([
    ['兩個 liff.state', '?liff.state=%3Fevent%3DX&liff.state=%3Fteam%3DY'],
    ['外層已有 event', '?event=Y&liff.state=%3Fevent%3DX'],
    ['外層 event 為空仍算有', '?event=&liff.state=%3Fevent%3DX'],
    ['外層已有 team', '?liff.state=%3Fteam%3Dab&team=other'],
    ['外層已有 profile', '?profile=p&liff.state=%3Fevent%3DX'],
    ['雙重編碼', '?liff.state=%253Fevent%253DX'],
    ['壞編碼 %', '?liff.state=%'],
    ['壞編碼截斷', '?liff.state=%3Fevent%3D%'],
    ['壞編碼 %ZZ', '?liff.state=%ZZ'],
    ['ID 含斜線', '?liff.state=%3Fevent%3Da%2Fb'],
    ['ID 含點', `?liff.state=${encodeURIComponent('?event=ab.c')}`],
    ['ID 含空白', `?liff.state=${encodeURIComponent('?event=ab c')}`],
    ['ID 非 ASCII', `?liff.state=${encodeURIComponent('?event=你好')}`],
    ['ID 長度 121', `?liff.state=${encodeURIComponent(`?event=${'a'.repeat(121)}`)}`],
    ['非白名單 ?foo=1', '?liff.state=%3Ffoo%3D1'],
    ['非白名單 /admin', '?liff.state=%2Fadmin'],
    ['參數名被編成 liff%2Estate', '?liff%2Estate=%3Fevent%3DX'],
    ['缺少問號', '?liff.state=event%3DX'],
    ['沒有 liff.state', '?event=X'],
  ])('拒絕：%s', (_label, search) => {
    const hash = '#access_token=keep';
    const result = run({ search, hash });
    expect(result.replaceCalls).toEqual([]);
    expect(result.current).toBe(`/${search}${hash}`);
    expect(result.consoleCalls).toEqual([]);
  });

  it.each(['/events/already', '/admin', '/index.html'])('pathname %s 不是 / 時不改寫', (pathname) => {
    const search = '?liff.state=%3Fevent%3DX';
    const result = run({ pathname, search, hash: '#a=1' });
    expect(result.replaceCalls).toEqual([]);
    expect(result.current).toBe(`${pathname}${search}#a=1`);
  });

  it('replaceState 拋錯時網址不動、不往外拋、不寫 console', () => {
    const search = '?liff.state=%3Fevent%3DX&code=1';
    const hash = '#access_token=1';
    const result = run({ search, hash, replaceThrows: true });
    expect(result.replaceCalls).toEqual([]);
    expect(result.current).toBe(`/${search}${hash}`);
    expect(result.consoleCalls).toEqual([]);
  });

  it('讀 location 拋錯時不往外拋、不寫 console', () => {
    const result = run({ locationThrows: true, search: '?liff.state=%3Fevent%3DX' });
    expect(result.replaceCalls).toEqual([]);
    expect(result.consoleCalls).toEqual([]);
    expect(result.storage.size).toBe(0);
  });
});

describe('fcb-liff-state team+sgi', () => {
  const K = 'A'.repeat(20) + '.' + 'x'.repeat(10) + '_'.repeat(6) + '-'.repeat(6);

  it('合法 sgi 導到 /teams/T?sgi=K，且不再有 liff.state', () => {
    const search = '?liff.state=' + encodeURIComponent('?team=T&sgi=' + K);
    const result = run({ search });
    expect(result.current).toBe('/teams/T?sgi=' + K);
    expect(result.current).not.toContain('liff.state');
    expect(result.replaceCalls).toHaveLength(1);
  });

  it('sgi 不合格時只導到 /teams/T', () => {
    const search = '?liff.state=' + encodeURIComponent('?team=T&sgi=bad');
    const result = run({ search });
    expect(result.current).toBe('/teams/T');
  });

  it('重複 sgi 只導到 /teams/T', () => {
    const search = '?liff.state=' + encodeURIComponent('?team=T&sgi=A&sgi=B');
    const result = run({ search });
    expect(result.current).toBe('/teams/T');
  });

  it('後段其他鍵忽略，只導到 /teams/T', () => {
    const search = '?liff.state=' + encodeURIComponent('?team=T&foo=1');
    const result = run({ search });
    expect(result.current).toBe('/teams/T');
  });

  it('外層參數保留、sgi 放最前且 hash 保留', () => {
    const search = '?utm=1&liff.state=' + encodeURIComponent('?team=T&sgi=' + K);
    const result = run({ search, hash: '#h=1' });
    expect(result.current).toBe('/teams/T?sgi=' + K + '&utm=1#h=1');
  });

  it('event 帶 & 不導向（行為不變）', () => {
    const search = '?liff.state=' + encodeURIComponent('?event=X&sgi=' + K);
    const result = run({ search });
    expect(result.replaceCalls).toEqual([]);
  });

  it('team id 含 %2F 不導向', () => {
    const search = '?liff.state=' + encodeURIComponent('?team=bad%2Fid&sgi=' + K);
    const result = run({ search });
    expect(result.replaceCalls).toEqual([]);
  });
});

describe('fcb-liff-state competition（賽事分享卡經 liff.state）', () => {
  const CID = 'cp_' + 'A'.repeat(20);
  const EN = 'en_' + 'b'.repeat(20);
  const state = (value: string): string => '?liff.state=' + encodeURIComponent(value);

  it('competition＋entry 導到登錄名單頁，且不再有 liff.state', () => {
    const result = run({ search: state(`?competition=${CID}&entry=${EN}`) });
    expect(result.current).toBe(`/competitions/${CID}/entries/${EN}/join`);
    expect(result.current).not.toContain('liff.state');
    expect(result.replaceCalls).toHaveLength(1);
  });

  it('只有 competition 導到賽事頁', () => {
    const result = run({ search: state(`?competition=${CID}`) });
    expect(result.current).toBe(`/competitions/${CID}`);
  });

  it('entry 格式不合法或重複時退回賽事頁', () => {
    for (const tail of ['&entry=bad', `&entry=${EN}x`, `&entry=${EN}&entry=${EN}`, '&entry=']) {
      const result = run({ search: state(`?competition=${CID}${tail}`) });
      expect(result.current).toBe(`/competitions/${CID}`);
    }
  });

  it('cid 不合法不導向', () => {
    for (const bad of ['cp_short', 'xx_' + 'A'.repeat(20), 'cp_' + 'A'.repeat(21), 'cp_' + 'A'.repeat(19) + '%2F']) {
      const result = run({ search: state(`?competition=${bad}&entry=${EN}`) });
      expect(result.replaceCalls).toEqual([]);
    }
  });

  it('competition 重複不導向', () => {
    const result = run({ search: state(`?competition=${CID}&competition=${CID}&entry=${EN}`) });
    expect(result.replaceCalls).toEqual([]);
  });

  it('外層參數與 hash 保留；頂層已帶 competition 時不處理 liff.state', () => {
    const kept = run({ search: '?utm=1&' + state(`?competition=${CID}&entry=${EN}`).slice(1), hash: '#h=1' });
    expect(kept.current).toBe(`/competitions/${CID}/entries/${EN}/join?utm=1#h=1`);
    const top = run({ search: `?competition=${CID}&` + state(`?competition=${CID}`).slice(1) });
    expect(top.replaceCalls).toEqual([]);
  });
});

describe('fcb-liff-state 內測角標紀錄', () => {
  it('next.toosterx.com 只記參數名稱，任何值都不進 sessionStorage', () => {
    const result = run({
      hostname: 'next.toosterx.com',
      search: '?liff.state=%3Fevent%3DSECRET_X&code=SECRET_Y',
      hash: '#access_token=SECRET_H&id_token=SECRET_I&SECRET_BARE',
    });
    expect(result.current).toBe('/events/SECRET_X?code=SECRET_Y#access_token=SECRET_H&id_token=SECRET_I&SECRET_BARE');
    const raw = result.storage.get('fcb:diag-loads') ?? '';
    for (const secret of ['SECRET_X', 'SECRET_Y', 'SECRET_H', 'SECRET_I', 'SECRET_BARE']) {
      expect(raw).not.toContain(secret);
    }
    expect(stored(result)).toEqual([
      { n: 1, path: '/', q: ['liff.state', 'code'], h: ['access_token', 'id_token'], rewrote: true, auto: false },
    ]);
    expect(result.consoleCalls).toEqual([]);
  });

  it.each(['toosterx.com', 'www.toosterx.com', 'localhost', 'next.toosterx.com.evil.test'])(
    '%s 不寫 sessionStorage，改寫仍照做',
    (hostname) => {
      const result = run({
        hostname,
        search: '?liff.state=%3Fevent%3DSECRET_X',
        hash: '#access_token=SECRET_H',
      });
      expect(result.storage.size).toBe(0);
      expect(result.current).toBe('/events/SECRET_X#access_token=SECRET_H');
    },
  );

  it('不改寫時 rewrote 為 false，值仍不進 sessionStorage', () => {
    const result = run({
      hostname: 'next.toosterx.com',
      search: '?liff.state=%3Ffoo%3DSECRET_X&code=SECRET_Y',
      hash: '#access_token=SECRET_H',
    });
    expect(result.replaceCalls).toEqual([]);
    const raw = result.storage.get('fcb:diag-loads') ?? '';
    expect(raw).not.toContain('SECRET_X');
    expect(raw).not.toContain('SECRET_Y');
    expect(raw).not.toContain('SECRET_H');
    expect(stored(result)).toEqual([
      { n: 1, path: '/', q: ['liff.state', 'code'], h: ['access_token'], rewrote: false, auto: false },
    ]);
  });

  it('連續載入序號遞增，最多留 10 筆', () => {
    const session = new Map<string, string>();
    run({ hostname: 'next.toosterx.com', session, pathname: '/' });
    run({ hostname: 'next.toosterx.com', session, pathname: '/events/x' });
    expect(JSON.parse(session.get('fcb:diag-loads') ?? 'null')).toEqual([
      { n: 1, path: '/', q: [], h: [], rewrote: false, auto: false },
      { n: 2, path: '/events/:id', q: [], h: [], rewrote: false, auto: false },
    ]);
    const seed = Array.from({ length: 10 }, (_item, index) => ({
      n: index + 1,
      path: '/old',
      q: ['a'],
      h: [] as string[],
      rewrote: false,
    }));
    session.set('fcb:diag-loads', JSON.stringify(seed));
    const result = run({ hostname: 'next.toosterx.com', session, pathname: '/events/x' });
    const saved = stored(result) as Array<{ n: number; path: string; q: string[]; h: string[]; rewrote: boolean }>;
    expect(saved).toHaveLength(10);
    expect(saved.map((item) => item.n)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const last = saved[saved.length - 1];
    if (!last) throw new Error('缺少最後一筆診斷');
    expect(last).toEqual({ n: 11, path: '/events/:id', q: [], h: [], rewrote: false, auto: false });
  });

  it('sessionStorage 壞掉或丟錯時仍改寫，且不往外拋', () => {
    const broken = new Map<string, string>([['fcb:diag-loads', 'not-json']]);
    const parsed = run({
      hostname: 'next.toosterx.com',
      session: broken,
      search: '?liff.state=%3Fevent%3DX',
      hash: '#a=1',
    });
    expect(parsed.current).toBe('/events/X#a=1');
    expect(stored(parsed)).toEqual([
      { n: 1, path: '/', q: ['liff.state'], h: ['a'], rewrote: true, auto: false },
    ]);
    const thrown = run({
      hostname: 'next.toosterx.com',
      sessionThrows: true,
      search: '?liff.state=%3Fteam%3Dab',
      hash: '#id_token=1',
    });
    expect(thrown.current).toBe('/teams/ab#id_token=1');
    expect(thrown.consoleCalls).toEqual([]);
  });
});

describe('fcb-liff-state 自動登入旗標（站長 11-08 定案 Mini App 分享開頁要自動登入）', () => {
  const MINI_APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) Line/26.16.1 LIFF';
  const LINE_BROWSER_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) Line/26.16.1';

  it('Mini App 內消掉 liff.state 時設旗標', () => {
    const result = run({ search: '?liff.state=%3Fevent%3DX', userAgent: MINI_APP_UA });
    expect(result.current).toBe('/events/X');
    expect(result.win.__fcbLiffStateConsumed).toBe(true);
  });

  it.each([
    ['外部瀏覽器', 'Mozilla/5.0 (iPhone) Safari/604.1'],
    ['LINE 內建瀏覽器（沒有 LIFF）', LINE_BROWSER_UA],
  ])('%s 改寫照做但不設旗標', (_label, userAgent) => {
    const result = run({ search: '?liff.state=%3Fevent%3DX', userAgent });
    expect(result.current).toBe('/events/X');
    expect(result.win.__fcbLiffStateConsumed).toBeUndefined();
  });

  it('沒有改寫時（不符形狀）Mini App 也不設旗標', () => {
    const result = run({ search: '?liff.state=%3Ffoo%3D1', userAgent: MINI_APP_UA });
    expect(result.replaceCalls).toHaveLength(0);
    expect(result.win.__fcbLiffStateConsumed).toBeUndefined();
  });

  it('replaceState 拋錯時不設旗標', () => {
    const result = run({ search: '?liff.state=%3Fevent%3DX', userAgent: MINI_APP_UA, replaceThrows: true });
    expect(result.win.__fcbLiffStateConsumed).toBeUndefined();
  });

  it('UA 判斷與 login-redirect.ts#isLikelyMiniAppUserAgent 相同', () => {
    const source = read('src/data/login-redirect.ts');
    expect(source).toContain(String.raw`/\bLine\//i.test(userAgent) && /\bLIFF\b/.test(userAgent)`);
    expect(script).toContain(String.raw`/\bLine\//i.test(ua) && /\bLIFF\b/.test(ua)`);
  });
});

describe('fcb-liff-state 診斷名稱守門（Opus 終審 P2-1、P3-1、P3-2）', () => {
  it('不像參數名稱的鍵（裸 token）記成 *，路徑 ID 遮成 :id', () => {
    const result = run({
      hostname: 'next.toosterx.com',
      pathname: '/profile/SECRET_UID',
      search: '?SECRET_BARE_TOKEN_THAT_IS_LONG_AND_NOT_A_PARAM_NAME_123456789',
      hash: '#QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo+/abc==',
    });
    const raw = result.storage.get('fcb:diag-loads') ?? '';
    expect(raw).not.toContain('SECRET_');
    expect(raw).not.toContain('QUJD');
    expect(stored(result)).toEqual([
      { n: 1, path: '/profile/:id', q: ['*'], h: ['*'], rewrote: false, auto: false },
    ]);
  });

  it('Mini App 改寫時記 auto: true', () => {
    const result = run({
      hostname: 'next.toosterx.com',
      search: '?liff.state=%3Fevent%3DX',
      userAgent: 'Mozilla/5.0 (iPhone) Line/26.16.1 LIFF',
    });
    expect(stored(result)).toEqual([
      { n: 1, path: '/', q: ['liff.state'], h: [], rewrote: true, auto: true },
    ]);
    expect(result.win.__fcbLiffStateConsumed).toBe(true);
  });
});

describe('fcb-liff-state R2 丁案：Mini App 讀 hash client_id', () => {
  const MINI_APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) Line/26.16.1 LIFF';
  const LINE_BROWSER_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) Line/26.16.1';
  const KEY = 'fcb:liff-ch';
  const seeded = (value: string): Map<string, string> => new Map([[KEY, value]]);

  it('T1 Mini App；hash 有 access_token 與 client_id=2009525299 → 寫入 session 與 global，hash 不動、不 replaceState', () => {
    const hash = '#access_token=x&client_id=2009525299';
    const result = run({ hash, userAgent: MINI_APP_UA });
    expect(result.storage.get(KEY)).toBe('2009525299');
    expect(result.win.__fcbLiffCh).toBe('2009525299');
    expect(result.hashAfter).toBe(hash);
    expect(result.current).toBe(`/${hash}`);
    expect(result.replaceCalls).toEqual([]);
  });

  it('T2 正式頻道 client_id=2009525300 蓋掉先前的 2009525299', () => {
    const result = run({
      hash: '#access_token=x&client_id=2009525300',
      userAgent: MINI_APP_UA,
      session: seeded('2009525299'),
    });
    expect(result.storage.get(KEY)).toBe('2009525300');
    expect(result.win.__fcbLiffCh).toBe('2009525300');
  });

  it('T3 只有 access_token、沒有 client_id → 移除舊值，global 為空字串', () => {
    const result = run({ hash: '#access_token=x', userAgent: MINI_APP_UA, session: seeded('2009525299') });
    expect(result.storage.has(KEY)).toBe(false);
    expect(result.win.__fcbLiffCh).toBe('');
  });

  it('T4 只有 client_id、沒有 access_token → session 不變，global 不設', () => {
    const result = run({ hash: '#client_id=2009525298', userAgent: MINI_APP_UA, session: seeded('2009525299') });
    expect(result.storage.get(KEY)).toBe('2009525299');
    expect('__fcbLiffCh' in result.win).toBe(false);
  });

  it.each([
    ['一般瀏覽器', 'Mozilla/5.0 (iPhone) Safari/604.1'],
    ['LINE 內建瀏覽器（沒有 LIFF）', LINE_BROWSER_UA],
  ])('T5 %s：hash 完整也什麼都不寫', (_label, userAgent) => {
    const fresh = run({ hash: '#access_token=x&client_id=2009525299', userAgent });
    expect(fresh.storage.has(KEY)).toBe(false);
    expect('__fcbLiffCh' in fresh.win).toBe(false);
    const kept = run({ hash: '#access_token=x', userAgent, session: seeded('2009525299') });
    expect(kept.storage.get(KEY)).toBe('2009525299');
    expect('__fcbLiffCh' in kept.win).toBe(false);
  });

  it.each([
    ['abc', '#access_token=x&client_id=abc'],
    ['10 位數字後多 x', '#access_token=x&client_id=2009525299x'],
    ['9 位數', '#access_token=x&client_id=200952529'],
    ['11 位數', '#access_token=x&client_id=20095252990'],
    ['空值', '#access_token=x&client_id='],
    ['兩個 client_id', '#access_token=x&client_id=2009525299&client_id=2009525298'],
  ])('T6 client_id 異常（%s）且 access_token 剛好一個 → 移除 session、global 為空字串', (_label, hash) => {
    const result = run({ hash, userAgent: MINI_APP_UA, session: seeded('2009525299') });
    expect(result.storage.has(KEY)).toBe(false);
    expect(result.win.__fcbLiffCh).toBe('');
  });

  it('T6 兩個 access_token → 什麼都不寫', () => {
    const result = run({
      hash: '#access_token=x&access_token=y&client_id=2009525298',
      userAgent: MINI_APP_UA,
      session: seeded('2009525299'),
    });
    expect(result.storage.get(KEY)).toBe('2009525299');
    expect('__fcbLiffCh' in result.win).toBe(false);
  });

  it('T7 sessionStorage 丟錯 → 不拋出；global 仍是 2009525299；T-093 改寫結果不變', () => {
    const input = {
      search: '?liff.state=%3Fevent%3Dabc',
      hash: '#access_token=x&client_id=2009525299',
      userAgent: MINI_APP_UA,
    };
    let thrown: RunResult | undefined;
    expect(() => { thrown = run({ ...input, sessionThrows: true }); }).not.toThrow();
    if (!thrown) throw new Error('缺少執行結果');
    expect(thrown.win.__fcbLiffCh).toBe('2009525299');
    const normal = run(input);
    expect(thrown.replaceCalls).toEqual(normal.replaceCalls);
    expect(thrown.current).toBe(normal.current);
    expect(thrown.current).toBe('/events/abc#access_token=x&client_id=2009525299');
    expect(thrown.win.__fcbLiffStateConsumed).toBe(true);
    expect(thrown.consoleCalls).toEqual([]);
  });

  it('T8 liff.state 與帶 client_id 的 hash 同時出現：照樣改寫並保留 hash，session 也寫入', () => {
    const result = run({
      search: '?liff.state=%3Fevent%3Dabc',
      hash: '#access_token=x&client_id=2009525298',
      userAgent: MINI_APP_UA,
    });
    expect(result.current).toBe('/events/abc#access_token=x&client_id=2009525298');
    expect(result.replaceCalls).toHaveLength(1);
    expect(result.win.__fcbLiffStateConsumed).toBe(true);
    expect(result.storage.get(KEY)).toBe('2009525298');
    expect(result.win.__fcbLiffCh).toBe('2009525298');
  });

  it('T9 各情境都不寫 console；session 的值只會是 10 位數字', () => {
    const hashes = [
      '#access_token=SECRET_T&client_id=2009525299',
      '#access_token=SECRET_T&client_id=2009525300',
      '#access_token=SECRET_T',
      '#client_id=2009525299',
      '#access_token=SECRET_T&client_id=abc',
      '#access_token=SECRET_T&client_id=2009525299x',
      '#access_token=SECRET_T&client_id=1&client_id=2',
      '#access_token=a&access_token=b&client_id=2009525299',
      '#id_token=SECRET_I&access_token=SECRET_T&client_id=2009525298&context_token=SECRET_C',
      '',
    ];
    const userAgents = [MINI_APP_UA, LINE_BROWSER_UA, 'Mozilla/5.0 (iPhone) Safari/604.1'];
    for (const hash of hashes) {
      for (const userAgent of userAgents) {
        for (const hostname of ['toosterx.com', 'next.toosterx.com']) {
          for (const sessionThrows of [false, true]) {
            const result = run({ hash, userAgent, hostname, sessionThrows, search: '?liff.state=%3Fevent%3Dabc' });
            expect(result.consoleCalls).toEqual([]);
            const value = result.storage.get(KEY);
            if (value !== undefined) expect(value).toMatch(/^\d{10}$/);
            const ch = result.win.__fcbLiffCh;
            if (ch !== undefined) expect(ch).toMatch(/^(\d{10})?$/);
            const raw = [...result.storage.values()].join('|');
            expect(raw).not.toContain('SECRET_');
          }
        }
      }
    }
  });
});

describe('fcb-liff-state 登入回跳還原（外部瀏覽器 OAuth 回跳）', () => {
  const AUTH = 'code=C%2Fx&state=S&liffClientId=1&liffRedirectUri=https%3A%2F%2Ftoosterx.com%2F';
  const oauth = (value: string, extra = ''): string => `?liff.state=${encodeURIComponent(value)}&${AUTH}${extra}`;
  const CID = 'cp_' + 'A'.repeat(20);
  const EN = 'en_' + 'b'.repeat(20);
  const sentinel = { marker: 'keep' };

  it.each([
    ['正1 首頁帶 lineAppVersion', oauth('?lineAppVersion=1'), '', `/?lineAppVersion=1&${AUTH}`],
    ['正2 外層重複 lineAppVersion 略過', oauth('?lineAppVersion=26.19.2', '&lineAppVersion=26.19.2'), '', `/?lineAppVersion=26.19.2&${AUTH}`],
    ['正3 活動頁', oauth('/events/abc'), '', `/events/abc?${AUTH}`],
    ['正4 俱樂部頁帶 query', oauth('/teams/t1?tab=2'), '', `/teams/t1?tab=2&${AUTH}`],
    ['正5 賽事登錄頁', oauth(`/competitions/${CID}/entries/${EN}/join`), '', `/competitions/${CID}/entries/${EN}/join?${AUTH}`],
    ['正6 外來追蹤參數', oauth('?fbclid=x&utm_source=a'), '', `/?fbclid=x&utm_source=a&${AUTH}`],
    ['正7 hash 保留', oauth('/profile'), '#x=1', `/profile?${AUTH}#x=1`],
    ['外層 liff.state 不在第一個，順序照舊', `?${AUTH}&liff.state=${encodeURIComponent('/events/abc')}`, '', `/events/abc?${AUTH}`],
  ])('%s', (_label, search, hash, url) => {
    const result = run({ search, hash, state: sentinel });
    expect(result.replaceCalls).toEqual([{ state: sentinel, title: '', url }]);
    expect(result.current).toBe(url);
    // code 與 liffRedirectUri 逐字原樣保留
    expect(result.current).toContain('code=C%2Fx&state=S&liffClientId=1&liffRedirectUri=https%3A%2F%2Ftoosterx.com%2F');
    expect(result.current).not.toContain('liff.state');
    expect(hasLoginRedirectParams(`https://toosterx.com${url}`)).toBe(true);
    expect(result.win.__fcbLiffStateConsumed).toBeUndefined();
    expect(result.consoleCalls).toEqual([]);
    const again = run({ ...splitUrl(url), state: sentinel });
    expect(again.replaceCalls).toEqual([]);
  });

  it('內層第二個以後的 event／team／competition／profile 鍵照還原，交給 SPA 路由（顧問 §3.1685 定案）', () => {
    const search = `?liff.state=%2F%3Ffoo%3D1%26event%3Dabc&${AUTH}`;
    const result = run({ search });
    const url = `/?foo=1&event=abc&${AUTH}`;
    expect(result.replaceCalls.map((call) => call.url)).toEqual([url]);
    // SPA 照分享連結導向，並帶著授權參數給 liff.init
    expect(resolveShareLink(url)).toBe('/events/abc');
    expect(hasLoginRedirectParams(`https://toosterx.com${carryLoginRedirectParams(url, '/events/abc')}`)).toBe(true);
    for (const [value, expected] of [
      ['?utm_source=a&team=t1', `/?utm_source=a&team=t1&${AUTH}`],
      [`?x=1&competition=${CID}`, `/?x=1&competition=${CID}&${AUTH}`],
      ['/events/abc?ref=1&profile=u1', `/events/abc?ref=1&profile=u1&${AUTH}`],
    ] as const) {
      expect(run({ search: oauth(value) }).current).toBe(expected);
    }
  });

  it('現有分支已產生目的地時新分支不介入（結果同現狀）', () => {
    const result = run({ search: `?liff.state=%3Fevent%3Dabc&${AUTH}` });
    expect(result.replaceCalls.map((call) => call.url)).toEqual([`/events/abc?${AUTH}`]);
  });

  it.each([
    ['反1 //evil.com/x', oauth('//evil.com/x')],
    ['反2 /\\evil', oauth('/\\evil')],
    ['反2 含反斜線', oauth('/a\\b')],
    ['反3 完整網址', oauth('https://evil.com/')],
    ['反4 路徑含 @', oauth('/a@b')],
    ['反4 query 含 @', oauth('?x=a@b')],
    ['反5 路徑含冒號', oauth('/x:y')],
    ['反5 query 含 ://', oauth('?u=https://e')],
    ['反6 含換行', oauth('/a' + String.fromCharCode(10) + 'b')],
    ['反6 含 NUL', oauth('/a' + String.fromCharCode(0))],
    ['反7 長度 513', oauth('/' + 'a'.repeat(512))],
    ['反8 ..', oauth('/a/../admin')],
    ['反8 .', oauth('/./a')],
    ['反8 //', oauth('/a//b')],
    ['路徑 %2e%2e', oauth('/%2e%2e/admin')],
    ['路徑 %2E 大寫', oauth('/%2E%2E/admin')],
    ['路徑 %2F', oauth('/a%2Fb')],
    ['路徑 %5C', oauth('/%5Cevil')],
    ['路徑 %5c 小寫', oauth('/%5cevil')],
    ['反9 內層 fcbHandoff', oauth('?fcbHandoff=h1')],
    ['反9 路徑＋內層 fcbHandoff', oauth('/events/7?tab=2&fcbHandoff=h1')],
    ['反10 內層 code', oauth('?code=X')],
    ['反10 內層 liff.state', oauth('?liff.state=x')],
    ['反10 內層 liff.hback', oauth('?liff.hback=2')],
    ['反10 內層 liffRedirectUri', oauth('/events/a?liffRedirectUri=x')],
    ['反11 現有分支拒絕的 ID', oauth('?event=a.b')],
    ['反11 內層第一個鍵是 profile=qr', oauth('?profile=qr')],
    ['反12 沒有 code（liff.line.me 永久連結）', `?liff.state=${encodeURIComponent('/events/abc')}`],
    ['反13 只有 code、沒有 liffClientId', `?liff.state=${encodeURIComponent('/events/abc')}&code=C`],
    ['反14 兩個 liff.state', oauth('/events/abc', `&liff.state=${encodeURIComponent('/events/x')}`)],
    ['反14 兩個 code', oauth('/events/abc', '&code=D')],
    ['反15 外層已有 event', oauth('/events/abc', '&event=abc')],
    ['反15 外層已有 team', oauth('/events/abc', '&team=')],
    ['反17 外層 error', oauth('/events/abc', '&error=access_denied')],
    ['外層 fcbHandoff', oauth('/events/abc', '&fcbHandoff=h1')],
    ['反19 空字串', oauth('')],
    ['開頭不是 / 或 ?', oauth('events/abc')],
    ['雙重編碼', `?liff.state=%252Fevents%252Fabc&${AUTH}`],
    ['query 含空白', oauth('?a=b c')],
    ['路徑 %25 雙重編碼', oauth('/%252Fevil.com')],
    ['query %25 雙重編碼', oauth('/?%252563ode=x')],
    ['query 含 ;', oauth('/?a=1;code=evil')],
    ['內層 liff. 開頭的任何鍵', oauth('?liff.anything=1')],
    ['字面 tab', oauth('/a' + String.fromCharCode(9) + 'b')],
    ['Unicode 斜線 ∕', oauth('/' + String.fromCharCode(0x2215) + 'evil.com')],
    ['全形斜線 ／', oauth('/' + String.fromCharCode(0xff0f) + 'evil.com')],
    ['沒有 liffRedirectUri', `?liff.state=${encodeURIComponent('/events/abc')}&code=C&state=S&liffClientId=1`],
    ['兩個 liffRedirectUri', oauth('/events/abc', '&liffRedirectUri=R2')],
  ])('不動：%s', (_label, search) => {
    const result = run({ search, hash: '' });
    expect(result.replaceCalls).toEqual([]);
    expect(result.current).toBe(`/${search}`);
    expect(result.consoleCalls).toEqual([]);
  });

  it('反16 Mini App UA 不動，也不設自動登入旗標', () => {
    const result = run({ search: oauth('/events/abc'), userAgent: 'Mozilla/5.0 (iPhone) Line/26.16.1 LIFF' });
    expect(result.replaceCalls).toEqual([]);
    expect(result.win.__fcbLiffStateConsumed).toBeUndefined();
  });

  it('反18 路徑不是 / 不動', () => {
    const search = oauth('/events/abc');
    const result = run({ pathname: '/x', search });
    expect(result.replaceCalls).toEqual([]);
    expect(result.current).toBe(`/x${search}`);
  });

  it('replaceState 丟錯時網址不變、不往外拋', () => {
    const search = oauth('/events/abc');
    let result: RunResult | undefined;
    expect(() => { result = run({ search, replaceThrows: true }); }).not.toThrow();
    expect(result?.current).toBe(`/${search}`);
    expect(result?.consoleCalls).toEqual([]);
  });

  it('RESTORE_OAUTH_STATE=false（現狀）時一律不動，現有分支照舊', () => {
    expect(script.split('var RESTORE_OAUTH_STATE = true;').length - 1).toBe(1);
    const off = script.replace('var RESTORE_OAUTH_STATE = true;', 'var RESTORE_OAUTH_STATE = false;');
    for (const search of [oauth('?lineAppVersion=1'), oauth('/events/abc'), oauth('?foo=1&event=abc')]) {
      expect(run({ search, source: off }).replaceCalls).toEqual([]);
    }
    expect(run({ search: '?liff.state=%3Fevent%3DX', source: off }).current).toBe('/events/X');
  });

  it('註解寫明依賴 LIFF endpoint 是根目錄', () => {
    expect(script).toContain('relies on LIFF endpoint = site root (confirmed 2026-12-14)');
  });

  it('replaceState 丟錯時診斷記 rewrote: false、不記 oauth（成功後才寫）', () => {
    const result = run({ hostname: 'next.toosterx.com', search: oauth('/events/abc'), replaceThrows: true });
    expect(result.current).toBe(`/${oauth('/events/abc')}`);
    expect(stored(result)).toEqual([
      { n: 1, path: '/', q: ['liff.state', 'code', 'state', 'liffClientId', 'liffRedirectUri'], h: [], rewrote: false, auto: false },
    ]);
  });

  it('性質：凡是被還原的網址都同源，四個 OAuth 參數原樣各一個', () => {
    let seed = 20261214;
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const prefixes = ['/', '?', '/events/', '/?', '//', '/\\', ''];
    const tokens = [
      'a', 'b1', '/', '//', '?', '&', '=', '.', '..', '%', '%2e', '%2F', '%5c', '%25', '%09', '%0A', '%3A', ':', '@', '#',
      ';', '\\', '\t', '∕', '／', ' ', '+', '~', 'code=x', 'state=y', 'liff.hback=2', 'liff.x=1', 'liffRedirectUri=z',
      'event=e1', 'team=t', 'next=//evil.com', 'evil.com', 'http:', 'https://e', '?x=1', '&y=2', 'fcbHandoff=h',
    ];
    const ORIGIN = 'https://toosterx.com';
    let restored = 0;
    for (let i = 0; i < 4000; i++) {
      let value = prefixes[rand(prefixes.length)] ?? '';
      const count = 1 + rand(6);
      for (let k = 0; k < count; k++) value += tokens[rand(tokens.length)] ?? '';
      const result = run({ search: oauth(value) });
      if (result.replaceCalls.length === 0) {
        expect(result.current).toBe(`/${oauth(value)}`);
        continue;
      }
      restored++;
      expect(result.replaceCalls).toHaveLength(1);
      const url = result.current;
      expect(url.charAt(0)).toBe('/');
      expect(url.charAt(1)).not.toBe('/');
      expect(url.charAt(1)).not.toBe('\\');
      const parsed = new URL(url, ORIGIN);
      expect(parsed.origin).toBe(ORIGIN);
      for (const [key, raw] of [['code', 'C%2Fx'], ['state', 'S'], ['liffClientId', '1'], ['liffRedirectUri', 'https%3A%2F%2Ftoosterx.com%2F']] as const) {
        expect(parsed.searchParams.getAll(key)).toEqual([decodeURIComponent(raw)]);
        expect(url.split(`${key}=${raw}`).length - 1).toBeGreaterThanOrEqual(1);
      }
      expect(parsed.searchParams.has('liff.state')).toBe(false);
    }
    expect(restored).toBeGreaterThan(100);
  });

  it.each([
    ['/%09/evil.com', `/%09/evil.com?${AUTH}`],
    ['?next=//evil.com', `/?next=//evil.com&${AUTH}`],
  ])('同源還原：%s', (value, url) => {
    const result = run({ search: oauth(value) });
    expect(result.current).toBe(url);
    expect(new URL(result.current, 'https://toosterx.com').origin).toBe('https://toosterx.com');
  });

  it('next.toosterx.com 診斷多記 oauth: true，值不進 sessionStorage；其他網域不寫', () => {
    const search = `?liff.state=${encodeURIComponent('/events/SECRET_X')}&code=SECRET_Y&liffClientId=1&liffRedirectUri=SECRET_R`;
    const result = run({ hostname: 'next.toosterx.com', search });
    expect(result.current).toBe('/events/SECRET_X?code=SECRET_Y&liffClientId=1&liffRedirectUri=SECRET_R');
    const raw = result.storage.get('fcb:diag-loads') ?? '';
    for (const secret of ['SECRET_X', 'SECRET_Y', 'SECRET_R']) expect(raw).not.toContain(secret);
    expect(stored(result)).toEqual([
      { n: 1, path: '/', q: ['liff.state', 'code', 'liffClientId', 'liffRedirectUri'], h: [], rewrote: true, auto: false, oauth: true },
    ]);
    expect(run({ search }).storage.size).toBe(0);
  });
});
describe('開團接續記號的 liff.state', () => {
  const T = '1767000000000';
  const LIFF = 'Mozilla/5.0 (iPhone) Line/14.0.0 LIFF';
  const state = (value: string): string => `?liff.state=${encodeURIComponent(value)}`;

  it('Mini App：改成 /?fcbCreate=…、保留 hash、設接手旗標', () => {
    const result = run({ search: state(`?fcbCreate=${T}`), hash: '#access_token=keep', userAgent: LIFF });
    expect(result.current).toBe(`/?fcbCreate=${T}#access_token=keep`);
    expect(result.win.__fcbLiffStateConsumed).toBe(true);
  });

  it('一般瀏覽器：同樣改寫、不設旗標，外層其他參數保留', () => {
    const result = run({ search: `${state(`?fcbCreate=${T}`)}&utm_source=a%20b` });
    expect(result.current).toBe(`/?fcbCreate=${T}&utm_source=a%20b`);
    expect(result.win.__fcbLiffStateConsumed).toBeUndefined();
  });

  it.each(['m01a', 'm24l', 'other'])('多一個廣告代號 %s：一起還原', (ad) => {
    const result = run({ search: state(`?fcbCreate=${T}&fcbAd=${ad}`), hash: '#access_token=keep', userAgent: LIFF });
    expect(result.current).toBe(`/?fcbCreate=${T}&fcbAd=${ad}#access_token=keep`);
    expect(result.win.__fcbLiffStateConsumed).toBe(true);
  });

  it('授權回跳（帶 code）：記號與代號一起還原', () => {
    const result = run({ search: `${state(`?fcbCreate=${T}&fcbAd=m01a`)}&code=c&state=s&liffClientId=1&liffRedirectUri=r` });
    expect(result.current).toBe(`/?fcbCreate=${T}&fcbAd=m01a&code=c&state=s&liffClientId=1&liffRedirectUri=r`);
  });

  it.each([
    ['順序相反', state(`?fcbAd=m01a&fcbCreate=${T}`)],
    ['只有代號', state('?fcbAd=m01a')],
    ['重複代號', state(`?fcbCreate=${T}&fcbAd=m01a&fcbAd=m01a`)],
    ['重複記號', state(`?fcbCreate=${T}&fcbAd=m01a&fcbCreate=${T}`)],
    ['再多一個參數', state(`?fcbCreate=${T}&fcbAd=m01a&x=1`)],
    ['第二欄是別的鍵', state(`?fcbCreate=${T}&next=m01a`)],
    ['代號是網址', state(`?fcbCreate=${T}&fcbAd=//evil.com`)],
    ['代號夾帶編碼', state(`?fcbCreate=${T}&fcbAd=m01%61`)],
    ['代號太長', state(`?fcbCreate=${T}&fcbAd=m01abc`)],
    ['代號大寫', state(`?fcbCreate=${T}&fcbAd=F01A`)],
    ['代號空的', state(`?fcbCreate=${T}&fcbAd=`)],
    ['代號夾帶片段', state(`?fcbCreate=${T}&fcbAd=m01a#x`)],
    ['帶路徑', state(`/x?fcbCreate=${T}&fcbAd=m01a`)],
    ['外層也有代號', `${state(`?fcbCreate=${T}&fcbAd=m01a`)}&fcbAd=m01b`],
    ['帶 fcbHandoff', `${state(`?fcbCreate=${T}&fcbAd=m01a`)}&fcbHandoff=h`],
  ])('兩欄格式以外不改寫：%s', (_name, search) => {
    const result = run({ search, userAgent: LIFF });
    expect(result.replaceCalls).toHaveLength(0);
    expect(result.win.__fcbLiffStateConsumed).toBeUndefined();
  });

  it.each([
    ['位數不對', state('?fcbCreate=123')],
    ['重複', state(`?fcbCreate=${T}&fcbCreate=${T}`)],
    ['狀態夾帶其他參數', state(`?fcbCreate=${T}&x=1`)],
    ['兩個 liff.state', `${state(`?fcbCreate=${T}`)}&liff.state=%3Fa%3D1`],
    ['帶 fcbHandoff', `${state(`?fcbCreate=${T}`)}&fcbHandoff=h`],
    ['帶 code（Mini App）', `${state(`?fcbCreate=${T}`)}&code=c`],
  ])('不改寫：%s', (_name, search) => {
    const result = run({ search, userAgent: LIFF });
    expect(result.replaceCalls).toHaveLength(0);
    expect(result.win.__fcbLiffStateConsumed).toBeUndefined();
  });
});
