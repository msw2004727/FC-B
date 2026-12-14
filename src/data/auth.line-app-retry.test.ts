import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 修法甲：「用 LINE App 登入」授權後回跳開在 LINE 內建瀏覽器、讀不到 codeVerifier 時，自動重登一次。
// 設計：C:/t/tmp/FC/pm-notes/line-app-login/design.md（顧問 §3.1706）。

const LIFF_ID = '1234567890-AbCdEfGh';
const CHANNEL = '1234567890';
const LOGIN_TMP_KEY = `LIFF_STORE:${LIFF_ID}:loginTmp`;
const RETRY_KEY = '_lineLoginRetryCount';

const LINE_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 Line/14.20.0';
const LINE_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.20.0';
const MINI_APP = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 Line/14.20.0 LIFF';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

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
    loginHref: [] as string[],
    callFn: vi.fn(async () => ({ customToken: 'custom-token' })),
    signInWithCustomToken: vi.fn(async () => ({ user: { uid: 'U-login', displayName: null, photoURL: null } })),
    emits: [] as string[],
  };
});

vi.mock('@line/liff', () => ({ default: h.liff }));
vi.mock('./callables', () => ({ callFn: h.callFn }));
vi.mock('./firebase', () => ({
  getFirebase: vi.fn(async () => ({ auth: { name: 'fake-auth', currentUser: null } })),
  shouldUseEmulator: () => false,
}));
vi.mock('firebase/auth', () => ({
  signOut: vi.fn(async () => undefined),
  signInWithCustomToken: h.signInWithCustomToken,
  onAuthStateChanged: vi.fn(() => () => undefined),
}));
vi.mock('@/core/events', async (orig) => {
  const real = await orig<typeof import('@/core/events')>();
  return {
    ...real,
    emit: (name: string, payload: unknown) => {
      h.emits.push(name);
      return (real.emit as (n: string, p: unknown) => void)(name, payload);
    },
  };
});

type AuthModule = typeof import('./auth');
let auth: AuthModule;

function setUa(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: ua });
}

/** 還原後的回跳網址形狀（index.html RESTORE_OAUTH_STATE 之後）。 */
function returnUrl(extra = '', path = '/events/e1'): string {
  return `${path}?tab=2&code=c1&state=s1&liffClientId=${CHANNEL}&liffRedirectUri=r${extra}`;
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_LIFF_ID', LIFF_ID);
  h.loginHref.length = 0;
  h.emits.length = 0;
  h.liff.init.mockReset().mockResolvedValue(undefined);
  h.liff.isLoggedIn.mockReset().mockReturnValue(false);
  h.liff.isInClient.mockReset().mockReturnValue(false);
  h.liff.login.mockReset().mockImplementation(() => { h.loginHref.push(location.href); });
  h.callFn.mockReset().mockResolvedValue({ customToken: 'custom-token' });
  h.signInWithCustomToken.mockClear();
  localStorage.clear();
  sessionStorage.clear();
  setUa(LINE_ANDROID);
  history.replaceState(null, '', '/');
  auth = await import('./auth');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

async function resume(): Promise<unknown> {
  try {
    await auth.signIn({ interactive: false });
    return null;
  } catch (err) {
    return err;
  }
}

describe('LINE 內建瀏覽器回跳換不到 token：自動重登一次', () => {
  it.each([['Android', LINE_ANDROID], ['iPhone', LINE_IOS]])('%s LINE 內建瀏覽器：導向一次、計數先寫入、網址已清 code', async (_n, ua) => {
    setUa(ua);
    history.replaceState(null, '', returnUrl());

    const err = await resume();

    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.liff.login).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(RETRY_KEY)).toBe('1');
    // 呼叫 liff.login 當下網址已沒有舊 code。
    const at = new URL(h.loginHref[0]!);
    expect(at.searchParams.has('code')).toBe(false);
    expect(at.searchParams.get('tab')).toBe('2');
    // 第二輪 redirectUri：同源、清過參數、保留原頁。
    const arg = h.liff.login.mock.calls[0]![0] as { redirectUri: string };
    const redirect = new URL(arg.redirectUri);
    expect(redirect.origin).toBe(location.origin);
    expect(redirect.pathname).toBe('/events/e1');
    for (const key of ['code', 'state', 'liff.state', 'liffClientId', 'liffRedirectUri', 'error', 'fcbHandoff']) {
      expect(redirect.searchParams.has(key)).toBe(false);
    }
    expect(redirect.searchParams.get('tab')).toBe('2');
    // 不顯示任何提示或錯誤。
    expect(h.emits).not.toContain('auth:mobile-login-hint');
    expect(h.emits).not.toContain('auth:line-session-expired');
  });

  it('回跳落在首頁：liff.login 不帶 redirectUri（照既有首頁規則）', async () => {
    history.replaceState(null, '', `/?code=c1&state=s1&liffClientId=${CHANNEL}&liffRedirectUri=r`);
    await resume();
    expect(h.liff.login).toHaveBeenCalledTimes(1);
    expect(h.liff.login).toHaveBeenCalledWith();
  });

  it('計數已是 1：不再導向，也不顯示「LINE 登入已過期」', async () => {
    sessionStorage.setItem(RETRY_KEY, '1');
    history.replaceState(null, '', returnUrl());
    const err = await resume();
    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(h.emits).not.toContain('auth:line-session-expired');
    expect(new URL(location.href).searchParams.has('code')).toBe(false);
  });

  it('第二輪（計數 1、讀得到 codeVerifier、仍未登入）：不導向（防循環）', async () => {
    sessionStorage.setItem(RETRY_KEY, '1');
    localStorage.setItem(LOGIN_TMP_KEY, JSON.stringify({ codeVerifier: 'v' }));
    history.replaceState(null, '', returnUrl());
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  it('讀得到 codeVerifier（present）：不導向', async () => {
    localStorage.setItem(LOGIN_TMP_KEY, JSON.stringify({ codeVerifier: 'v' }));
    history.replaceState(null, '', returnUrl());
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RETRY_KEY)).toBeNull();
  });

  it.each([
    ['格式不符', JSON.stringify({ other: 1 })],
    ['不是 JSON', '{bad'],
  ])('codeVerifier 狀態讀不到（%s → unknown）：不導向', async (_n, raw) => {
    localStorage.setItem(LOGIN_TMP_KEY, raw);
    history.replaceState(null, '', returnUrl());
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  it('只有 localStorage 讀取丟例外（unknown）：不導向、不佔計數', async () => {
    history.replaceState(null, '', returnUrl());
    const real = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (this === localStorage) throw new Error('denied');
      return real.call(this, key);
    });
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RETRY_KEY)).toBeNull();
  });

  it.each([
    ['Android Chrome', ANDROID_CHROME],
    ['iPhone Safari', IPHONE_SAFARI],
    ['電腦 Chrome', DESKTOP_CHROME],
  ])('%s：不導向、不佔計數、不跳提示框（行為不變）', async (_n, ua) => {
    setUa(ua);
    history.replaceState(null, '', returnUrl());
    const err = await resume();
    expect(auth.isLoginRedirectingError(err)).toBe(true);
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RETRY_KEY)).toBeNull();
    expect(h.emits).not.toContain('auth:mobile-login-hint');
  });

  it('Mini App（UA 有 LIFF）：不導向', async () => {
    setUa(MINI_APP);
    history.replaceState(null, '', returnUrl());
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  it('SDK 判斷在 LINE App 內（isInClient true）：不導向', async () => {
    h.liff.isInClient.mockReturnValue(true);
    history.replaceState(null, '', returnUrl());
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  it('取消授權：只有 error 不導向；error 與 code 同時出現也不導向', async () => {
    history.replaceState(null, '', `/events/e1?error=access_denied&state=s1&liffClientId=${CHANNEL}`);
    await resume();
    history.replaceState(null, '', returnUrl('&error=access_denied'));
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  it.each([
    ['liffClientId 不是本站頻道', `/events/e1?code=c1&state=s1&liffClientId=9999999999&liffRedirectUri=r`],
    ['liffClientId 是 LIFF ID 全名', `/events/e1?code=c1&state=s1&liffClientId=${LIFF_ID}&liffRedirectUri=r`],
    ['沒有 state', `/events/e1?code=c1&liffClientId=${CHANNEL}&liffRedirectUri=r`],
    ['兩個 code', `/events/e1?code=c1&code=c2&state=s1&liffClientId=${CHANNEL}&liffRedirectUri=r`],
    ['兩個 state', `/events/e1?code=c1&state=s1&state=s2&liffClientId=${CHANNEL}&liffRedirectUri=r`],
    ['code 是空字串', `/events/e1?code=&state=s1&liffClientId=${CHANNEL}&liffRedirectUri=r`],
    ['state 是空字串', `/events/e1?code=c1&state=&liffClientId=${CHANNEL}&liffRedirectUri=r`],
    ['兩個 liffClientId', `/events/e1?code=c1&state=s1&liffClientId=${CHANNEL}&liffClientId=${CHANNEL}&liffRedirectUri=r`],
  ])('人為造出的連結：%s → 不導向', async (_n, url) => {
    history.replaceState(null, '', url);
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RETRY_KEY)).toBeNull();
  });

  it('VITE_LIFF_ID 不是「頻道-後綴」格式：不導向', async () => {
    vi.stubEnv('VITE_LIFF_ID', 'test-liff-id');
    history.replaceState(null, '', `/events/e1?code=c1&state=s1&liffClientId=test&liffRedirectUri=r`);
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  it('轉交回跳（fcbHandoff）：不 init、不導向', async () => {
    history.replaceState(null, '', returnUrl(`&fcbHandoff=${'a'.repeat(64)}`));
    await resume();
    expect(h.liff.init).not.toHaveBeenCalled();
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  it('sessionStorage 寫不進去：不導向', async () => {
    history.replaceState(null, '', returnUrl());
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    await resume();
    expect(h.liff.login).not.toHaveBeenCalled();
  });

  it('LIFF 已登入（換 token 成功）：照常登入、不重試、清掉計數', async () => {
    sessionStorage.setItem(RETRY_KEY, '1');
    h.liff.isLoggedIn.mockReturnValue(true);
    history.replaceState(null, '', returnUrl());
    const user = await auth.signIn({ interactive: false });
    expect(user.uid).toBe('U-login');
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RETRY_KEY)).toBeNull();
  });

  it('使用者自己按登入（網址無回跳參數）：走既有互動登入，不經這條', async () => {
    history.replaceState(null, '', '/events/e1');
    await auth.signIn().catch(() => undefined);
    expect(h.liff.login).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(RETRY_KEY)).toBeNull();
  });
});
