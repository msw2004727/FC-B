import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 用真的同意狀態接真的通道，只換掉後端回覆與登入者。
const h = vi.hoisted(() => ({ call: vi.fn(), user: null as string | null }));
vi.mock('@/data/callables', () => ({ callFn: h.call }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ auth: { get currentUser() { return h.user ? { uid: h.user } : null; } } }) }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => undefined }));

const yes = { accepted: true, currentVersion: 'ios-1' };
const no = { accepted: false, currentVersion: 'ios-1' };
let sent: string[];
const settle = (): Promise<void> => new Promise((done) => { setTimeout(done, 20); });

async function start(consentFirst: boolean) {
  const consent = consentFirst ? await import('@/features/ios-login/consent') : null;
  const bridge = await import('./bridge');
  bridge.installIosApp();
  const { emit } = await import('@/core/events');
  await settle();
  return {
    bridge,
    consent: consent ?? await import('@/features/ios-login/consent'),
    login: async (uid: string | null) => { h.user = uid; emit('auth:changed', { uid }); await settle(); },
  };
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  h.call.mockReset();
  h.user = null;
  sent = [];
  (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { toosterxApp: { postMessage: async (m: { type: string; uid?: string }) => {
    if (m.type === 'hello') return { ok: true, v: 1, features: ['account'] };
    sent.push(m.uid ? `${m.type}:${m.uid}` : m.type);
    return { ok: true };
  } } } };
});
afterEach(() => {
  delete (window as unknown as { webkit?: unknown }).webkit;
  delete (window as unknown as { fcbIosApp?: unknown }).fcbIosApp;
});

describe.each([[true], [false]])('同意狀態接上帳號交付（同意模組先載入：%s）', (first) => {
  it('後端說已同意：送一次', async () => {
    h.call.mockResolvedValue(yes);
    const env = await start(first);
    await env.login('U1');
    expect(sent).toEqual(['account.set:U1']);
    expect(env.bridge.accountReady('U1')).toBe(true);
  });

  it('還沒同意：不送；按下同意後才送', async () => {
    h.call.mockResolvedValue(no);
    const env = await start(first);
    await env.login('U1');
    expect(sent).toEqual([]);
    expect(env.bridge.accountReady('U1')).toBe(false);
    h.call.mockResolvedValue(yes);
    (await env.consent.acceptIosConsent())();
    await settle();
    expect(sent).toEqual(['account.set:U1']);
  });

  it('讀不到同意狀態：不送；再問到已同意才送', async () => {
    h.call.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(yes);
    const env = await start(first);
    await env.login('U1');
    expect(env.consent.getIosConsentStatus()).toBe('unknown');
    expect(sent).toEqual([]);
    env.consent.retryIosConsent();
    await settle();
    expect(sent).toEqual(['account.set:U1']);
  });

  it('換成還沒同意的人：先清掉前一位，不送新的；前一位的同意不算數', async () => {
    h.call.mockResolvedValueOnce(yes).mockResolvedValue(no);
    const env = await start(first);
    await env.login('U1');
    await env.login('U2');
    expect(sent).toEqual(['account.set:U1', 'account.clear']);
    expect([env.bridge.accountReady('U1'), env.bridge.accountReady('U2')]).toEqual([false, false]);
  });

  it('撤回同意：馬上不再替他送資料，登出後清掉', async () => {
    h.call.mockResolvedValue(yes);
    const env = await start(first);
    await env.login('U1');
    h.call.mockResolvedValue(no);
    await env.consent.withdrawIosConsent();
    expect(env.bridge.accountReady('U1')).toBe(false);
    await env.login(null);
    expect(sent).toEqual(['account.set:U1', 'account.clear']);
  });
});
