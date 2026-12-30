import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deferred, HASH, installFakeApp, removeFakeApp, settle, TOKEN, type FakeApp } from './testkit';

// 真的 App 通道（ios-app/bridge.ts）接真的狀態模組，只換掉 App、後端與登入者。
const h = vi.hoisted(() => ({ call: vi.fn(), user: null as string | null }));
vi.mock('@/data/callables', () => ({ callFn: h.call }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ auth: { get currentUser() { return h.user ? { uid: h.user } : null; } } }) }));
// 同意狀態由下面注入的判斷點決定，真的同意模組不參與（它的接線由 ios-app/account-gate.test.ts 驗）。
vi.mock('@/features/ios-login/consent', () => ({ confirmedIosConsentUid: () => null, subscribeIosConsent: () => () => undefined }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => undefined }));

const A = 'U-jia';
const B = 'U-yi';
let app: FakeApp;
let consent: boolean;
let push: typeof import('./state');
let emit: typeof import('@/core/events')['emit'];
let gateChanged: () => void;
/** 每案重新載入模組；上一案掛在 document 的監聽要拿掉，否則舊模組會一起反應。 */
let listening: Array<Parameters<typeof document.removeEventListener>>;

const calls = (): string[] => h.call.mock.calls.map(([name, request]) => `${String(name)}.${(request as { action: string }).action}`);
const login = async (uid: string | null): Promise<void> => { h.user = uid; emit('auth:changed', { uid }); await settle(); };
const foreground = async (): Promise<void> => { document.dispatchEvent(new Event('visibilitychange')); await settle(); };

async function boot(features?: string[]): Promise<void> {
  app = installFakeApp(features);
  const bridge = await import('@/features/ios-app/bridge');
  ({ emit } = await import('@/core/events'));
  bridge.installIosApp({ settled: () => consent, watch: (cb) => { gateChanged = cb; return () => undefined; } });
  push = await import('./state');
  await settle();
}

beforeEach(async () => {
  vi.resetModules();
  listening = [];
  const add = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((...args: Parameters<typeof document.addEventListener>) => {
    listening.push(args);
    add(...args);
  });
  localStorage.clear();
  sessionStorage.clear();
  h.user = null;
  consent = true;
  h.call.mockReset().mockImplementation(async (_name, { action }: { action: string }) => (action === 'status' ? { open: true } : { ok: true }));
  await boot();
});
afterEach(() => {
  for (const args of listening) document.removeEventListener(...args);
  removeFakeApp();
  vi.restoreAllMocks();
});

describe('什麼時候才動作', () => {
  it('沒有畫面要看：只問 App 一次，不問後端', async () => {
    await login(A);
    expect(app.types()).toEqual(['account.set', 'push.status']);
    expect(app.sent.at(-1)).toEqual({ v: 1, type: 'push.status', uid: A });
    expect(calls()).toEqual([]);
    expect(push.iosPushView(A)).toBe('hidden');
  });

  it('還沒同意：不問 App 推播、不問後端，畫面不顯示；同意後才開始', async () => {
    consent = false;
    await login(A);
    await push.wantIosPush(A);
    expect(await push.enableIosPush(A)).toBe('stale');
    expect(app.types()).toEqual([]);
    expect(calls()).toEqual([]);
    expect(push.iosPushView(A)).toBe('hidden');
    consent = true;
    gateChanged();
    await settle();
    expect(push.iosPushView(A)).toBe('off');
  });

  it('登入狀態未定：什麼都不送', async () => {
    await push.wantIosPush(A);
    expect(app.types()).toEqual([]);
    expect(calls()).toEqual([]);
  });

  it('App 沒有 push 功能：不送任何推播訊息、不問後端', async () => {
    removeFakeApp();
    vi.resetModules();
    await boot(['account']);
    await login(A);
    await push.wantIosPush(A);
    expect(app.types()).toEqual(['account.set']);
    expect(calls()).toEqual([]);
    expect(push.iosPushView(A)).toBe('hidden');
  });
});

describe('總開關', () => {
  it('開放：顯示；同一人之後不再問', async () => {
    await login(A);
    await push.wantIosPush(A);
    expect([push.iosPushView(A), push.iosPushAskable(A)]).toEqual(['off', true]);
    await push.wantIosPush(A);
    await foreground();
    expect(calls()).toEqual(['iosPushDevice.status']);
  });

  it.each([[{ open: false }], [{}], [{ open: 'true' }]])('後端回 %o：不顯示，也不能開啟', async (reply) => {
    h.call.mockResolvedValue(reply);
    await login(A);
    await push.wantIosPush(A);
    expect(push.iosPushView(A)).toBe('hidden');
    expect(await push.enableIosPush(A)).toBe('stale');
    expect(app.types()).not.toContain('push.enable');
  });

  it('讀不到：不顯示；下次再問', async () => {
    h.call.mockRejectedValueOnce(new Error('internal'));
    await login(A);
    await push.wantIosPush(A);
    expect(push.iosPushView(A)).toBe('hidden');
    await push.wantIosPush(A);
    expect(push.iosPushView(A)).toBe('off');
  });

  it('換人要重新問，不沿用前一位的答案', async () => {
    await login(A);
    await push.wantIosPush(A);
    h.call.mockResolvedValue({ open: false });
    await login(B);
    expect([push.iosPushView(A), push.iosPushView(B)]).toEqual(['hidden', 'hidden']);
    expect(calls()).toEqual(['iosPushDevice.status', 'iosPushDevice.status']);
  });
});

describe('開啟', () => {
  beforeEach(async () => {
    await login(A);
    await push.wantIosPush(A);
    app.sent.length = 0;
    h.call.mockClear();
  });

  it('先向 App 拿、後端登記成功、才回報 App', async () => {
    const saved = deferred<{ ok: boolean }>();
    h.call.mockReturnValue(saved.promise);
    const done = push.enableIosPush(A);
    await settle();
    expect(app.types()).toEqual(['push.enable']);
    expect(h.call).toHaveBeenCalledWith('iosPushDevice', { action: 'register', token: TOKEN, releaseHash: HASH, appVersion: '1.0' }, expect.anything());
    expect([push.iosPushView(A), push.iosPushBusy()]).toEqual(['off', true]);
    saved.resolve({ ok: true });
    expect(await done).toBe('on');
    expect(app.types()).toEqual(['push.enable', 'push.confirm', 'push.status']);
    expect(app.sent[1]).toEqual({ v: 1, type: 'push.confirm', uid: A, releaseHash: HASH });
    expect([push.iosPushView(A), push.iosPushBusy()]).toEqual(['on', false]);
  });

  it.each([
    ['丟錯', () => { h.call.mockRejectedValue(new Error('TRY_LATER')); }],
    ['沒有明確成功', () => { h.call.mockResolvedValue({}); }],
  ])('後端%s：不回報 App，畫面不是已開啟，可以再按', async (_name, fail) => {
    fail();
    expect(await push.enableIosPush(A)).toBe('failed');
    expect(app.types()).not.toContain('push.confirm');
    expect(push.iosPushView(A)).toBe('off');
    h.call.mockResolvedValue({ ok: true });
    expect(await push.enableIosPush(A)).toBe('on');
  });

  it('App 不收這次登記：不算已開啟', async () => {
    app.on['push.confirm'] = () => ({ ok: false, reason: 'failed' });
    expect(await push.enableIosPush(A)).toBe('failed');
    expect(push.iosPushView(A)).toBe('off');
  });

  it('按了不允許：不登記，改成已封鎖，活動頁那一列不再出現', async () => {
    app.on['push.enable'] = () => { app.status.permission = 'denied'; return { ok: false, reason: 'denied' }; };
    expect(await push.enableIosPush(A)).toBe('blocked');
    expect(calls()).toEqual([]);
    expect([push.iosPushView(A), push.iosPushAskable(A)]).toEqual(['blocked', false]);
  });

  it('總開關中途關掉：收起畫面', async () => {
    h.call.mockRejectedValue(new Error('IOS_PUSH_NOT_OPEN'));
    expect(await push.enableIosPush(A)).toBe('failed');
    expect(push.iosPushView(A)).toBe('hidden');
  });

  it('系統詢問時登出：不登記', async () => {
    const given = deferred<unknown>();
    app.on['push.enable'] = () => given.promise;
    const done = push.enableIosPush(A);
    await settle();
    emit('auth:signing-out', {});
    given.resolve({ ok: true, token: TOKEN, releaseHash: HASH, appVersion: '1.0' });
    expect(await done).toBe('stale');
    expect(calls()).toEqual([]);
    expect(app.types()).toEqual(['push.enable', 'account.clear']);
  });

  it('登記途中換人：不回報、不算到新的人', async () => {
    const saved = deferred<{ ok: boolean }>();
    h.call.mockImplementation(async (_n, { action }: { action: string }) => (action === 'register' ? saved.promise : { open: true }));
    const done = push.enableIosPush(A);
    await settle();
    await login(B);
    saved.resolve({ ok: true });
    expect(await done).toBe('stale');
    await settle();
    expect(app.types()).not.toContain('push.confirm');
    expect([push.iosPushView(A), push.iosPushView(B)]).toEqual(['hidden', 'off']);
  });

  it('登入元件已經換人、通知還沒到：不登記到別人名下', async () => {
    h.user = B;
    expect(await push.enableIosPush(A)).toBe('stale');
    expect(calls()).toEqual([]);
  });

  it('代號與雜湊不留在本機儲存、狀態與紀錄', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    await push.enableIosPush(A);
    h.call.mockRejectedValue(Object.assign(new Error(TOKEN), { details: { token: TOKEN } }));
    app.status = { ok: true, permission: 'authorized', enabled: false, refresh: false };
    await foreground();
    expect(await push.enableIosPush(A)).toBe('failed');
    const kept = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, push, logs.map((l) => l.mock.calls)]);
    expect(kept).not.toContain(TOKEN);
    expect(kept).not.toContain(HASH);
  });
});

describe('靜默登記', () => {
  it('App 要求時做一次，開放才做', async () => {
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: true };
    await login(A);
    expect(calls()).toEqual(['iosPushDevice.status', 'iosPushDevice.register']);
    expect(app.types()).toEqual(['account.set', 'push.status', 'push.enable', 'push.confirm', 'push.status']);
  });

  it('沒開放：不向 App 拿代號', async () => {
    h.call.mockResolvedValue({ open: false });
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: true };
    await login(A);
    expect(app.types()).toEqual(['account.set', 'push.status']);
  });

  it('進行中按關閉：等它做完才關，最後是關的', async () => {
    const saved = deferred<{ ok: boolean }>();
    h.call.mockImplementation(async (_n, { action }: { action: string }) => (action === 'register' ? saved.promise : { open: true }));
    await login(A);
    await push.wantIosPush(A);
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: true };
    await foreground();
    const done = push.disableIosPush(A);
    await settle();
    expect(app.types()).not.toContain('push.disable');
    saved.resolve({ ok: true });
    expect(await done).toBe('off');
    expect(app.types().slice(-4)).toEqual(['push.confirm', 'push.status', 'push.disable', 'push.status']);
    expect(push.iosPushView(A)).toBe('off');
  });
});

describe('關閉與系統設定', () => {
  beforeEach(async () => {
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };
    await login(A);
    await push.wantIosPush(A);
  });

  it('關閉交給 App，不呼叫後端', async () => {
    expect(push.iosPushView(A)).toBe('on');
    h.call.mockClear();
    expect(await push.disableIosPush(A)).toBe('off');
    expect([push.iosPushView(A), push.iosPushAskable(A)]).toEqual(['off', false]);
    expect(calls()).toEqual([]);
  });

  it('App 沒關成：仍是已開啟', async () => {
    app.on['push.disable'] = () => ({ ok: false, reason: 'failed' });
    expect(await push.disableIosPush(A)).toBe('failed');
    expect(push.iosPushView(A)).toBe('on');
  });

  it('系統權限被關、再打開：回到前景自動更新', async () => {
    app.status = { ok: true, permission: 'denied', enabled: false, refresh: false };
    await foreground();
    expect(push.iosPushView(A)).toBe('blocked');
    expect(await push.openIosPushSettings(A)).toBe(true);
    app.status = { ok: true, permission: 'authorized', enabled: false, refresh: true };
    await foreground();
    expect(push.iosPushView(A)).toBe('on');
  });

  it('登出：馬上收起', async () => {
    emit('auth:signing-out', {});
    expect(push.iosPushView(A)).toBe('hidden');
    expect(app.types().at(-1)).toBe('account.clear');
  });
});
