import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// iOS App 內換帳號與審查帳號來回。走真的 auth 函式，Firebase 與伺服器用假的；帳號、憑證全是假值。
const h = vi.hoisted(() => ({
  state: { currentUser: null as null | { uid: string; getIdTokenResult: () => Promise<{ claims: Record<string, unknown> }> }, authStateReady: async () => undefined },
  callFn: vi.fn(),
  liff: { init: vi.fn(async () => undefined), login: vi.fn(), logout: vi.fn(), isLoggedIn: vi.fn(() => false), isInClient: vi.fn(() => false) },
}));
const b64 = (text: string): string => btoa(text).replace(/=+$/, '');
const tokenFor = (uid: string): string => `h.${b64(JSON.stringify({ uid }))}.fake-signature`;
const fakeUser = (uid: string) => ({
  uid,
  displayName: null,
  photoURL: null,
  getIdTokenResult: async () => ({ claims: uid === 'U-reviewer' ? { reviewer: true } : {} }),
});

vi.mock('@line/liff', () => ({ default: h.liff }));
vi.mock('./callables', () => ({ callFn: h.callFn }));
vi.mock('./firebase', () => ({ getFirebase: async () => ({ auth: h.state }), shouldUseEmulator: () => false }));
vi.mock('firebase/auth', () => ({
  signInWithCustomToken: async (_auth: unknown, token: string) => {
    h.state.currentUser = fakeUser(JSON.parse(atob(token.split('.')[1]!)).uid as string);
    return { user: h.state.currentUser };
  },
  signOut: async () => { h.state.currentUser = null; },
  beforeAuthStateChanged: () => () => undefined,
  onAuthStateChanged: () => () => undefined,
}));

const APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ToosterXiOS/1.0';

let auth: typeof import('./auth');
let profile: typeof import('./app-profile');
let reviewer: typeof import('./reviewer-mode');
let seen: Array<string | null>;

/** App 的 LINE 登入：和 bridge 的 begin／finish 走同兩支函式。 */
async function lineSignIn(uid: string, shown?: { displayName: string }): Promise<void> {
  const start = await auth.prepareAppSignIn();
  if (!start.ok) throw new Error(start.reason);
  await auth.signInWithAppToken(tokenFor(uid), start.generation, shown);
}
async function reviewerSignIn(): Promise<void> {
  h.callFn.mockResolvedValue({ customToken: tokenFor('U-reviewer') });
  await auth.signInWithReviewer('reviewer', 'fake-password-for-test');
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_LIFF_ID', 'test-liff-id');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP);
  localStorage.clear();
  sessionStorage.clear();
  h.state.currentUser = null;
  seen = [];
  (await import('@/core/events')).on('auth:changed', ({ uid }) => { seen.push(uid); });
  auth = await import('./auth');
  profile = await import('./app-profile');
  reviewer = await import('./reviewer-mode');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('甲登出、乙登入', () => {
  const JIA_KEYS = ['shub_c_users', 'fcb:events-snapshot:v1', 'fcb:home-next:v1', 'fcb:cp-list:v1', 'fcb:cpManage:U-jia', 'fcb:cpShowDraft:U-jia', 'fcb:cpInvite:x:y'];

  it('甲的暱稱與本機資料登出時清掉，乙看不到', async () => {
    await lineSignIn('U-jia', { displayName: '甲' });
    expect(profile.readAppProfile('U-jia')?.displayName).toBe('甲');
    for (const key of JIA_KEYS) localStorage.setItem(key, '甲的資料');

    const reload = vi.fn();
    await expect(auth.signOutAndReload(reload)).resolves.toBe(true);
    expect(reload).toHaveBeenCalledTimes(1); // 重整後記憶體裡的快取也一起歸零
    for (const key of JIA_KEYS) expect(localStorage.getItem(key), key).toBeNull();
    expect(profile.readAppProfile('U-jia')).toBeNull();
    expect(h.state.currentUser).toBeNull();

    vi.resetModules(); // 重整後的新一頁
    auth = await import('./auth');
    profile = await import('./app-profile');
    await lineSignIn('U-yi');
    expect(h.state.currentUser).toMatchObject({ uid: 'U-yi' });
    expect(profile.readAppProfile('U-yi')).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain('甲');
    expect(h.liff.init).not.toHaveBeenCalled();
  });
});

describe('審查帳號來回（同一頁，不重整）', () => {
  it('審查登入 → 登出 → LINE 登入：是一般帳號，沒有審查標記', async () => {
    await reviewerSignIn();
    expect(reviewer.isReviewerMode()).toBe(true);
    localStorage.setItem('fcb:home-next:v1', '審查帳號的資料');

    await expect(auth.signOutReviewer('U-reviewer')).resolves.toBe(true);
    expect(localStorage.getItem('fcb:home-next:v1')).toBeNull();
    expect(reviewer.isReviewerMode()).toBe(false);

    await lineSignIn('U-jia');
    expect(h.state.currentUser).toMatchObject({ uid: 'U-jia' });
    expect(reviewer.isReviewerMode()).toBe(false);
    await expect(auth.inspectReviewerAccount('U-jia')).resolves.toEqual({ kind: 'regular' });
    expect(seen.at(-1)).toBe('U-jia');
  });

  it('LINE 帳號登出（重整）後，以及審查帳號登出後，都能再次審查登入', async () => {
    await reviewerSignIn();
    await auth.signOutReviewer('U-reviewer');
    await reviewerSignIn();
    expect(reviewer.isReviewerMode()).toBe(true);
    await auth.signOutReviewer('U-reviewer');

    await lineSignIn('U-jia');
    await auth.signOutAndReload(vi.fn());
    vi.resetModules();
    auth = await import('./auth');
    reviewer = await import('./reviewer-mode');
    await reviewerSignIn();
    expect(h.state.currentUser).toMatchObject({ uid: 'U-reviewer' });
    expect(reviewer.isReviewerMode()).toBe(true);
    expect(h.liff.init).not.toHaveBeenCalled();
  });
});
