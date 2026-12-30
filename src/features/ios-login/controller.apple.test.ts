import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Apple 登入的控制邏輯配真的接點；App 與登入資料層用替身。
const h = vi.hoisted(() => ({ prepare: vi.fn(), signIn: vi.fn() }));
vi.mock('@/data/auth', () => ({
  prepareAppSignIn: h.prepare, checkAppSignIn: async () => null, signInWithAppToken: h.signIn, getCurrentUser: async () => null,
}));
vi.mock('@/data/firebase', () => ({ releaseFirebaseAuthHold: vi.fn() }));

type Reply = { ok: boolean; ticket?: string; choice?: string };
type Site = { begin(): Promise<Reply>; choose(t: unknown): Promise<Reply>; finish(...a: unknown[]): Promise<Reply> };
const w = window as unknown as { fcbIosLogin?: Site; webkit?: unknown };
const TOKEN = `x.${btoa(JSON.stringify({ uid: 'U-apple', claims: { authSource: 'apple' } }))}.fake`;
const PROFILE = { provider: 'apple', suggestedName: null };

let c: typeof import('./controller');
let flag: typeof import('./apple-flag');
let events: typeof import('@/core/events');
let sent: string[];
let replies: ((value: unknown) => void)[];
let closed: ReturnType<typeof vi.fn<() => void>>;
let stop: () => void;

const phase = (): string => c.getIosLoginView().phase;
const flush = (): Promise<void> => new Promise((r) => { setImmediate(r); });
const press = async (how: 'line' | 'apple' = 'apple'): Promise<void> => { void c.startIosLogin(true, how); await flush(); };
const reply = async (n: number, value: unknown): Promise<void> => { replies[n]!(value); await flush(); };
/** 按 Apple 並走到分流頁。 */
async function choosing(): Promise<{ ticket: string; chosen: Promise<Reply> }> {
  await press();
  const ticket = (await w.fcbIosLogin!.begin()).ticket as string;
  const chosen = w.fcbIosLogin!.choose(ticket);
  expect(phase()).toBe('choosing');
  return { ticket, chosen };
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('location', { origin: 'https://toosterx.com', pathname: '/' });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ iosAppleLogin: true }) })));
  h.prepare.mockReset().mockResolvedValue({ ok: true, generation: 1 });
  h.signIn.mockReset().mockResolvedValue(undefined);
  sent = [];
  replies = [];
  const handler = (name: string) => ({
    postMessage: (message: { type: string }) => {
      sent.push(`${name}:${JSON.stringify(message)}`);
      return message.type === 'cancel' ? Promise.resolve({ ok: true }) : new Promise((resolve) => { replies.push(resolve); });
    },
  });
  w.webkit = { messageHandlers: { toosterxLogin: handler('login'), toosterxAppleLogin: handler('apple') } };
  c = await import('./controller');
  flag = await import('./apple-flag');
  events = await import('@/core/events');
  (await import('./bridge')).installIosLogin();
  closed = vi.fn(() => stop());
  stop = c.openIosLogin(closed);
  await flush();
});
afterEach(() => {
  stop();
  delete w.webkit;
  delete w.fcbIosLogin;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const APPLE_SENT = 'apple:{"type":"apple"}';
const LINE_SENT = 'login:{"type":"line"}';
const CANCEL_SENT = 'login:{"type":"cancel"}';

describe('開始', () => {
  it('送新的訊息名稱；進行中再按任何一顆都沒有作用', async () => {
    await press();
    await press('line');
    await press();
    expect(sent).toEqual([APPLE_SENT]);
    expect(c.getIosLoginView()).toEqual({ phase: 'waiting', method: 'apple' });
  });
  it('沒勾同意、App 沒有新接點：不送', async () => {
    void c.startIosLogin(false, 'apple');
    delete (w.webkit as { messageHandlers: Record<string, unknown> }).messageHandlers.toosterxAppleLogin;
    await press();
    expect(sent).toEqual([]);
    expect(phase()).toBe('idle');
  });
  it('老會員：不經分流直接登入', async () => {
    await press();
    const { ticket } = await w.fcbIosLogin!.begin();
    await expect(w.fcbIosLogin!.finish(ticket, TOKEN, PROFILE)).resolves.toEqual({ ok: true });
    expect(closed).toHaveBeenCalledTimes(1);
  });
  it('等待中取消：用原本的取消訊息', async () => {
    await press();
    expect(c.cancelIosLogin()).toBe(true);
    expect(sent).toEqual([APPLE_SENT, CANCEL_SENT]);
  });
});

describe('分流', () => {
  it('新會員：不能取消，登入後關框', { repeats: 9 }, async () => {
    const { ticket, chosen } = await choosing();
    c.chooseNewMember();
    c.chooseNewMember();
    c.chooseLineMember();
    await expect(chosen).resolves.toEqual({ ok: true, choice: 'new' });
    expect(phase()).toBe('creating');
    expect(c.cancelIosLogin()).toBe(false);
    await w.fcbIosLogin!.finish(ticket, TOKEN, PROFILE);
    expect(closed).toHaveBeenCalledTimes(1);
    await reply(0, { ok: true });
    expect(sent).toEqual([APPLE_SENT]);
    expect(phase()).toBe('idle');
  });

  it('建立失敗：回登入框顯示原因，可再按', async () => {
    await choosing();
    c.chooseNewMember();
    await reply(0, { ok: false, code: 'L22' });
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind: 'later', code: 'L22' });
    await press();
    expect(sent).toEqual([APPLE_SENT, APPLE_SENT]);
  });

  it('有 LINE 會員：等 App 收尾後自動開始 LINE，不送取消', { repeats: 9 }, async () => {
    const { ticket, chosen } = await choosing();
    c.chooseLineMember();
    c.chooseLineMember();
    await expect(chosen).resolves.toEqual({ ok: true, choice: 'line' });
    expect(c.getIosLoginView()).toEqual({ phase: 'waiting', method: 'line' });
    expect(sent).toEqual([APPLE_SENT]);
    await expect(w.fcbIosLogin!.finish(ticket, TOKEN, PROFILE)).resolves.toMatchObject({ ok: false });
    await reply(0, { ok: false, code: 'L26' });
    expect(sent).toEqual([APPLE_SENT, LINE_SENT]);
    await expect(w.fcbIosLogin!.begin()).resolves.toMatchObject({ ok: true, consentVersion: 'ios-1' });
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('選了 LINE、App 還在收尾時按取消：之後不會自己開始', { repeats: 9 }, async () => {
    await choosing();
    c.chooseLineMember();
    expect(c.cancelIosLogin()).toBe(true);
    await reply(0, { ok: false, code: 'L26' });
    expect(sent).toEqual([APPLE_SENT]);
    expect(phase()).toBe('idle');
  });

  it('離開：只回答 leave，不另外送取消；晚到的回覆不影響', { repeats: 9 }, async () => {
    const { ticket, chosen } = await choosing();
    expect(c.cancelIosLogin()).toBe(true);
    await expect(chosen).resolves.toEqual({ ok: true, choice: 'leave' });
    expect(closed).toHaveBeenCalledTimes(1);
    await expect(w.fcbIosLogin!.finish(ticket, TOKEN, PROFILE)).resolves.toMatchObject({ ok: false });
    await reply(0, { ok: false, code: 'L02' });
    expect(sent).toEqual([APPLE_SENT]);
    expect(phase()).toBe('idle');
  });

  it('App 說逾時：回登入框，晚按的不算', { repeats: 9 }, async () => {
    const { chosen } = await choosing();
    await reply(0, { ok: false, code: 'L20' });
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind: 'appleExpired', code: 'L20' });
    await expect(chosen).resolves.toMatchObject({ ok: false });
    c.chooseNewMember();
    c.chooseLineMember();
    await flush();
    expect(phase()).toBe('error');
    expect(sent).toEqual([APPLE_SENT]);
  });

  it('分流中從別的入口登入了：離開並關框', async () => {
    const { chosen } = await choosing();
    events.emit('auth:changed', { uid: 'U-other' });
    await expect(chosen).resolves.toEqual({ ok: true, choice: 'leave' });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('框已關：不顯示分流，直接回答離開', async () => {
    await press();
    const { ticket } = await w.fcbIosLogin!.begin();
    stop();
    await expect(w.fcbIosLogin!.choose(ticket)).resolves.toMatchObject({ ok: false });
  });
});

describe('代號', () => {
  it.each([
    ['L18', 'reload'], ['L19', 'reload'], ['L20', 'appleExpired'], ['L22', 'later'], ['L25', 'later'],
    ['L23', 'appleFailed'], ['L24', 'failed'], ['L16', 'failed'], ['L03', 'failed'], ['L09', 'network'],
  ])('Apple %s → %s', async (code, kind) => {
    await press();
    await reply(0, { ok: false, code });
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind, code });
    expect(flag.isAppleOffered()).toBe(true);
  });
  it('LINE L20 → lineExpired', async () => {
    await press('line');
    await reply(0, { ok: false, code: 'L20' });
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind: 'lineExpired', code: 'L20' });
  });
  it('L21：顯示暫停，這一頁收起 Apple', async () => {
    await press();
    await reply(0, { ok: false, code: 'L21' });
    expect(c.getIosLoginView()).toEqual({ phase: 'error', kind: 'applePaused', code: 'L21' });
    expect(flag.isAppleOffered()).toBe(false);
  });
});
