import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Apple 登入的接點：choose 等使用者選、票延長、finish 的核對、撤銷通知。一律假憑證。
const h = vi.hoisted(() => ({
  prepare: vi.fn(), signIn: vi.fn(), signOutAndReload: vi.fn(), isAppleUser: vi.fn(), releaseHold: vi.fn(),
  fb: { currentUser: null as null | { uid: string }, authStateReady: vi.fn(async () => undefined) },
}));
vi.mock('@/data/auth', () => ({ prepareAppSignIn: h.prepare, signInWithAppToken: h.signIn, signOutAndReload: h.signOutAndReload }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ auth: h.fb }), releaseFirebaseAuthHold: h.releaseHold }));
vi.mock('@/data/apple-member', () => ({ isAppleUser: h.isAppleUser }));

type Reply = { ok: boolean; ticket?: string; reason?: string; choice?: string };
type Site = {
  begin(): Promise<Reply>; choose(ticket: unknown): Promise<Reply>;
  finish(...args: unknown[]): Promise<Reply>; appleRevoked(): Promise<Reply>;
};
const NOW = Date.UTC(2026, 11, 24, 6, 0, 0);
const MINUTE = 60_000;
const b64 = (text: string): string => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const token = (claims?: unknown): string => `x.${b64(JSON.stringify({ uid: 'U-apple', claims }))}.fake-signature`;
const APPLE = token({ authSource: 'apple' });
const PROFILE = { provider: 'apple', suggestedName: '假名' };
const w = window as unknown as { fcbIosLogin?: Site };

let site: Site;
let mod: typeof import('./bridge');
let names: typeof import('@/data/apple-name');
let held: () => boolean;
let phases: string[];

async function apple(): Promise<string> {
  mod.resetAppLogin('ios-1', 'apple');
  return (await site.begin()).ticket as string;
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  h.prepare.mockReset().mockResolvedValue({ ok: true, generation: 7 });
  h.signIn.mockReset().mockResolvedValue(undefined);
  h.signOutAndReload.mockReset().mockResolvedValue(true);
  h.isAppleUser.mockReset().mockResolvedValue(true);
  h.fb.currentUser = null;
  localStorage.clear();
  vi.stubGlobal('location', { origin: 'https://toosterx.com', pathname: '/' });
  mod = await import('./bridge');
  names = await import('@/data/apple-name');
  held = (await import('@/core/leaving')).mustDeferReload;
  mod.installIosLogin();
  phases = [];
  mod.onAppLogin((phase) => phases.push(phase));
  site = w.fcbIosLogin as Site;
});
afterEach(() => {
  delete w.fcbIosLogin;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('choose', () => {
  it.each(['new', 'line', 'leave'] as const)('選 %s：原樣回給 App，只回一次', async (choice) => {
    const chosen = site.choose(await apple());
    expect(phases).toEqual(['choosing']);
    expect(mod.answerAppleChoice(choice)).toBe(true);
    expect(mod.answerAppleChoice('new')).toBe(false);
    await expect(chosen).resolves.toEqual({ ok: true, choice });
  });

  it('選新會員：票的值不變，之後可以登入；選另外兩種：票作廢、放開重整', async () => {
    const first = await apple();
    void site.choose(first);
    mod.answerAppleChoice('new');
    expect(held()).toBe(true);
    await expect(site.finish(first, APPLE, PROFILE)).resolves.toEqual({ ok: true });
    for (const choice of ['line', 'leave'] as const) {
      const ticket = await apple();
      void site.choose(ticket);
      mod.answerAppleChoice(choice);
      expect(held()).toBe(false);
      await expect(site.finish(ticket, APPLE, PROFILE)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
      await expect(site.begin()).resolves.toMatchObject({ ok: false });
    }
    expect(h.signIn).toHaveBeenCalledTimes(1);
  });

  it('延長：打開分流時與按建立帳號時各重算 6 分鐘，重整也一起擋住', async () => {
    const ticket = await apple();
    vi.setSystemTime(NOW + 5.5 * MINUTE);
    void site.choose(ticket);
    vi.setSystemTime(NOW + 10 * MINUTE);
    expect(held()).toBe(true);
    expect(mod.answerAppleChoice('new')).toBe(true);
    vi.setSystemTime(NOW + 15.9 * MINUTE);
    expect(held()).toBe(true);
    await expect(site.finish(ticket, APPLE, PROFILE)).resolves.toEqual({ ok: true });
  });

  it('延長後照樣會過期：太晚選、選了之後太晚回來', async () => {
    const late = await apple();
    const chosen = site.choose(late);
    vi.setSystemTime(NOW + 6 * MINUTE);
    expect(mod.answerAppleChoice('new')).toBe(false);
    await expect(chosen).resolves.toEqual({ ok: false, reason: 'expired' });
    await expect(site.finish(late, APPLE, PROFILE)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });

    const ticket = await apple();
    void site.choose(ticket);
    mod.answerAppleChoice('new');
    vi.setSystemTime(NOW + 12 * MINUTE);
    await expect(site.finish(ticket, APPLE, PROFILE)).resolves.toEqual({ ok: false, reason: 'expired' });
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('票不符：不顯示、不延長，原票照原本的時間到期', async () => {
    const ticket = await apple();
    vi.setSystemTime(NOW + 5 * MINUTE);
    await expect(site.choose('x')).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    await expect(site.choose(undefined)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    expect(phases).toEqual([]);
    vi.setSystemTime(NOW + 6 * MINUTE);
    await expect(site.finish(ticket, APPLE, PROFILE)).resolves.toEqual({ ok: false, reason: 'expired' });
  });

  it('票已過期：不顯示，票作廢', async () => {
    const ticket = await apple();
    vi.setSystemTime(NOW + 6 * MINUTE);
    await expect(site.choose(ticket)).resolves.toEqual({ ok: false, reason: 'expired' });
    await expect(site.choose(ticket)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    expect(phases).toEqual([]);
    expect(held()).toBe(false);
  });

  it('沒有票、LINE 那次、不在正式站、同時第二次：都不顯示', async () => {
    await expect(site.choose(undefined)).resolves.toMatchObject({ ok: false });
    mod.resetAppLogin('ios-1');
    await expect(site.choose((await site.begin()).ticket)).resolves.toEqual({ ok: false, reason: 'unavailable' });
    const ticket = await apple();
    vi.stubGlobal('top', {});
    await expect(site.choose(ticket)).resolves.toEqual({ ok: false, reason: 'unavailable' });
    vi.stubGlobal('top', window);
    expect(phases).toEqual([]);
    void site.choose(ticket);
    await expect(site.choose(ticket)).resolves.toEqual({ ok: false, reason: 'busy' });
    expect(phases).toEqual(['choosing']);
  });

  it('等待中 App 結束這一次：不再等，之後選的不算', { repeats: 9 }, async () => {
    const chosen = site.choose(await apple());
    mod.resetAppLogin();
    await expect(chosen).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    expect(mod.answerAppleChoice('new')).toBe(false);
  });

  it('還沒選就 finish：拒收，兩邊都結束', async () => {
    const ticket = await apple();
    const chosen = site.choose(ticket);
    await expect(site.finish(ticket, APPLE, PROFILE)).resolves.toMatchObject({ ok: false });
    await expect(chosen).resolves.toMatchObject({ ok: false });
    expect(h.signIn).not.toHaveBeenCalled();
  });
});

describe('finish 的核對', () => {
  it('Apple：憑證交給登入時不帶第三個參數；姓名只放記憶體', async () => {
    await expect(site.finish(await apple(), APPLE, { ...PROFILE, displayName: '別的' })).resolves.toEqual({ ok: true });
    expect(h.signIn.mock.calls).toEqual([[APPLE, 7]]);
    expect(names.readAppleName('U-apple')).toBe('假名');
    expect(JSON.stringify({ ...localStorage })).toBe('{}');
  });

  it.each([
    ['沒有 profile', APPLE, undefined],
    ['profile 沒寫 provider', APPLE, { suggestedName: '假名' }],
    ['provider 是別的', APPLE, { provider: 'line', suggestedName: '假名' }],
    ['憑證沒有標記', token(), PROFILE],
    ['憑證標記是別的', token({ authSource: 'line' }), PROFILE],
    ['憑證讀不出來', 'fake', PROFILE],
  ])('Apple 那次，%s：拒收', async (_name, credential, profile) => {
    await expect(site.finish(await apple(), credential, profile)).resolves.toEqual({ ok: false, reason: 'failed' });
    expect(h.signIn).not.toHaveBeenCalled();
    expect(names.readAppleName('U-apple')).toBeNull();
  });

  it('LINE 那次：憑證帶 Apple 標記拒收；profile 帶 provider 不影響', async () => {
    mod.resetAppLogin('ios-1');
    await expect(site.finish((await site.begin()).ticket, APPLE, PROFILE)).resolves.toEqual({ ok: false, reason: 'failed' });
    expect(h.signIn).not.toHaveBeenCalled();
    const profile = { displayName: '假名', pictureUrl: null, provider: 'apple', suggestedName: '別的' };
    await expect(site.finish((await site.begin()).ticket, token(), profile)).resolves.toEqual({ ok: true });
    expect(h.signIn.mock.calls).toEqual([[token(), 7, profile]]);
    expect(names.readAppleName('U-apple')).toBeNull();
  });

  it('登入失敗：不留姓名', async () => {
    h.signIn.mockRejectedValue(new Error('x'));
    await expect(site.finish(await apple(), APPLE, PROFILE)).resolves.toEqual({ ok: false, reason: 'failed' });
    expect(names.readAppleName('U-apple')).toBeNull();
  });
});

describe('appleRevoked', () => {
  const user = { uid: 'U-apple' };
  it('目前是 Apple 會員：登出', async () => {
    h.fb.currentUser = user;
    await expect(site.appleRevoked()).resolves.toEqual({ ok: true });
    expect(h.isAppleUser).toHaveBeenCalledWith(user);
    expect(h.signOutAndReload).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['沒有人登入', () => undefined],
    ['是 LINE 會員', () => { h.fb.currentUser = user; h.isAppleUser.mockResolvedValue(false); }],
    ['讀標記時換了人', () => {
      h.fb.currentUser = user;
      h.isAppleUser.mockImplementation(async () => { h.fb.currentUser = { uid: 'U-other' }; return true; });
    }],
    ['不在正式站', () => { h.fb.currentUser = user; vi.stubGlobal('top', {}); }],
  ])('%s：不動作', async (_name, setup) => {
    setup();
    await expect(site.appleRevoked()).resolves.toMatchObject({ ok: false });
    expect(h.signOutAndReload).not.toHaveBeenCalled();
  });
});
