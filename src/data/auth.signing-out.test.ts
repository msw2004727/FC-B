import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 四條登出路徑都要在登出完成之前通知 App。走真的 auth 與 App 通道，Firebase 用假的；帳號全是假值。
const h = vi.hoisted(() => ({
  log: [] as string[],
  state: { currentUser: null as null | Record<string, unknown> },
  signOut: null as null | (() => Promise<void>),
}));
vi.mock('./callables', () => ({ callFn: vi.fn() }));
vi.mock('./firebase', () => ({ getFirebase: async () => ({ auth: h.state }), shouldUseEmulator: () => false }));
vi.mock('firebase/auth', () => ({ signOut: () => h.signOut!(), signInWithCustomToken: vi.fn() }));

const user = (claims: Record<string, unknown> = {}) => ({
  uid: 'U-jia', displayName: null, photoURL: null, getIdTokenResult: async () => ({ claims }),
});
const flush = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });
let auth: typeof import('./auth');
let emit: typeof import('@/core/events')['emit'];

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  h.log = [];
  h.state.currentUser = user();
  h.signOut = async () => { h.log.push('登出'); h.state.currentUser = null; };
  (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { toosterxApp: {
    postMessage: async (m: { type: string }) => {
      if (m.type === 'hello') return { ok: true, features: ['account'] };
      h.log.push(m.type);
      return { ok: true };
    },
  } } };
  auth = await import('./auth');
  ({ emit } = await import('@/core/events'));
  (await import('@/features/ios-app/bridge')).installIosApp({ settled: () => true, watch: () => () => undefined });
  emit('auth:changed', { uid: 'U-jia' });
  await flush();
  expect(h.log).toEqual(['account.set']);
  h.log = [];
});
afterEach(() => {
  delete (window as unknown as { webkit?: unknown }).webkit;
  delete (window as unknown as { fcbIosApp?: unknown }).fcbIosApp;
  vi.restoreAllMocks();
});

describe('登出一開始就通知 App 清掉', () => {
  it.each([
    ['一般登出', () => auth.signOutAndReload(vi.fn())],
    ['清除快取', () => auth.signOutForCacheClear()],
    ['QA 登出', () => auth.signOutQa('U-jia')],
    ['審查帳號登出', () => auth.signOutReviewer('U-jia')],
  ])('%s：清掉在登出之前，而且只送一次', async (_name, run) => {
    await expect(run()).resolves.toBe(true);
    emit('auth:changed', { uid: null });
    await flush();
    expect(h.log).toEqual(['account.clear', '登出']);
  });

  it('登出失敗：已清掉，之後不會自己把帳號交回去', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.signOut = async () => { throw new Error('offline'); };
    await expect(auth.signOutAndReload(vi.fn())).resolves.toBe(false);
    await flush();
    expect(h.log).toEqual(['account.clear']);
    const bridge = await import('@/features/ios-app/bridge');
    expect([bridge.currentAccount(), bridge.accountReady('U-jia')]).toEqual([undefined, false]);
  });
});
