import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// iOS App 交來的憑證登入（A2）：prepareAppSignIn／signInWithAppToken。以下一律假帳號、假憑證。
type FakeUser = { uid: string };

const h = vi.hoisted(() => ({
  tallied: [] as string[],
  state: {
    currentUser: null as null | { uid: string },
    authStateReady: vi.fn<() => Promise<void>>(),
  },
  guards: new Set<(next: { uid: string } | null) => void>(),
  stopGuard: vi.fn(),
  getFirebase: vi.fn(),
  signInWithCustomToken: vi.fn(),
  fbSignOut: vi.fn(),
  beforeAuthStateChanged: vi.fn(),
  callFn: vi.fn(),
  liff: {
    init: vi.fn(),
    isLoggedIn: vi.fn(() => false),
    isInClient: vi.fn(() => false),
    login: vi.fn(),
    logout: vi.fn(),
    getAccessToken: vi.fn(),
    getProfile: vi.fn(),
  },
}));

vi.mock('@line/liff', () => ({ default: h.liff }));
vi.mock('./callables', () => ({ callFn: h.callFn }));
vi.mock('./firebase', () => ({ getFirebase: h.getFirebase, shouldUseEmulator: () => false }));
vi.mock('firebase/auth', () => ({
  signInWithCustomToken: h.signInWithCustomToken,
  signOut: h.fbSignOut,
  beforeAuthStateChanged: h.beforeAuthStateChanged,
  onAuthStateChanged: vi.fn(() => () => undefined),
}));

const b64 = (text: string): string => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tokenFor = (uid: string): string => `${b64('{"alg":"RS256"}')}.${b64(JSON.stringify({ uid }))}.fake-signature`;
const APP_UID = 'U-app-fake';
const TOKEN = tokenFor(APP_UID);
const OTHER: FakeUser = { uid: 'U-other-fake' };

let auth: typeof import('./auth');
let changed: unknown[];
let consoleSpies: ReturnType<typeof vi.spyOn>[];
/** 假 SDK 回應前的閘門與回應後的插曲。 */
let gate: Promise<void>;
let afterSet: () => void;

function holdResponse(): () => void {
  let release: () => void = () => undefined;
  gate = new Promise<void>((resolve) => { release = resolve; });
  return () => release();
}

async function start(): Promise<number> {
  const result = await auth.prepareAppSignIn();
  if (!result.ok) throw new Error(`prepare 失敗：${result.reason}`);
  return result.generation;
}

const failure = (p: Promise<unknown>): Promise<Error> =>
  p.then(() => { throw new Error('應該失敗'); }, (e: unknown) => e as Error);

const sent = () => vi.waitFor(() => expect(h.signInWithCustomToken).toHaveBeenCalled());

/** 網頁登入卡在 liff.init：佔住「進行中的 signIn」。 */
function startWebLogin(): void {
  h.liff.init.mockImplementation(() => new Promise(() => undefined));
  void auth.signIn().catch(() => undefined);
  h.tallied.length = 0; // 網頁登入本來就會記次數，與本檔要驗的 App 路徑無關
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_LIFF_ID', 'test-liff-id');
  localStorage.clear();
  sessionStorage.clear();
  h.tallied = [];
  h.liff.init.mockReset().mockResolvedValue(undefined);
  h.guards.clear();
  gate = Promise.resolve();
  afterSet = () => undefined;
  h.state.currentUser = null;
  h.state.authStateReady.mockReset().mockResolvedValue(undefined);
  h.getFirebase.mockReset().mockResolvedValue({ auth: h.state });
  h.stopGuard.mockReset();
  h.beforeAuthStateChanged.mockReset().mockImplementation((_auth: unknown, cb: (next: FakeUser | null) => void) => {
    h.guards.add(cb);
    return () => { h.stopGuard(); h.guards.delete(cb); };
  });
  // 假 SDK：回應到了先問攔截回呼（丟錯就不換人），才換 currentUser。
  h.signInWithCustomToken.mockReset().mockImplementation(async (_auth: unknown, token: string) => {
    await gate;
    const user = { uid: (JSON.parse(atob(token.split('.')[1]!)) as { uid: string }).uid };
    for (const guard of h.guards) guard(user);
    h.state.currentUser = user;
    afterSet();
    return { user };
  });
  h.fbSignOut.mockReset().mockImplementation(async () => { h.state.currentUser = null; });
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => undefined));
  // 每案重掛一次、各記一份：前面案例卡住的網頁登入晚到才逾時，不會記到這一案頭上。
  const bucket = h.tallied;
  vi.doMock('@/core/tally', () => ({ tally: (key: string) => { bucket.push(key); }, hurryTally: () => undefined }));
  const events = await import('@/core/events');
  changed = [];
  events.on('auth:changed', (payload) => { changed.push(payload); });
  auth = await import('./auth');
});

afterEach(() => {
  // 任何情況：App 路徑不記統計（fl_*、fx_*），主控台不含憑證。
  expect(h.tallied).toEqual([]);
  const output = consoleSpies.map((s) => s.mock.calls.map((c: unknown[]) => c.map(String).join(' ')).join('\n')).join('\n');
  expect(output).not.toContain('fake-signature');
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('prepareAppSignIn', () => {
  it('沒人登入 → ok，世代每次遞增', async () => {
    const first = await start();
    const second = await start();
    expect(second).toBeGreaterThan(first);
  });

  it('還原後發現已登入 → signed_in', async () => {
    h.state.authStateReady.mockImplementation(async () => { h.state.currentUser = OTHER; });
    await expect(auth.prepareAppSignIn()).resolves.toEqual({ ok: false, reason: 'signed_in' });
  });

  it('還原逾時 → unavailable（不當成沒登入）', async () => {
    vi.useFakeTimers();
    h.state.authStateReady.mockImplementation(() => new Promise<void>(() => undefined));
    const result = auth.prepareAppSignIn();
    await vi.advanceTimersByTimeAsync(auth.LIFF_STEP_TIMEOUT_MS);
    await expect(result).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('還原丟錯或 Firebase 載入失敗 → unavailable', async () => {
    h.state.authStateReady.mockRejectedValueOnce(new Error('restore failed'));
    await expect(auth.prepareAppSignIn()).resolves.toEqual({ ok: false, reason: 'unavailable' });
    h.getFirebase.mockRejectedValueOnce(new Error('load failed'));
    await expect(auth.prepareAppSignIn()).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('網頁登入進行中 → busy', async () => {
    startWebLogin();
    await expect(auth.prepareAppSignIn()).resolves.toEqual({ ok: false, reason: 'busy' });
  });

  it('等還原期間才開始網頁登入 → busy', async () => {
    let restored: () => void = () => undefined;
    h.state.authStateReady.mockImplementation(() => new Promise<void>((resolve) => { restored = resolve; }));
    const result = auth.prepareAppSignIn();
    await vi.waitFor(() => expect(h.state.authStateReady).toHaveBeenCalled());
    startWebLogin();
    restored();
    await expect(result).resolves.toEqual({ ok: false, reason: 'busy' });
  });

  it('登出進行中 → busy', async () => {
    h.fbSignOut.mockImplementation(() => new Promise(() => undefined));
    void auth.signOutForCacheClear();
    await expect(auth.prepareAppSignIn()).resolves.toEqual({ ok: false, reason: 'busy' });
  });
});

describe('signInWithAppToken 成功', () => {
  it('送出一次、發出 auth:changed、撤掉攔截（攔截在送出前掛上）', async () => {
    const generation = await start();
    await auth.signInWithAppToken(TOKEN, generation);
    expect(h.signInWithCustomToken).toHaveBeenCalledTimes(1);
    expect(h.signInWithCustomToken).toHaveBeenCalledWith(h.state, TOKEN);
    expect(h.beforeAuthStateChanged.mock.invocationCallOrder[0]!)
      .toBeLessThan(h.signInWithCustomToken.mock.invocationCallOrder[0]!);
    expect(h.stopGuard).toHaveBeenCalledTimes(1);
    expect(h.guards.size).toBe(0);
    expect(changed).toEqual([{ uid: APP_UID }]);
    expect(h.fbSignOut).not.toHaveBeenCalled();
  });

  it('SDK 丟錯：攔截照樣撤掉、不發 auth:changed', async () => {
    h.signInWithCustomToken.mockRejectedValue(new Error('auth/invalid-custom-token'));
    const generation = await start();
    await failure(auth.signInWithAppToken(TOKEN, generation));
    expect(h.stopGuard).toHaveBeenCalledTimes(1);
    expect(changed).toEqual([]);
  });
});

describe('送出前就作廢：不送出、不登出任何人', () => {
  async function expectNotSent(generation: number, signOuts = 0): Promise<void> {
    await failure(auth.signInWithAppToken(TOKEN, generation));
    expect(h.signInWithCustomToken).not.toHaveBeenCalled();
    expect(h.fbSignOut).toHaveBeenCalledTimes(signOuts);
    expect(changed).toEqual([]);
  }

  it('世代已變（之後又 prepare）', async () => {
    const old = await start();
    await start();
    await expectNotSent(old);
  });

  it('登出中', async () => {
    const generation = await start();
    h.fbSignOut.mockImplementation(() => new Promise(() => undefined));
    void auth.signOutForCacheClear();
    await vi.waitFor(() => expect(h.fbSignOut).toHaveBeenCalled());
    await expectNotSent(generation, 1); // 那一次是使用者自己的登出
  });

  it('currentUser 已有別人', async () => {
    const generation = await start();
    h.state.currentUser = OTHER;
    await expectNotSent(generation);
    expect(h.state.currentUser).toBe(OTHER);
  });
});

describe('送出後才回來就作廢：登出這次的使用者、丟錯、不發 auth:changed', () => {
  async function expectDiscarded(result: Promise<Error>, signOuts: number): Promise<void> {
    await result;
    await vi.waitFor(() => expect(h.fbSignOut).toHaveBeenCalledTimes(signOuts));
    expect(h.state.currentUser).toBeNull();
    expect(changed).toEqual([]);
  }

  it('超過 15 秒', async () => {
    const generation = await start();
    const release = holdResponse();
    vi.useFakeTimers();
    const result = failure(auth.signInWithAppToken(TOKEN, generation));
    await sent();
    await vi.advanceTimersByTimeAsync(auth.LOGIN_TOKEN_TIMEOUT_MS);
    await expect(result).resolves.toBeInstanceOf(Error);
    expect(h.fbSignOut).not.toHaveBeenCalled();
    release();
    await vi.advanceTimersByTimeAsync(0);
    await expectDiscarded(result, 1);
  });

  it('期間按了網頁登入', async () => {
    const generation = await start();
    const release = holdResponse();
    const result = failure(auth.signInWithAppToken(TOKEN, generation));
    await sent();
    startWebLogin();
    release();
    await expectDiscarded(result, 1);
  });

  it('期間開始登出', async () => {
    const generation = await start();
    const release = holdResponse();
    const result = failure(auth.signInWithAppToken(TOKEN, generation));
    await sent();
    await auth.signOutForCacheClear();
    expect(h.fbSignOut).toHaveBeenCalledTimes(1);
    changed.length = 0;
    release();
    await expectDiscarded(result, 2);
  });
});

describe('不得動到別人的登入', () => {
  it('送出期間別人先登入：攔截丟錯 → 這次失敗、不登出、currentUser 仍是別人', async () => {
    const generation = await start();
    const release = holdResponse();
    const result = failure(auth.signInWithAppToken(TOKEN, generation));
    await sent();
    h.state.currentUser = OTHER;
    release();
    await result;
    expect(h.fbSignOut).not.toHaveBeenCalled();
    expect(h.state.currentUser).toBe(OTHER);
    expect(changed).toEqual([]);
  });

  it('回來時 currentUser 已換成別人：不登出', async () => {
    const generation = await start();
    afterSet = () => { h.state.currentUser = OTHER; };
    await failure(auth.signInWithAppToken(TOKEN, generation));
    expect(h.fbSignOut).not.toHaveBeenCalled();
    expect(h.state.currentUser).toBe(OTHER);
    expect(changed).toEqual([]);
  });

  it('作廢（網頁登入開始）且 currentUser 已是別人：不登出', async () => {
    const generation = await start();
    const release = holdResponse();
    const result = failure(auth.signInWithAppToken(TOKEN, generation));
    await sent();
    startWebLogin();
    afterSet = () => { h.state.currentUser = OTHER; };
    release();
    await result;
    expect(h.fbSignOut).not.toHaveBeenCalled();
    expect(h.state.currentUser).toBe(OTHER);
  });
});

describe('憑證格式不符', () => {
  it.each([
    ['空字串', ''],
    ['不是 JWT', 'fake-signature'],
    ['payload 不是 base64 JSON', 'a.!!!.fake-signature'],
    ['沒有 uid', `a.${b64('{}')}.fake-signature`],
    ['uid 不是字串', `a.${b64('{"uid":1}')}.fake-signature`],
  ])('%s → 不送出，錯誤訊息不含憑證', async (_label, token) => {
    const generation = await start();
    const err = await failure(auth.signInWithAppToken(token, generation));
    expect(err.message).not.toContain('fake-signature');
    expect(h.signInWithCustomToken).not.toHaveBeenCalled();
    expect(changed).toEqual([]);
  });
});
