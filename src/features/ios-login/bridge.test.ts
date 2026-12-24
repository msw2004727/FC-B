import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// iOS App 登入接點（A2）：begin 拿一次性票、finish 交票與憑證。以下一律假憑證。
const h = vi.hoisted(() => ({
  prepare: vi.fn(),
  signIn: vi.fn(),
}));
vi.mock('@/data/auth', () => ({ prepareAppSignIn: h.prepare, signInWithAppToken: h.signIn }));

type Bridge = {
  begin(): Promise<{ ok: boolean; ticket?: string; reason?: string }>;
  finish(ticket: unknown, token: unknown): Promise<{ ok: boolean; reason?: string }>;
};

const TOKEN = 'fake-custom-token-SECRET-0123456789';
const ERROR_TEXT = 'fake-error-detail-SECRET';
const SITE = 'https://toosterx.com';
const NOW = Date.UTC(2026, 11, 23, 6, 0, 0);

let bridge: Bridge;
const w = window as unknown as { fcbIosLogin?: Bridge };

async function ticketOf(): Promise<string> {
  const start = await bridge.begin();
  expect(start.ok).toBe(true);
  return start.ticket as string;
}

beforeEach(async () => {
  vi.resetModules();
  h.prepare.mockReset().mockResolvedValue({ ok: true, generation: 7 });
  h.signIn.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('location', { origin: SITE });
  const mod = await import('./bridge');
  mod.installIosLogin();
  // 登入框勾選同意後發起的那一次
  mod.resetAppLogin('ios-1');
  bridge = w.fcbIosLogin as Bridge;
});

afterEach(() => {
  delete w.fcbIosLogin;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('成功路徑', () => {
  it('begin → finish 成功；票是 64 個十六進位字元；把憑證與世代交給登入', async () => {
    const ticket = await ticketOf();
    expect(ticket).toMatch(/^[0-9a-f]{64}$/);
    await expect(bridge.finish(ticket, TOKEN)).resolves.toEqual({ ok: true });
    expect(h.signIn).toHaveBeenCalledTimes(1);
    expect(h.signIn).toHaveBeenCalledWith(TOKEN, 7);
  });

  it('兩次 begin 的票不同', async () => {
    const first = await ticketOf();
    const second = await ticketOf();
    expect(second).not.toBe(first);
  });

  it('window.fcbIosLogin 只有 begin、finish、interrupted，且凍結', () => {
    expect(Object.keys(bridge).sort()).toEqual(['appleRevoked', 'begin', 'choose', 'finish', 'interrupted']);
    expect(Object.getOwnPropertyNames(bridge).sort()).toEqual(['appleRevoked', 'begin', 'choose', 'finish', 'interrupted']);
    expect(Object.isFrozen(bridge)).toBe(true);
  });
});

describe('各種失敗代號', () => {
  it.each(['busy', 'signed_in', 'unavailable'])('prepareAppSignIn 回 %s → 原樣帶出、沒有票', async (reason) => {
    h.prepare.mockResolvedValue({ ok: false, reason });
    await expect(bridge.begin()).resolves.toEqual({ ok: false, reason });
  });

  it('prepareAppSignIn 丟錯 → unavailable', async () => {
    h.prepare.mockRejectedValue(new Error(ERROR_TEXT));
    await expect(bridge.begin()).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('沒 begin → bad_ticket', async () => {
    await expect(bridge.finish('a'.repeat(64), TOKEN)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('票錯 → bad_ticket', async () => {
    await ticketOf();
    await expect(bridge.finish('0'.repeat(64), TOKEN)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('舊票（之後又 begin）→ bad_ticket', async () => {
    const old = await ticketOf();
    await ticketOf();
    await expect(bridge.finish(old, TOKEN)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('之後的 begin 失敗，舊票也作廢', async () => {
    const old = await ticketOf();
    h.prepare.mockResolvedValue({ ok: false, reason: 'busy' });
    await bridge.begin();
    await expect(bridge.finish(old, TOKEN)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
  });

  it.each([['空字串', ''], ['undefined', undefined], ['數字', 1], ['物件', { token: TOKEN }]])(
    '憑證是%s → failed、不送出',
    async (_label, token) => {
      const ticket = await ticketOf();
      await expect(bridge.finish(ticket, token)).resolves.toEqual({ ok: false, reason: 'failed' });
      expect(h.signIn).not.toHaveBeenCalled();
    },
  );

  it('登入丟錯 → failed', async () => {
    h.signIn.mockRejectedValue(new Error(ERROR_TEXT));
    const ticket = await ticketOf();
    await expect(bridge.finish(ticket, TOKEN)).resolves.toEqual({ ok: false, reason: 'failed' });
  });
});

describe('票只能用一次', () => {
  it('同一張票連叫兩次（不等第一次完成）：只送出一次，第二次 bad_ticket', async () => {
    let release: () => void = () => undefined;
    h.signIn.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
    const ticket = await ticketOf();

    const first = bridge.finish(ticket, TOKEN);
    const second = bridge.finish(ticket, TOKEN);
    await expect(second).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    await vi.waitFor(() => expect(h.signIn).toHaveBeenCalled());
    release();
    await expect(first).resolves.toEqual({ ok: true });
    expect(h.signIn).toHaveBeenCalledTimes(1);
  });

  it('票錯的呼叫也會作廢原票', async () => {
    const ticket = await ticketOf();
    await bridge.finish('0'.repeat(64), TOKEN);
    await expect(bridge.finish(ticket, TOKEN)).resolves.toEqual({ ok: false, reason: 'bad_ticket' });
    expect(h.signIn).not.toHaveBeenCalled();
  });
});

describe('到期（用時間戳比對；不推進計時器，模擬背景暫停）', () => {
  async function finishAfter(ms: number) {
    vi.useFakeTimers({ now: NOW });
    const ticket = await ticketOf();
    vi.setSystemTime(NOW + ms);
    return bridge.finish(ticket, TOKEN);
  }

  it('7 分鐘後 → expired、不送出', async () => {
    await expect(finishAfter(7 * 60_000)).resolves.toEqual({ ok: false, reason: 'expired' });
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('剛好 6 分鐘 → expired', async () => {
    await expect(finishAfter(6 * 60_000)).resolves.toEqual({ ok: false, reason: 'expired' });
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('5 分 59 秒仍可', async () => {
    await expect(finishAfter(5 * 60_000 + 59_000)).resolves.toEqual({ ok: true });
    expect(h.signIn).toHaveBeenCalledTimes(1);
  });
});

describe('只在 https://toosterx.com 的最上層', () => {
  const outside = [
    ['來源不是正式站', () => vi.stubGlobal('location', { origin: 'https://evil.example' })],
    ['http', () => vi.stubGlobal('location', { origin: 'http://toosterx.com' })],
    ['子網域', () => vi.stubGlobal('location', { origin: 'https://next.toosterx.com' })],
    ['不在最上層', () => vi.stubGlobal('top', {})],
  ] as const;

  it.each(outside)('begin：%s → unavailable、不問登入狀態', async (_label, leave) => {
    leave();
    await expect(bridge.begin()).resolves.toEqual({ ok: false, reason: 'unavailable' });
    expect(h.prepare).not.toHaveBeenCalled();
  });

  it.each(outside)('finish：begin 之後%s → unavailable、不送出', async (_label, leave) => {
    const ticket = await ticketOf();
    leave();
    await expect(bridge.finish(ticket, TOKEN)).resolves.toEqual({ ok: false, reason: 'unavailable' });
    expect(h.signIn).not.toHaveBeenCalled();
  });
});

describe('失敗時不外洩憑證、票與錯誤內容', () => {
  it('回傳值與主控台都不含', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined));
    const results: unknown[] = [];
    const tickets: string[] = [];
    const fresh = async (): Promise<string> => {
      const t = await ticketOf();
      tickets.push(t);
      return t;
    };

    h.signIn.mockRejectedValue(new Error(`${ERROR_TEXT} ${TOKEN}`));
    results.push(await bridge.finish(await fresh(), TOKEN));
    await fresh();
    results.push(await bridge.finish('wrong', TOKEN));
    const stale = await fresh();
    await fresh();
    results.push(await bridge.finish(stale, TOKEN));
    const offSite = await fresh();
    vi.stubGlobal('location', { origin: 'https://evil.example' });
    results.push(await bridge.finish(offSite, TOKEN));
    vi.stubGlobal('location', { origin: SITE });
    const late = await fresh();
    vi.spyOn(Date, 'now').mockReturnValue(Number.MAX_SAFE_INTEGER);
    results.push(await bridge.finish(late, TOKEN));
    vi.mocked(Date.now).mockRestore();
    h.prepare.mockRejectedValue(new Error(`${ERROR_TEXT} ${TOKEN}`));
    results.push(await bridge.begin());

    expect(results.map((r) => (r as { reason?: string }).reason)).toEqual(
      ['failed', 'bad_ticket', 'bad_ticket', 'unavailable', 'expired', 'unavailable'],
    );
    const output = JSON.stringify(results) + spies.map((s) => s.mock.calls.map((c) => c.map(String).join(' ')).join('\n')).join('\n');
    for (const secret of [TOKEN, ERROR_TEXT, ...tickets]) expect(output).not.toContain(secret);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
