import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 接點的新增部分：擋重整、取消、暱稱頭像、重開登入框；以及已上架舊版 App 的呼叫方式不能壞。
const h = vi.hoisted(() => ({ prepare: vi.fn(), check: vi.fn(), signIn: vi.fn(), showInterrupted: vi.fn() }));
vi.mock('@/data/auth', () => ({ prepareAppSignIn: h.prepare, checkAppSignIn: h.check, signInWithAppToken: h.signIn }));
vi.mock('./controller', () => ({ showInterrupted: h.showInterrupted }));

type Reply = { ok: boolean; ticket?: string; reason?: string };
type Site = {
  begin(): Promise<Reply>;
  finish(...args: unknown[]): Promise<Reply>;
  interrupted(): Promise<Reply>;
};
const TOKEN = 'fake-custom-token';
const NOW = Date.UTC(2026, 11, 24, 6, 0, 0);
const w = window as unknown as { fcbIosLogin?: Site };
let site: Site;
let mod: typeof import('./bridge');
let held: () => boolean;
const ticket = async (): Promise<string> => (await site.begin()).ticket as string;

beforeEach(async () => {
  vi.resetModules();
  h.prepare.mockReset().mockResolvedValue({ ok: true, generation: 7 });
  h.check.mockReset().mockResolvedValue(null);
  h.signIn.mockReset().mockResolvedValue(undefined);
  h.showInterrupted.mockReset().mockReturnValue(true);
  vi.stubGlobal('location', { origin: 'https://toosterx.com', pathname: '/' });
  mod = await import('./bridge');
  held = (await import('@/core/leaving')).mustDeferReload;
  mod.installIosLogin();
  // 登入框勾選同意後發起的那一次
  mod.resetAppLogin('ios-1');
  site = w.fcbIosLogin as Site;
});
afterEach(() => {
  delete w.fcbIosLogin;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('舊版 App 的呼叫方式（不可改壞）', () => {
  const oldLogin = async (): Promise<Reply> => site.finish(await ticket(), TOKEN);

  it('成功：begin() 回 ok 與 ticket（另多 consentVersion），finish(票, 憑證) 回 ok', async () => {
    const begun = await site.begin();
    expect(begun).toEqual({ ok: true, ticket: expect.stringMatching(/^[0-9a-f]{64}$/), consentVersion: 'ios-1' });
    await expect(site.finish(begun.ticket, TOKEN)).resolves.toEqual({ ok: true });
  });
  it('已登入', async () => {
    h.prepare.mockResolvedValue({ ok: false, reason: 'signed_in' });
    await expect(site.begin()).resolves.toEqual({ ok: false, reason: 'signed_in' });
  });
  it('票不符', async () => {
    await ticket();
    await expect(site.finish('x', TOKEN)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
  });
  it('過期', async () => {
    vi.useFakeTimers({ now: NOW });
    const mine = await ticket();
    vi.setSystemTime(NOW + mod.TICKET_TTL_MS);
    await expect(site.finish(mine, TOKEN)).resolves.toEqual({ ok: false, reason: 'expired' });
  });
  it('失敗', async () => {
    h.signIn.mockRejectedValue(new Error('x'));
    await expect(oldLogin()).resolves.toEqual({ ok: false, reason: 'failed' });
  });
});

it('暱稱頭像原樣交給登入', async () => {
  const profile = { displayName: '假名', pictureUrl: null };
  await site.finish(await ticket(), TOKEN, profile);
  expect(h.signIn).toHaveBeenCalledWith(TOKEN, 7, profile);
});

describe('擋重整', () => {
  it('begin 成功後擋住，成功即放開', async () => {
    expect(held()).toBe(false);
    const mine = await ticket();
    expect(held()).toBe(true);
    await site.finish(mine, TOKEN);
    expect(held()).toBe(false);
  });
  it('登入失敗、票不符也放開', async () => {
    h.signIn.mockRejectedValueOnce(new Error('x'));
    await site.finish(await ticket(), TOKEN);
    expect(held()).toBe(false);
    await ticket();
    await site.finish('x', TOKEN);
    expect(held()).toBe(false);
  });
  it('begin 被拒不擋', async () => {
    h.prepare.mockResolvedValue({ ok: false, reason: 'busy' });
    await site.begin();
    expect(held()).toBe(false);
  });
});

describe('取消', () => {
  it('票作廢、放開重整；之後才回來的登入不送出', async () => {
    const mine = await ticket();
    expect(mod.stopAppLogin()).toBe(true);
    expect(held()).toBe(false);
    await expect(site.finish(mine, TOKEN)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('取消後才送到的 begin 不給票，收尾完才恢復', async () => {
    mod.stopAppLogin();
    await expect(site.begin()).resolves.toEqual({ ok: false, reason: 'busy' });
    mod.resetAppLogin('ios-1');
    await expect(site.begin()).resolves.toMatchObject({ ok: true });
  });

  it('begin 等待中取消：不給票，即使期間已恢復', { repeats: 9 }, async () => {
    let go: (v: unknown) => void = () => undefined;
    h.prepare.mockImplementation(() => new Promise((resolve) => { go = resolve; }));
    const begun = site.begin();
    await vi.waitFor(() => expect(h.prepare).toHaveBeenCalled());
    mod.stopAppLogin();
    mod.resetAppLogin();
    go({ ok: true, generation: 8 });
    await expect(begun).resolves.toEqual({ ok: false, reason: 'busy' });
    expect(held()).toBe(false);
  });

  it('finish 進行中不能取消，照樣登入成功', { repeats: 9 }, async () => {
    let go: () => void = () => undefined;
    h.signIn.mockImplementation(() => new Promise<void>((resolve) => { go = resolve; }));
    const phases: string[] = [];
    mod.onAppLogin((phase) => phases.push(phase));
    const done = site.finish(await ticket(), TOKEN);
    expect(mod.stopAppLogin()).toBe(false);
    await vi.waitFor(() => expect(h.signIn).toHaveBeenCalled());
    go();
    await expect(done).resolves.toEqual({ ok: true });
    expect(phases).toEqual(['finishing', 'ok']);
    expect(mod.stopAppLogin()).toBe(true);
  });
});

describe('interrupted：換了頁之後重開登入框', () => {
  it('沒人登入：開框', async () => {
    await expect(site.interrupted()).resolves.toEqual({ ok: true });
    expect(h.showInterrupted).toHaveBeenCalledWith();
  });
  it.each(['signed_in', 'busy', 'unavailable'])('%s：不開', async (reason) => {
    h.check.mockResolvedValue(reason);
    await expect(site.interrupted()).resolves.toEqual({ ok: false, reason });
    expect(h.showInterrupted).not.toHaveBeenCalled();
  });
  it('登入進行中：不開，也不影響那一次', async () => {
    const mine = await ticket();
    await expect(site.interrupted()).resolves.toEqual({ ok: false, reason: 'busy' });
    await expect(site.finish(mine, TOKEN)).resolves.toEqual({ ok: true });
  });
  it('來源不符或不在最上層：不開', async () => {
    vi.stubGlobal('top', {});
    await expect(site.interrupted()).resolves.toEqual({ ok: false, reason: 'unavailable' });
    expect(h.check).not.toHaveBeenCalled();
  });
});

describe('勾選同意才給票', () => {
  const unavailable = { ok: false, reason: 'unavailable' };
  it('沒勾（這一頁沒有發起登入）：不給票、不擋重整、不查登入狀態', async () => {
    mod.resetAppLogin();
    await expect(site.begin()).resolves.toEqual(unavailable);
    expect(h.prepare).not.toHaveBeenCalled();
    expect(held()).toBe(false);
  });
  it('帶版本的那一次才給票，回覆多一欄版本', async () => {
    mod.resetAppLogin('ios-1');
    await expect(site.begin()).resolves.toMatchObject({ ok: true, consentVersion: 'ios-1' });
  });
  it('取消後、這次結束後：都不再給票', async () => {
    mod.stopAppLogin();
    await expect(site.begin()).resolves.toMatchObject({ ok: false });
    mod.resetAppLogin();
    await expect(site.begin()).resolves.toEqual(unavailable);
  });
  it('begin 等待中這一次就結束了：不給票', { repeats: 9 }, async () => {
    let go: (v: unknown) => void = () => undefined;
    h.prepare.mockImplementation(() => new Promise((resolve) => { go = resolve; }));
    const begun = site.begin();
    await vi.waitFor(() => expect(h.prepare).toHaveBeenCalled());
    mod.resetAppLogin();
    go({ ok: true, generation: 8 });
    await expect(begun).resolves.toMatchObject({ ok: false });
    expect(held()).toBe(false);
  });
});
