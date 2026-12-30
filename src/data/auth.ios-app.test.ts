import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// iOS App 內：網頁登入改開 App 的登入框、不載入 LIFF；App 登入時先存暱稱頭像。以下一律假帳號、假憑證。
const h = vi.hoisted(() => ({
  tallied: [] as string[],
  state: { currentUser: null as null | { uid: string }, authStateReady: async () => undefined },
  signInWithCustomToken: vi.fn(),
  fbSignOut: vi.fn(),
  liff: {
    init: vi.fn(async () => undefined),
    isLoggedIn: vi.fn(() => false),
    isInClient: vi.fn(() => false),
    login: vi.fn(),
    logout: vi.fn(),
  },
}));

vi.mock('@line/liff', () => ({ default: h.liff }));
vi.mock('./callables', () => ({ callFn: vi.fn() }));
vi.mock('./firebase', () => ({ getFirebase: async () => ({ auth: h.state }), shouldUseEmulator: () => false }));
vi.mock('firebase/auth', () => ({
  signInWithCustomToken: h.signInWithCustomToken,
  signOut: h.fbSignOut,
  beforeAuthStateChanged: () => () => undefined,
  onAuthStateChanged: vi.fn(() => () => undefined),
}));
vi.mock('@/core/tally', () => ({ tally: (key: string) => { h.tallied.push(key); }, hurryTally: () => undefined }));

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const APP = `${IPHONE} Mobile/15E148 ToosterXiOS/1.0`;
const SAFARI = `${IPHONE} Version/27.2 Mobile/15E148 Safari/604.1`;
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36';
const LINE = `${IPHONE} Mobile/15E148 Safari Line/15.0`;
const PROFILE_KEY = 'toosterx:auth:app-profile';
const b64 = (text: string): string => btoa(text).replace(/=+$/, '');
const TOKEN = `h.${b64('{"uid":"U-app-fake"}')}.fake-signature`;

let auth: typeof import('./auth');
let hints: number;
const setUa = (ua: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_LIFF_ID', 'test-liff-id');
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/events/e1');
  for (const fn of Object.values(h.liff)) fn.mockClear();
  h.tallied = [];
  h.state.currentUser = null;
  h.signInWithCustomToken.mockReset().mockImplementation(async () => {
    h.state.currentUser = { uid: 'U-app-fake' };
    return { user: h.state.currentUser };
  });
  h.fbSignOut.mockReset().mockImplementation(async () => { h.state.currentUser = null; });
  hints = 0;
  (await import('@/core/events')).on('auth:mobile-login-hint', () => { hints += 1; });
  auth = await import('./auth');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

const redirecting = async (options?: Parameters<typeof auth.signIn>[0]): Promise<void> => {
  const err = await auth.signIn(options).catch((e: unknown) => e);
  expect(auth.isLoginRedirectingError(err)).toBe(true);
};

describe('signIn 分流', () => {
  it.each([
    ['使用者按的', undefined, 1],
    ['頁面自動要求', { auto: true }, 1],
    ['回跳接手', { interactive: false }, 0],
  ])('iOS App（%s）：不載入 LIFF、不記次數', async (_label, options, opened) => {
    setUa(APP);
    history.replaceState(null, '', '/events/e1?liff.state=%2Fevents%2Fe1&tab=2');
    await redirecting(options);
    expect(hints).toBe(opened);
    expect(h.liff.init).not.toHaveBeenCalled();
    expect(h.tallied).toEqual([]);
    expect(location.pathname + location.search).toBe('/events/e1?tab=2');
  });

  it('iOS App 已有登入者：不開登入框（重新登入旗標也不看）', async () => {
    setUa(APP);
    sessionStorage.setItem('fcb:accountDeletion:reauth', String(Date.now()));
    await auth.signInWithAppToken(TOKEN, await generation());
    await redirecting();
    expect(hints).toBe(0);
    expect(h.liff.init).not.toHaveBeenCalled();
  });

  it.each([['iPhone Safari', SAFARI, 1, 0], ['Android', ANDROID, 1, 0], ['桌機', DESKTOP, 0, 1], ['LINE 內', LINE, 0, 1]])(
    '%s：照舊載入 LIFF', async (_label, ua, opened, logins) => {
      setUa(ua);
      await redirecting();
      expect(h.liff.init).toHaveBeenCalledTimes(1);
      expect(hints).toBe(opened);
      expect(h.liff.login).toHaveBeenCalledTimes(logins);
      expect(h.tallied).toEqual(['fl_login_1']);
    });
});

describe('登出與清快取', () => {
  it('iOS App：不載入 LIFF，暫存的暱稱頭像一起清掉', async () => {
    setUa(APP);
    h.state.currentUser = { uid: 'U-app-fake' };
    localStorage.setItem(PROFILE_KEY, '{"uid":"U-app-fake"}');
    const reload = vi.fn();
    await expect(auth.signOutAndReload(reload)).resolves.toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(h.liff.init).not.toHaveBeenCalled();
    expect(localStorage.getItem(PROFILE_KEY)).toBeNull();
  });

  it('iOS App 清除快取：不載入 LIFF', async () => {
    setUa(APP);
    await expect(auth.signOutForCacheClear()).resolves.toBe(true);
    expect(h.liff.init).not.toHaveBeenCalled();
  });

  it('一般瀏覽器：照舊做 LINE 登出', async () => {
    setUa(DESKTOP);
    h.liff.isLoggedIn.mockReturnValueOnce(true);
    await auth.signOutForCacheClear();
    expect(h.liff.logout).toHaveBeenCalledTimes(1);
  });
});

async function generation(): Promise<number> {
  const start = await auth.prepareAppSignIn();
  if (!start.ok) throw new Error(start.reason);
  return start.generation;
}

describe('App 登入的暱稱與頭像', () => {
  const profile = { displayName: '假名', pictureUrl: 'https://p.example/a', userId: 'U-someone-else' };

  it('送出前就存好，代號取自憑證', async () => {
    let atSend: string | null = null;
    h.signInWithCustomToken.mockImplementation(async () => {
      atSend = localStorage.getItem(PROFILE_KEY);
      h.state.currentUser = { uid: 'U-app-fake' };
      return { user: h.state.currentUser };
    });
    await auth.signInWithAppToken(TOKEN, await generation(), profile);
    expect(JSON.parse(atSend!)).toEqual({ uid: 'U-app-fake', displayName: '假名', pictureUrl: 'https://p.example/a' });
  });

  it('登入失敗：清掉，錯誤與主控台不含暱稱、代號', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((n) => vi.spyOn(console, n).mockImplementation(() => undefined));
    h.signInWithCustomToken.mockRejectedValue(new Error('auth/invalid-custom-token'));
    const err = await auth.signInWithAppToken(TOKEN, await generation(), profile).catch((e: unknown) => e);
    expect(localStorage.getItem(PROFILE_KEY)).toBeNull();
    const output = String(err) + spies.map((s) => JSON.stringify(s.mock.calls)).join('');
    for (const secret of ['假名', 'U-app-fake', 'fake-signature']) expect(output).not.toContain(secret);
  });

  it('送出前已作廢：不存', async () => {
    const old = await generation();
    await generation();
    await expect(auth.signInWithAppToken(TOKEN, old, profile)).rejects.toThrow();
    expect(localStorage.getItem(PROFILE_KEY)).toBeNull();
  });

  it('舊版 App 沒帶：照樣登入，不存', async () => {
    await auth.signInWithAppToken(TOKEN, await generation());
    expect(h.state.currentUser?.uid).toBe('U-app-fake');
    expect(localStorage.getItem(PROFILE_KEY)).toBeNull();
  });
});
