import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const liff = {
    init: vi.fn(async () => undefined),
    isLoggedIn: vi.fn(() => false),
    isInClient: vi.fn(() => false),
    login: vi.fn(),
    logout: vi.fn(),
    getAccessToken: vi.fn(() => 'line-access-token'),
    getProfile: vi.fn(async () => ({ displayName: '王大明', pictureUrl: null })),
  };
  return {
    liff,
    emulator: false,
    currentUser: null as null | { uid: string },
    begin: vi.fn(async (uri: string): Promise<string | null> => `${uri}${uri.includes('?') ? '&' : '?'}fcbHandoff=abc`),
  };
});

vi.mock('@line/liff', () => ({ default: h.liff }));
vi.mock('./callables', () => ({ callFn: vi.fn() }));
vi.mock('./firebase', () => ({
  getFirebase: vi.fn(async () => ({ auth: { currentUser: h.currentUser } })),
  shouldUseEmulator: () => h.emulator,
}));
vi.mock('firebase/auth', () => ({
  signOut: vi.fn(async () => undefined),
  signInWithCustomToken: vi.fn(),
  onAuthStateChanged: vi.fn(() => () => undefined),
}));
vi.mock('@/features/login-handoff/start', () => ({
  beginLoginHandoff: (uri: string) => h.begin(uri),
}));

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

type AuthModule = typeof import('./auth');
let auth: AuthModule;

function setPlatform(ua: string, touch: number, standalone: boolean): void {
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: ua });
  Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: touch });
  Object.defineProperty(window.navigator, 'standalone', { configurable: true, value: standalone });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: standalone && query === '(display-mode: standalone)',
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_LIFF_ID', 'test-liff-id');
  h.emulator = false;
  h.currentUser = null;
  h.liff.init.mockReset().mockImplementation(async () => undefined);
  h.liff.login.mockClear();
  h.liff.isLoggedIn.mockReset().mockReturnValue(false);
  h.liff.isInClient.mockReset().mockReturnValue(false);
  h.begin.mockReset().mockImplementation(async (uri: string) => (
    `${uri}${uri.includes('?') ? '&' : '?'}fcbHandoff=abc`
  ));
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
  setPlatform(DESKTOP, 0, false);
  auth = await import('./auth');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doMock('@/features/login-handoff/start', () => ({
    beginLoginHandoff: (uri: string) => h.begin(uri),
  }));
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

describe('導向 LINE 前先標記離站（顧問 §3.2078）', () => {
  async function leavingAtLogin(): Promise<{ at: boolean[]; reset: () => void }> {
    const leaving = await import('@/core/leaving');
    const at: boolean[] = [];
    h.liff.login.mockImplementation(() => { at.push(leaving.isLeaving()); });
    return { at, reset: () => { leaving._resetLeavingForTest(); h.liff.login.mockReset(); } };
  }

  it.each([
    ['首頁', '/', false],
    ['其他頁', '/activities', false],
    ['主畫面轉交', '/', true],
  ])('%s', async (_name, path, standalone) => {
    if (standalone) {
      setPlatform(IPHONE, 5, true);
      auth.acknowledgeMobileLoginHint();
    }
    history.replaceState(null, '', path);
    const { at, reset } = await leavingAtLogin();
    try {
      await auth.signIn().catch(() => undefined);
      expect(at).toEqual([true]);
    } finally {
      reset();
    }
  });

  it('登入一開始就擋住自動更新的重整；失敗後放開，載入守門用的離站標記不受影響', async () => {
    const leaving = await import('@/core/leaving');
    let failInit: (err: Error) => void = () => {};
    h.liff.init.mockImplementation(() => new Promise((_resolve, reject) => { failInit = reject; }));
    const pending = auth.signIn().catch(() => undefined);
    expect(leaving.mustDeferReload()).toBe(true);
    expect(leaving.isLeaving()).toBe(false);
    await vi.waitFor(() => expect(h.liff.init).toHaveBeenCalled());
    failInit(new Error('init'));
    await pending;
    expect(leaving.mustDeferReload()).toBe(false);
  });

  it('沒有真的導向（轉交等待中）就不標記', async () => {
    setPlatform(IPHONE, 5, true);
    auth.acknowledgeMobileLoginHint();
    h.begin.mockResolvedValue(null);
    await auth.signIn().catch(() => undefined);
    expect((await import('@/core/leaving')).isLeaving()).toBe(false);
  });
});

describe('主畫面登入轉交', () => {
  it('主畫面模式帶 fcbHandoff 呼叫 liff.login，首頁也帶乾淨 redirectUri', async () => {
    setPlatform(IPHONE, 5, true);
    auth.acknowledgeMobileLoginHint();
    const err = await auth.signIn().catch((e: unknown) => e);
    const clean = new URL('/', location.origin).toString();
    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.begin).toHaveBeenCalledWith(clean);
    expect(h.liff.login).toHaveBeenCalledTimes(1);
    const arg = h.liff.login.mock.calls[0]?.[0] as { redirectUri?: string } | undefined;
    expect(arg?.redirectUri).toContain('fcbHandoff=');
    expect(arg?.redirectUri?.startsWith(clean)).toBe(true);
  });

  it('已有等待中的轉交：不呼叫 liff.login', async () => {
    setPlatform(IPHONE, 5, true);
    auth.acknowledgeMobileLoginHint();
    h.begin.mockResolvedValueOnce(null);
    const err = await auth.signIn().catch((e: unknown) => e);
    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  it('beginLoginHandoff 失敗不退回一般 liff.login', async () => {
    setPlatform(IPHONE, 5, true);
    auth.acknowledgeMobileLoginHint();
    h.begin.mockRejectedValueOnce(new Error('handoff boom'));
    const err = await auth.signIn().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('handoff boom');
    expect(auth.isLoginRedirectingError(err)).toBe(false);
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(h.liff.init).toHaveBeenCalled();
  });

  it('動態載入失敗不退回一般 liff.login', async () => {
    vi.resetModules();
    vi.doMock('@/features/login-handoff/start', () => ({
      get beginLoginHandoff(): (uri: string) => Promise<string | null> {
        throw new Error('chunk fail');
      },
    }));
    try {
      const fresh = await import('./auth');
      setPlatform(IPHONE, 5, true);
      history.replaceState(null, '', '/');
      fresh.acknowledgeMobileLoginHint();
      const err = await fresh.signIn().catch((e: unknown) => e);
      expect((err as Error).message).toContain('chunk fail');
      expect(fresh.isLoginRedirectingError(err)).toBe(false);
      expect(h.liff.login).not.toHaveBeenCalled();
      expect(h.liff.init).toHaveBeenCalled();
    } finally {
      vi.doMock('@/features/login-handoff/start', () => ({
        beginLoginHandoff: (uri: string) => h.begin(uri),
      }));
    }
  });

  it('網址有 fcbHandoff 時 signIn 不 liff.init', async () => {
    history.replaceState(null, '', '/?fcbHandoff=ab&code=c&liffClientId=1');
    const err = await auth.signIn().catch((e: unknown) => e);
    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.liff.init).not.toHaveBeenCalled();
    expect(h.begin).not.toHaveBeenCalled();
  });

  it('這次轉交之後，下一次要再經過提示框', async () => {
    setPlatform(IPHONE, 5, true);
    const events = await import('@/core/events');
    const hints: number[] = [];
    const stop = events.on('auth:mobile-login-hint', () => { hints.push(1); });
    try {
      auth.acknowledgeMobileLoginHint();
      await auth.signIn().catch((e: unknown) => e);
      expect(h.begin).toHaveBeenCalledTimes(1);
      expect(h.liff.login).toHaveBeenCalledTimes(1);
      expect(hints).toEqual([]);
      const second = await auth.signIn().catch((e: unknown) => e);
      expect(auth.isLoginRedirectingError(second)).toBe(true);
      expect(hints).toEqual([1]);
      expect(h.begin).toHaveBeenCalledTimes(1);
      expect(h.liff.login).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it('桌機首頁維持不帶 redirectUri', async () => {
    const err = await auth.signIn().catch((e: unknown) => e);
    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.liff.login).toHaveBeenCalledOnce();
    expect(h.liff.login).toHaveBeenCalledWith();
    expect(h.begin).not.toHaveBeenCalled();
  });

  it('iPhone 分頁先顯示提示，不開始轉交', async () => {
    setPlatform(IPHONE, 5, false);
    const err = await auth.signIn().catch((e: unknown) => e);
    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.begin).not.toHaveBeenCalled();
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  describe('開團專用網址進站（/create-event）', () => {
    const MARK = '?fcbCreate=1767000000000&fcbAd=m01a';
    const LONG = `?utm_source=meta&fbclid=${'x'.repeat(600)}&${MARK.slice(1)}`;

    it('回跳網址只有首頁＋記號＋代號，不帶 UTM 與 fbclid', async () => {
      (await import('@/core/create-landing')).createLanding.here = true;
      history.replaceState(null, '', `/${LONG}#x`);
      await auth.signIn({ auto: true }).catch((e: unknown) => e);
      expect(h.liff.login).toHaveBeenCalledWith({ redirectUri: `${location.origin}/${MARK}` });
    });

    it('主畫面轉交也用同一個網址', async () => {
      (await import('@/core/create-landing')).createLanding.here = true;
      setPlatform(IPHONE, 5, true);
      auth.acknowledgeMobileLoginHint();
      history.replaceState(null, '', `/${LONG}`);
      await auth.signIn().catch((e: unknown) => e);
      expect(h.begin).toHaveBeenCalledWith(`${location.origin}/${MARK}`);
    });

    it('記號已拿掉、或不是從專用網址進站：帶目前網址，不帶廣告參數；清完是首頁就不帶', async () => {
      history.replaceState(null, '', '/?utm_source=meta&fcbCreate=1767000000000');
      await auth.signIn().catch((e: unknown) => e);
      expect(h.liff.login).toHaveBeenLastCalledWith({ redirectUri: `${location.origin}/?fcbCreate=1767000000000` });
      (await import('@/core/create-landing')).createLanding.here = true;
      history.replaceState(null, '', '/?utm_source=meta');
      await auth.signIn().catch((e: unknown) => e);
      expect(h.liff.login).toHaveBeenLastCalledWith();
    });
  });

  describe('各頁登入：網址要用到的參數都在，廣告參數不帶', () => {
    const AD = 'utm_source=meta&utm_campaign=c&fbclid=x&gclid=y';
    const SGI = `${'A'.repeat(20)}.${'b-_1'.repeat(5)}cd`;
    const CID = `cp_${'a'.repeat(20)}`;
    const EN = `en_${'b'.repeat(20)}`;
    it.each([
      ['活動頁', '/events/e1?tab=2', '#top'],
      ['活動分享連結', '/?event=e1', ''],
      ['俱樂部邀請頁', `/teams/t1?sgi=${SGI}`, ''],
      ['俱樂部邀請分享連結', `/?team=t1&sgi=${SGI}`, ''],
      ['賽事邀請登錄頁', `/competitions/${CID}/entries/${EN}/join`, ''],
      ['記分邀請（代碼在 # 後面）', `/competitions/${CID}/invite`, '#i=iv1&c=CODE_1'],
      ['賽事邀請分享連結', `/?competition=${CID}&entry=${EN}`, ''],
    ])('%s：一般登入與主畫面轉交', async (_name, page, hash) => {
      // 和真的轉交流程（login-handoff/start.ts）一樣用 URL 加參數。
      const withHandoff = (uri: string): string => {
        const url = new URL(uri);
        url.searchParams.set('fcbHandoff', 'abc');
        return url.toString();
      };
      h.begin.mockImplementation(async (uri: string) => withHandoff(uri));
      history.replaceState(null, '', `${page}${page.includes('?') ? '&' : '?'}${AD}${hash}`);
      const expected = `${location.origin}${page}${hash}`;
      await auth.signIn().catch((e: unknown) => e);
      expect(h.liff.login).toHaveBeenCalledWith({ redirectUri: expected });

      setPlatform(IPHONE, 5, true);
      auth.acknowledgeMobileLoginHint();
      await auth.signIn().catch((e: unknown) => e);
      expect(h.begin).toHaveBeenCalledWith(expected);
      // 轉交代號由轉交流程加上，原樣交給 LINE。
      expect(h.liff.login).toHaveBeenLastCalledWith({ redirectUri: withHandoff(expected) });
    });

    it('轉交回來的網址：fcbHandoff 與其他參數原樣留著，不重新導向', async () => {
      const search = `?fcbHandoff=ab&code=c&liffClientId=1&tab=2&${AD}`;
      history.replaceState(null, '', `/events/e1${search}`);
      await auth.signIn().catch((e: unknown) => e);
      expect(location.search).toBe(search);
      expect(h.liff.login).not.toHaveBeenCalled();
      expect(h.begin).not.toHaveBeenCalled();
    });

    it('刪除帳號重新登入：網址帶廣告參數也固定回申請頁', async () => {
      h.currentUser = { uid: 'U-existing' };
      sessionStorage.setItem('fcb:accountDeletion:reauth', String(Date.now()));
      history.replaceState(null, '', `/account/delete?${AD}`);
      await auth.signIn().catch((e: unknown) => e);
      expect(h.liff.login).toHaveBeenCalledWith({ redirectUri: `${location.origin}/account/delete` });
    });
  });

  it('活動頁帶廣告參數：回跳仍是那個活動頁；主畫面轉交拿到同一個網址', async () => {
    history.replaceState(null, '', '/events/e1?utm_source=meta&tab=2&fbclid=x');
    await auth.signIn().catch((e: unknown) => e);
    expect(h.liff.login).toHaveBeenCalledWith({ redirectUri: `${location.origin}/events/e1?tab=2` });
    setPlatform(IPHONE, 5, true);
    auth.acknowledgeMobileLoginHint();
    await auth.signIn().catch((e: unknown) => e);
    expect(h.begin).toHaveBeenCalledWith(`${location.origin}/events/e1?tab=2`);
  });

  it('非主畫面、非首頁仍只帶乾淨 redirectUri', async () => {
    setPlatform(IPHONE, 5, false);
    auth.acknowledgeMobileLoginHint();
    history.replaceState(null, '', '/events/e1?tab=2');
    const err = await auth.signIn().catch((e: unknown) => e);
    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.begin).not.toHaveBeenCalled();
    expect(h.liff.login).toHaveBeenCalledWith({
      redirectUri: new URL('/events/e1?tab=2', location.origin).toString(),
    });
  });

  it('刪除帳號重新登入旗標（design §23）：主畫面轉交也傳固定 <origin>/account/delete，已有登入者照樣轉交', async () => {
    setPlatform(IPHONE, 5, true);
    auth.acknowledgeMobileLoginHint();
    h.currentUser = { uid: 'U-existing' };
    sessionStorage.setItem('fcb:accountDeletion:reauth', String(Date.now()));
    history.replaceState(null, '', '/account/delete?next=https://evil.example/');
    const err = await auth.signIn().catch((e: unknown) => e);
    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.begin).toHaveBeenCalledWith(`${location.origin}/account/delete`);
    expect(h.liff.login).toHaveBeenCalledOnce();
  });
});
