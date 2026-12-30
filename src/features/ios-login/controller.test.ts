import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 登入框控制邏輯配真的接點，App 與登入資料層用替身。
const h = vi.hoisted(() => ({
  prepare: vi.fn(), signIn: vi.fn(), getCurrentUser: vi.fn(), releaseHold: vi.fn(), blocked: vi.fn(),
}));
vi.mock('@/data/auth', () => ({
  prepareAppSignIn: h.prepare, checkAppSignIn: async () => null, signInWithAppToken: h.signIn, getCurrentUser: h.getCurrentUser,
}));
vi.mock('@/data/firebase', () => ({ releaseFirebaseAuthHold: h.releaseHold }));
vi.mock('@/features/account-deletion/blocked-mount', () => ({ mountDeletionBlocked: h.blocked }));

type Site = { begin(): Promise<{ ok: boolean; ticket?: string }>; finish(...a: unknown[]): Promise<{ ok: boolean }>; interrupted(): Promise<unknown> };
type Message = { type: string };
const w = window as unknown as { fcbIosLogin?: Site; webkit?: unknown };

let c: typeof import('./controller');
let events: typeof import('@/core/events');
let suppressed: () => boolean;
let sent: string[];
/** 每次 {type:'line'} 的回覆函式。 */
let replies: ((value: unknown) => void)[];
let closed: ReturnType<typeof vi.fn<() => void>>;
let stop: () => void;

const phase = (): string => c.getIosLoginView().phase;
const flush = (): Promise<void> => vi.waitFor(() => undefined).then(() => new Promise((r) => { setImmediate(r); }));
const press = async (): Promise<void> => { void c.startIosLogin(true); await flush(); };
const reply = async (n: number, value: unknown): Promise<void> => { replies[n]!(value); await flush(); };
const lines = (): number => sent.filter((t) => t === 'line').length;
function reopen(): void {
  stop();
  closed = vi.fn(() => stop());
  stop = c.openIosLogin(closed);
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('location', { origin: 'https://toosterx.com', pathname: '/' });
  h.prepare.mockReset().mockResolvedValue({ ok: true, generation: 1 });
  h.signIn.mockReset().mockResolvedValue(undefined);
  h.getCurrentUser.mockReset().mockResolvedValue({ uid: 'U-fake' });
  h.releaseHold.mockReset();
  h.blocked.mockReset();
  sent = [];
  replies = [];
  w.webkit = { messageHandlers: { toosterxLogin: {
    postMessage: (message: Message) => {
      sent.push(message.type);
      return message.type === 'line' ? new Promise((resolve) => { replies.push(resolve); }) : Promise.resolve({ ok: true });
    },
  } } };
  c = await import('./controller');
  events = await import('@/core/events');
  suppressed = (await import('@/data/login-redirect')).isAutoLoginSuppressedThisPage;
  (await import('./bridge')).installIosLogin();
  stop = () => undefined;
  reopen();
});
afterEach(() => {
  stop();
  delete w.webkit;
  delete w.fcbIosLogin;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('打開', () => {
  it('不等按下就放行首頁暫緩的登入元件', () => {
    expect(h.releaseHold).toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(phase()).toBe('idle');
  });
  it('舊版 App 沒有接點：不支援，按了也不送', async () => {
    delete w.webkit;
    reopen();
    expect(phase()).toBe('unsupported');
    await press();
    expect(phase()).toBe('unsupported');
    expect(sent).toEqual([]);
  });
});

describe('登入', () => {
  it('成功：連按兩次只送一次；登入網站時不能取消；完成自動關閉，之後的回覆不影響', { repeats: 9 }, async () => {
    void c.startIosLogin(true);
    void c.startIosLogin(true);
    await flush();
    expect(sent).toEqual(['line']);
    let go: () => void = () => undefined;
    h.signIn.mockImplementation(() => new Promise<void>((resolve) => { go = resolve; }));
    const { ticket } = await w.fcbIosLogin!.begin();
    const finished = w.fcbIosLogin!.finish(ticket, 'fake', { displayName: '假名' });
    expect(phase()).toBe('finishing');
    expect(c.cancelIosLogin()).toBe(false);
    events.emit('auth:changed', { uid: 'U-fake' });
    expect(closed).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(h.signIn).toHaveBeenCalled());
    go();
    await finished;
    expect(closed).toHaveBeenCalledTimes(1);
    expect(suppressed()).toBe(false);
    await reply(0, { ok: true });
    expect(phase()).toBe('idle');
  });

  it('登入網站失敗：回到可取消，等 App 的代號', async () => {
    await press();
    h.signIn.mockRejectedValue(new Error('x'));
    const { ticket } = await w.fcbIosLogin!.begin();
    await w.fcbIosLogin!.finish(ticket, 'fake');
    expect(phase()).toBe('waiting');
    await reply(0, { ok: false, code: 'L16' });
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind: 'failed', code: 'L16' });
  });

  it('從別的入口登入了：關閉並請 App 停止', async () => {
    await press();
    events.emit('auth:changed', { uid: 'U-fake' });
    expect(closed).toHaveBeenCalledTimes(1);
    await flush();
    expect(sent).toEqual(['line', 'cancel']);
  });
});

describe('App 回覆的代號', () => {
  it.each([
    [{ ok: false, code: 'L01' }, 'busy', 'L01'],
    [{ ok: false, code: 'L09' }, 'network', 'L09'],
    [{ ok: false, code: 'L13' }, 'not_ready', 'L13'],
    [{ ok: false, code: 'L03' }, 'failed', 'L03'],
    [{ ok: false, code: 'L15' }, 'failed', 'L15'],
    [{ ok: false, code: '<b>x</b>' }, 'failed', 'L00'],
    [{ ok: false }, 'failed', 'L00'],
    [null, 'failed', 'L00'],
    ['x', 'failed', 'L00'],
  ])('%j → %s %s，可再按', async (value, kind, code) => {
    await press();
    await reply(0, value);
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind, code });
    await press();
    expect(phase()).toBe('waiting');
    expect(lines()).toBe(2);
  });

  it('L02：回到平常，不關框', async () => {
    await press();
    await reply(0, { ok: false, code: 'L02' });
    expect(phase()).toBe('idle');
    expect(closed).not.toHaveBeenCalled();
  });

  it('L14：關閉並重新讀登入狀態', async () => {
    const seen: unknown[] = [];
    events.on('auth:changed', (p) => { seen.push(p); });
    await press();
    await reply(0, { ok: false, code: 'L14' });
    expect(closed).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(seen).toEqual([{ uid: 'U-fake' }]));
  });

  it('L17：關閉並改顯示刪除說明頁', async () => {
    await press();
    await reply(0, { ok: false, code: 'L17' });
    await vi.waitFor(() => expect(h.blocked).toHaveBeenCalledTimes(1));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('接點丟錯：顯示失敗，不外露原文', async () => {
    w.webkit = { messageHandlers: { toosterxLogin: { postMessage: () => Promise.reject(new Error('native detail')) } } };
    await press();
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind: 'failed', code: 'L00' });
  });
});

describe('取消與收尾', () => {
  it('等 LINE 時取消：關框、請 App 停、這一頁不再自動要求；之後 LINE 才成功也不會登入', { repeats: 9 }, async () => {
    await press();
    const { ticket } = await w.fcbIosLogin!.begin();
    expect(c.cancelIosLogin()).toBe(true);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(['line', 'cancel']);
    expect(suppressed()).toBe(true);
    await expect(w.fcbIosLogin!.finish(ticket, 'fake')).resolves.toMatchObject({ ok: false });
    expect(h.signIn).not.toHaveBeenCalled();
    await reply(0, { ok: false, code: 'L16' });
    expect(phase()).toBe('idle');
  });

  it('平常狀態按取消：也不再自動要求', () => {
    expect(c.cancelIosLogin()).toBe(true);
    expect(suppressed()).toBe(true);
    expect(sent).toEqual([]);
  });

  it('收尾中再按：等上一次回覆後自動開始，上一次的結果被丟掉，這次能登入', { repeats: 9 }, async () => {
    await press();
    c.cancelIosLogin();
    reopen();
    await press();
    expect(phase()).toBe('waiting');
    expect(lines()).toBe(1);
    await reply(0, { ok: false, code: 'L09' });
    expect(lines()).toBe(2);
    expect(phase()).toBe('waiting');
    const { ticket } = await w.fcbIosLogin!.begin();
    await expect(w.fcbIosLogin!.finish(ticket, 'fake')).resolves.toEqual({ ok: true });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('等收尾時按取消：這次一起作廢，之後不會自己開始', { repeats: 9 }, async () => {
    await press();
    c.cancelIosLogin();
    reopen();
    await press();
    expect(c.cancelIosLogin()).toBe(true);
    await reply(0, { ok: false, code: 'L02' });
    expect(sent).toEqual(['line', 'cancel']);
    expect(phase()).toBe('idle');
  });

  it('收尾超過上限：L01；再按就直接問 App', { repeats: 9 }, async () => {
    await press();
    c.cancelIosLogin();
    reopen();
    vi.useFakeTimers();
    void c.startIosLogin(true);
    await vi.advanceTimersByTimeAsync(c.CLEANUP_WAIT_MS - 1);
    expect(phase()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind: 'busy', code: 'L01' });
    vi.useRealTimers();
    await press();
    expect(lines()).toBe(2);
    // 第一次這時才回覆：不影響第二次
    await reply(0, { ok: false, code: 'L02' });
    expect(phase()).toBe('waiting');
    await expect(w.fcbIosLogin!.begin()).resolves.toMatchObject({ ok: true });
  });
});

describe('登入途中換了頁', () => {
  it('框沒開：發出開框，打開後顯示沒有完成；下次打開回到平常', async () => {
    stop();
    const hint = vi.fn();
    events.on('auth:mobile-login-hint', hint);
    await expect(w.fcbIosLogin!.interrupted()).resolves.toEqual({ ok: true });
    expect(hint).toHaveBeenCalledTimes(1);
    reopen();
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind: 'failed', code: 'L15' });
    reopen();
    expect(phase()).toBe('idle');
  });
  it('登入進行中：不動', async () => {
    await press();
    expect(c.showInterrupted()).toBe(false);
    expect(phase()).toBe('waiting');
  });
});

describe('同意', () => {
  it('沒勾：不通知 App，begin 不給票', async () => {
    void c.startIosLogin(false);
    await flush();
    expect(sent).toEqual([]);
    expect(phase()).toBe('idle');
    await expect(w.fcbIosLogin!.begin()).resolves.toMatchObject({ ok: false });
  });
  it('勾了：begin 帶版本；App 回覆後不再給票', async () => {
    await press();
    await expect(w.fcbIosLogin!.begin()).resolves.toMatchObject({ ok: true, consentVersion: 'ios-1' });
    await reply(0, { ok: false, code: 'L09' });
    await expect(w.fcbIosLogin!.begin()).resolves.toMatchObject({ ok: false });
  });
});
