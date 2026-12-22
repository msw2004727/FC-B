import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 登入的使用次數統計（顧問 §3.2074 第 4 點）：每個情境都同時驗登入結果、導向網址、錯誤物件、呼叫次數，
// 確認加了計次之後和原本一樣；tallied 是記到的鍵。
const h = vi.hoisted(() => ({
  tallied: [] as string[],
  hurried: 0,
  currentUser: null as null | { uid: string },
  callFn: vi.fn(),
  signInWithCustomToken: vi.fn(),
  begin: vi.fn(),
  liff: {
    init: vi.fn(),
    isLoggedIn: vi.fn(),
    isInClient: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    getAccessToken: vi.fn(),
    getProfile: vi.fn(),
  },
}));

vi.mock('@/core/tally', () => ({
  tally: (key: string) => { h.tallied.push(key); },
  hurryTally: () => { h.hurried += 1; },
}));
vi.mock('@line/liff', () => ({ default: h.liff }));
vi.mock('./callables', () => ({ callFn: h.callFn }));
vi.mock('./firebase', () => ({
  getFirebase: vi.fn(async () => ({ auth: { currentUser: h.currentUser } })),
  shouldUseEmulator: () => false,
}));
vi.mock('firebase/auth', () => ({
  signOut: vi.fn(async () => undefined),
  signInWithCustomToken: h.signInWithCustomToken,
  onAuthStateChanged: vi.fn(() => () => undefined),
}));
vi.mock('@/features/login-handoff/start', () => ({ beginLoginHandoff: h.begin }));

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const REAUTH = 'fcb:accountDeletion:reauth';
const BACK = '?code=c&state=s&liffClientId=x';
const EVENT = `${location.origin}/events/e1`;

let auth: typeof import('./auth');

function setPlatform(ua: string, standalone = false): void {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: ua });
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: ua === IPHONE ? 5 : 0 });
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: standalone });
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: standalone && media === '(display-mode: standalone)', media }));
}
const fail = (options?: Parameters<typeof auth.signIn>[0]): Promise<unknown> => auth.signIn(options).then(() => { throw new Error('應該丟錯'); }, (e: unknown) => e);
const at = (path: string): void => { history.replaceState(null, '', path); };
const unauthenticated = (): Error => Object.assign(new Error('unauthenticated'), { code: 'functions/unauthenticated' });

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_LIFF_ID', 'test-liff-id');
  h.tallied.length = 0;
  h.hurried = 0;
  h.currentUser = null;
  h.callFn.mockReset().mockResolvedValue({ customToken: 'custom-token' });
  h.signInWithCustomToken.mockReset().mockResolvedValue({ user: { uid: 'U-login', displayName: null, photoURL: null } });
  h.begin.mockReset().mockImplementation(async (uri: string) => `${uri}?fcbHandoff=abc`);
  h.liff.init.mockReset().mockResolvedValue(undefined);
  h.liff.isLoggedIn.mockReset().mockReturnValue(false);
  h.liff.isInClient.mockReset().mockReturnValue(false);
  h.liff.login.mockReset();
  h.liff.logout.mockReset();
  h.liff.getAccessToken.mockReset().mockReturnValue('line-access-token');
  h.liff.getProfile.mockReset().mockResolvedValue({ displayName: '王大明', pictureUrl: null });
  localStorage.clear();
  sessionStorage.clear();
  at('/events/e1');
  setPlatform(DESKTOP);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  auth = await import('./auth');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  at('/');
});

describe('離站前', () => {
  it('按鈕登入 → 手動第 1 步，導向 LINE 帶原網址', async () => {
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.liff.login.mock.calls).toEqual([[{ redirectUri: EVENT }]]);
    expect(h.callFn).not.toHaveBeenCalled();
    expect(h.tallied).toEqual(['fl_login_1']);
    expect(h.hurried).toBe(1);
  });

  it('頁面自動要求 → 自動第 1 步，導向和按鈕登入相同', async () => {
    expect(auth.isLoginRedirectingError(await fail({ auto: true }))).toBe(true);
    expect(h.liff.login.mock.calls).toEqual([[{ redirectUri: EVENT }]]);
    expect(h.tallied).toEqual(['fl_autologin_1']);
  });

  it.each([[true, 'fl_autologin_1'], [false, 'fl_login_1']])('手機提示框按「前往」後再次呼叫（自動 %s）：只記一次第 1 步', async (auto, key) => {
    setPlatform(IPHONE);
    expect(auth.isLoginRedirectingError(await fail(auto ? { auto } : undefined))).toBe(true);
    expect(h.liff.login).not.toHaveBeenCalled();
    auth.acknowledgeMobileLoginHint();
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.liff.login.mock.calls).toEqual([[{ redirectUri: EVENT }]]);
    expect(h.liff.init).toHaveBeenCalledOnce();
    expect(h.tallied).toEqual([key]);
  });

  it('手機提示框的接續只算一次：之後同一頁再按登入，是新的一次手動登入', async () => {
    setPlatform(IPHONE);
    await fail({ auto: true });
    auth.acknowledgeMobileLoginHint();
    await fail();
    await fail();
    expect(h.liff.login).toHaveBeenCalledTimes(2);
    expect(h.tallied).toEqual(['fl_autologin_1', 'fl_login_1']);
  });

  it('iPhone 主畫面版轉交（去程）：網址帶 fcbHandoff，只記一次第 1 步', async () => {
    setPlatform(IPHONE, true);
    await fail();
    auth.acknowledgeMobileLoginHint();
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.begin.mock.calls).toEqual([[EVENT]]);
    expect(h.liff.login.mock.calls).toEqual([[{ redirectUri: `${EVENT}?fcbHandoff=abc` }]]);
    expect(h.tallied).toEqual(['fl_login_1']);
  });

  it('iPhone 主畫面版轉交失敗：同一個錯誤、不導向，記登入失敗', async () => {
    setPlatform(IPHONE, true);
    await fail();
    auth.acknowledgeMobileLoginHint();
    const boom = new Error('handoff boom');
    h.begin.mockRejectedValueOnce(boom);
    expect(await fail()).toBe(boom);
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(h.tallied).toEqual(['fl_login_1', 'fx_login_failed']);
  });

  it('刪除帳號頁的重新登入：固定回申請頁，算手動', async () => {
    at('/account/delete?next=x');
    sessionStorage.setItem(REAUTH, String(Date.now()));
    h.currentUser = { uid: 'U-existing' };
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.liff.login.mock.calls).toEqual([[{ redirectUri: `${location.origin}/account/delete` }]]);
    expect(h.tallied).toEqual(['fl_login_1']);
  });
});

describe('回站', () => {
  it.each([undefined, { interactive: false }])('帶 code 回來登入成功（%o）→ 只記第 2 步，網址清乾淨', async (options) => {
    at(`/events/e1${BACK}`);
    h.liff.isLoggedIn.mockReturnValue(true);
    expect(await auth.signIn(options)).toEqual({ uid: 'U-login', displayName: '王大明', pictureUrl: null });
    expect(h.callFn.mock.calls).toEqual([['createCustomToken', { accessToken: 'line-access-token' }]]);
    expect(h.signInWithCustomToken).toHaveBeenCalledOnce();
    expect(location.href).toBe(EVENT);
    expect(h.tallied).toEqual(['fl_login_2']);
  });

  it('iPhone 主畫面版轉交（回程）：帶 liffRedirectUri 換頁回來也只記第 2 步', async () => {
    setPlatform(IPHONE, true);
    at(`/events/e1${BACK}&liffRedirectUri=${encodeURIComponent(`${EVENT}?fcbHandoff=abc`)}`);
    h.liff.isLoggedIn.mockReturnValue(true);
    expect((await auth.signIn({ interactive: false })).uid).toBe('U-login');
    expect(h.begin).not.toHaveBeenCalled();
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(h.tallied).toEqual(['fl_login_2']);
  });

  it('Safari 的轉交頁：不初始化 LINE，也不計', async () => {
    at('/events/e1?fcbHandoff=abc&code=c&liffClientId=x');
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.liff.init).not.toHaveBeenCalled();
    expect(h.tallied).toEqual([]);
  });

  it('帶 code 回來但沒登入成功：不再導向，記登入失敗', async () => {
    at(`/events/e1${BACK}`);
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(h.callFn).not.toHaveBeenCalled();
    expect(h.tallied).toEqual(['fx_login_failed']);
  });

  it('從 LINE 分享打開（只有 liff.state）直接登入：自動第 1、2 步', async () => {
    at('/events/e1?liff.state=%2Fevents%2Fe1');
    h.liff.isInClient.mockReturnValue(true);
    h.liff.isLoggedIn.mockReturnValue(true);
    expect((await auth.signIn({ interactive: false })).uid).toBe('U-login');
    expect(h.tallied).toEqual(['fl_autologin_1', 'fl_login_2']);
  });

  it('從分享連結打開（只有 liff.state）但沒登入 LINE：沒有帶去登入，什麼都不記', async () => {
    at('/events/e1?liff.state=%2Fevents%2Fe1');
    expect(auth.isLoginRedirectingError(await fail({ interactive: false }))).toBe(true);
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(h.tallied).toEqual([]);
  });

  it('從分享連結打開、換發登入失敗：同一個錯誤，記自動第 1 步與登入失敗', async () => {
    at('/events/e1?liff.state=%2Fevents%2Fe1');
    h.liff.isLoggedIn.mockReturnValue(true);
    const boom = new Error('boom');
    h.signInWithCustomToken.mockRejectedValue(boom);
    expect(await fail({ interactive: false })).toBe(boom);
    expect(h.tallied).toEqual(['fl_autologin_1', 'fx_login_failed']);
  });

  it('刪除帳號頁重新登入回來：旗標清掉，記第 2 步', async () => {
    at(`/account/delete${BACK}`);
    sessionStorage.setItem(REAUTH, String(Date.now()));
    h.currentUser = { uid: 'U-existing' };
    h.liff.isLoggedIn.mockReturnValue(true);
    expect((await auth.signIn({ interactive: false })).uid).toBe('U-login');
    expect(sessionStorage.getItem(REAUTH)).toBeNull();
    expect(h.tallied).toEqual(['fl_login_2']);
  });
});

describe('權杖失效後自動重新登入', () => {
  beforeEach(() => {
    h.liff.isLoggedIn.mockReturnValue(true);
    h.callFn.mockRejectedValue(unauthenticated());
    h.liff.getProfile.mockRejectedValue(Object.assign(new Error('x'), { code: 'invalid_request' }));
  });

  it('按登入：登出 LINE 後導向一次，不算登入失敗', async () => {
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.callFn).toHaveBeenCalledOnce();
    expect(h.liff.logout).toHaveBeenCalledOnce();
    expect(h.liff.login.mock.calls).toEqual([[{ redirectUri: EVENT }]]);
    expect(h.tallied).toEqual(['fl_login_1']);
  });

  it('手機提示框之後才發現失效：導向一次，不算登入失敗', async () => {
    setPlatform(IPHONE);
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.liff.login).not.toHaveBeenCalled();
    h.liff.isLoggedIn.mockReturnValue(false);
    auth.acknowledgeMobileLoginHint();
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.liff.login).toHaveBeenCalledOnce();
    expect(h.tallied).toEqual(['fl_login_1']);
  });

  it('帶 code 回來仍失效：不導向、顯示過期，記登入失敗', async () => {
    at(`/events/e1${BACK}`);
    expect(auth.isLineSessionExpiredError(await fail())).toBe(true);
    expect(h.liff.logout).toHaveBeenCalledOnce();
    expect(h.liff.login).not.toHaveBeenCalled();
    expect(h.tallied).toEqual(['fx_login_failed']);
  });
});

describe('共用與錯誤', () => {
  it('同時三處呼叫：同一次登入、同一個結果，只記一次', async () => {
    h.liff.isLoggedIn.mockReturnValue(true);
    const [a, b, c] = await Promise.all([auth.signIn(), auth.signIn({ auto: true }), auth.signIn({ interactive: false })]);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(h.liff.init).toHaveBeenCalledOnce();
    expect(h.callFn).toHaveBeenCalledOnce();
    expect(h.signInWithCustomToken).toHaveBeenCalledOnce();
    expect(h.tallied).toEqual(['fl_login_1', 'fl_login_2']);
  });

  it('同時兩處呼叫都失敗：同一個錯誤物件，只記一次失敗；之後可以再登入', async () => {
    h.liff.isLoggedIn.mockReturnValue(true);
    const boom = new Error('boom');
    h.callFn.mockRejectedValueOnce(boom);
    expect(await Promise.all([fail(), fail()])).toEqual([boom, boom]);
    expect(h.callFn).toHaveBeenCalledOnce();
    expect(h.tallied).toEqual(['fl_login_1', 'fx_login_failed']);
    expect((await auth.signIn()).uid).toBe('U-login');
  });
});

describe('統計本身壞掉（用真的 tally.ts）', () => {
  it.each(['延後檔下載失敗', '排程丟錯'])('%s：登入結果、導向與呼叫次數不變', async (kind) => {
    vi.resetModules();
    vi.stubEnv('PROD', true);
    vi.stubGlobal('location', Object.assign(Object.create(null) as object, { hostname: 'toosterx.com', href: EVENT, origin: location.origin, search: '', pathname: '/events/e1' }));
    let downloads = 0;
    vi.doMock('@/core/tally-rt', () => {
      downloads += 1;
      throw new Error('chunk');
    });
    if (kind === '排程丟錯') vi.doMock('@/core/route-load-pending', () => ({ isRouteLoadPending: () => { throw new Error('boom'); } }));
    const real = await vi.importActual<typeof import('@/core/tally')>('@/core/tally');
    vi.doMock('@/core/tally', () => real);
    real.startTally({ roleOf: () => null, firstRun: () => false });
    auth = await import('./auth');
    expect(auth.isLoginRedirectingError(await fail())).toBe(true);
    expect(h.liff.login.mock.calls).toEqual([[{ redirectUri: EVENT }]]);
    h.liff.isLoggedIn.mockReturnValue(true);
    expect((await auth.signIn()).uid).toBe('U-login');
    expect(h.callFn).toHaveBeenCalledOnce();
    expect(downloads).toBe(kind === '排程丟錯' ? 0 : 1);
    vi.doUnmock('@/core/route-load-pending');
    vi.doUnmock('@/core/tally-rt');
    vi.doMock('@/core/tally', () => ({ tally: (key: string) => { h.tallied.push(key); }, hurryTally: () => { h.hurried += 1; } }));
  });
});
