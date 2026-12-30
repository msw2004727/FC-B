import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ uid: undefined as string | null | undefined }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => auth.uid }));

type Message = Record<string, unknown>;

interface App {
  sent: Message[];
  answer: (message: Message) => unknown;
}

function installChannel(features: string[] = ['account', 'qr', 'scan']): App {
  const app: App = {
    sent: [],
    answer: (message) => (message.type === 'hello' ? { ok: true, v: 1, features } : { ok: true }),
  };
  (window as unknown as { webkit?: unknown }).webkit = {
    messageHandlers: {
      toosterxApp: {
        postMessage: (message: Message) => {
          app.sent.push(message);
          return Promise.resolve(app.answer(message));
        },
      },
    },
  };
  return app;
}

const types = (app: App): string[] => app.sent.map((m) => (m.uid ? `${String(m.type)}:${String(m.uid)}` : String(m.type)));
const flush = async (): Promise<void> => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

async function load(settled: boolean | ((uid: string) => boolean) = true) {
  const events = await import('@/core/events');
  const bridge = await import('./bridge');
  const watchers = new Set<() => void>();
  const gate = {
    settled: typeof settled === 'function' ? settled : () => settled,
    watch: (cb: () => void) => { watchers.add(cb); return () => { watchers.delete(cb); }; },
  };
  return {
    bridge,
    gate,
    install: () => bridge.installIosApp(gate),
    login: (uid: string | null) => { auth.uid = uid; events.emit('auth:changed', { uid }); },
    notifyGate: () => { for (const cb of watchers) cb(); },
  };
}

type Api = { open: (path: unknown) => boolean };
const api = (): Api => (window as unknown as { fcbIosApp: Api }).fcbIosApp;

beforeEach(() => {
  vi.resetModules();
  auth.uid = undefined;
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as unknown as { webkit?: unknown }).webkit;
  delete (window as unknown as { fcbIosApp?: unknown }).fcbIosApp;
});

describe('沒有通道', () => {
  it('不裝入口、不丟例外', async () => {
    const env = await load();
    env.install();
    env.login('U1');
    await flush();
    expect((window as unknown as { fcbIosApp?: unknown }).fcbIosApp).toBeUndefined();
    await expect(env.bridge.showNativeQr('U1')).resolves.toBe(false);
  });
});

describe('帳號', () => {
  it('登入狀態未定時什麼帳號訊息都不送', async () => {
    const app = installChannel();
    const env = await load();
    env.install();
    await flush();
    expect(types(app)).toEqual(['hello']);
  });

  it('先定後載入也會送（讀一次目前狀態）', async () => {
    const app = installChannel();
    auth.uid = 'U1';
    const env = await load();
    env.install();
    await flush();
    expect(types(app)).toEqual(['hello', 'account.set:U1']);
    expect(app.sent[1]).toEqual({ v: 1, type: 'account.set', uid: 'U1' });
  });

  it('同一帳號重複通知只送一次', async () => {
    const app = installChannel();
    const env = await load();
    env.install();
    env.login('U1');
    await flush();
    env.login('U1');
    await flush();
    expect(types(app)).toEqual(['hello', 'account.set:U1']);
  });

  it('同意狀態未確定：不送 account.set；確定後補送', async () => {
    const app = installChannel();
    let ok = false;
    const env = await load(() => ok);
    env.install();
    env.login('U1');
    await flush();
    expect(types(app)).toEqual(['hello']);
    await expect(env.bridge.showNativeQr('U1')).resolves.toBe(false);
    ok = true;
    env.notifyGate();
    await flush();
    expect(types(app)).toEqual(['hello', 'account.set:U1']);
  });

  it('沒有注入判斷點時預設不送', async () => {
    const app = installChannel();
    auth.uid = 'U1';
    const bridge = await import('./bridge');
    bridge.installIosApp();
    await flush();
    expect(types(app)).toEqual(['hello']);
  });

  it('account.clear 不受同意限制，確認未登入就送（不等 hello）', async () => {
    const app = installChannel();
    const env = await load(false);
    env.install();
    env.login(null);
    expect(types(app)).toEqual(['hello', 'account.clear']);
  });

  it('清單沒有 account：不送 set，清除照送', async () => {
    const app = installChannel(['scan']);
    const env = await load();
    env.install();
    env.login('U1');
    await flush();
    env.login(null);
    await flush();
    expect(types(app)).toEqual(['hello', 'account.clear']);
  });

  it('登出、換帳號順序：先清再設', async () => {
    const app = installChannel();
    const env = await load();
    env.install();
    env.login('U1');
    await flush();
    env.login(null);
    env.login('U2');
    await flush();
    env.login('U3');
    await flush();
    expect(types(app)).toEqual([
      'hello', 'account.set:U1', 'account.clear', 'account.set:U2', 'account.clear', 'account.set:U3',
    ]);
  });

  it('換成同意未確定的帳號：仍清掉上一位', async () => {
    const app = installChannel();
    const env = await load((uid) => uid === 'U1');
    env.install();
    env.login('U1');
    await flush();
    env.login('U2');
    await flush();
    expect(types(app)).toEqual(['hello', 'account.set:U1', 'account.clear']);
  });

  it('hello 回覆前就換了人：只設最後那位', async () => {
    const app = installChannel();
    const env = await load();
    env.install();
    env.login('U1');
    env.login('U2');
    await flush();
    expect(types(app)).toEqual(['hello', 'account.clear', 'account.set:U2']);
  });

  it('App 回失敗：下次通知重送', async () => {
    const app = installChannel();
    const normal = app.answer;
    app.answer = (m) => (m.type === 'account.set' ? { ok: false, reason: 'failed' } : normal(m));
    const env = await load();
    env.install();
    env.login('U1');
    await flush();
    await expect(env.bridge.showNativeQr('U1')).resolves.toBe(false);
    env.login('U1');
    await flush();
    expect(types(app)).toEqual(['hello', 'account.set:U1', 'account.set:U1']);
  });
});

describe('hello', () => {
  it('2 秒沒回就當沒有功能', async () => {
    vi.useFakeTimers();
    const app = installChannel();
    app.answer = (m) => (m.type === 'hello' ? new Promise(() => {}) : { ok: true });
    const env = await load();
    env.install();
    env.login('U1');
    const shown = env.bridge.showNativeQr('U1');
    await vi.advanceTimersByTimeAsync(2000);
    await expect(shown).resolves.toBe(false);
    expect(types(app)).toEqual(['hello']);
  });

  it.each([
    ['ok:false', { ok: false, reason: 'unsupported' }],
    ['沒有 features', { ok: true }],
    ['空回覆', undefined],
  ])('%s：走原路', async (_name, reply) => {
    const app = installChannel();
    app.answer = (m) => (m.type === 'hello' ? reply : { ok: true });
    const env = await load();
    env.install();
    env.login('U1');
    await flush();
    await expect(env.bridge.appHas('scan')).resolves.toBe(false);
    expect(types(app)).toEqual(['hello']);
  });
});

describe('原生 QR', () => {
  it('帳號已存進 App 才開；別的帳號不開', async () => {
    const app = installChannel();
    const env = await load();
    env.install();
    env.login('U1');
    await flush();
    await expect(env.bridge.showNativeQr('U2')).resolves.toBe(false);
    await expect(env.bridge.showNativeQr('U1')).resolves.toBe(true);
    expect(types(app)).toEqual(['hello', 'account.set:U1', 'qr.show']);
  });

  it('App 回 no-account：回 false', async () => {
    const app = installChannel();
    const normal = app.answer;
    app.answer = (m) => (m.type === 'qr.show' ? { ok: false, reason: 'no-account' } : normal(m));
    const env = await load();
    env.install();
    env.login('U1');
    await flush();
    await expect(env.bridge.showNativeQr('U1')).resolves.toBe(false);
  });
});

describe('open', () => {
  async function ready() {
    installChannel();
    const env = await load();
    env.install();
    const seen: string[] = [];
    const click = (e: Event): void => {
      const a = (e.target as Element).closest('a');
      if (a) { seen.push(a.getAttribute('href') ?? ''); e.preventDefault(); }
    };
    window.addEventListener('click', click);
    return { seen, stop: () => window.removeEventListener('click', click) };
  }

  it('站內路徑走站內換頁，用完不留節點', async () => {
    const { seen, stop } = await ready();
    expect(api().open('/events/abc?x=1')).toBe(true);
    expect(seen).toEqual(['/events/abc?x=1']);
    expect(document.querySelectorAll('a')).toHaveLength(0);
    stop();
  });

  it.each([
    'https://evil.example/', '//evil.example/a', '/\\evil.example', 'events/1', '', '/a/../b', '/a/%2e%2e/b',
    '/a%2f..%2fb', '/a%5Cb', '/a b', '/a\nb', 'javascript:alert(1)', 5, null, undefined,
  ])('拒絕 %j', async (path) => {
    const { seen, stop } = await ready();
    expect(api().open(path)).toBe(false);
    expect(seen).toEqual([]);
    stop();
  });
});

describe('掃碼入口', () => {
  it('轉給掃碼模組；沒開過掃碼也回得出 tone＋文字', async () => {
    installChannel();
    const env = await load();
    env.install();
    const app = (window as unknown as {
      fcbIosApp: {
        scanCode: (t: string, m: string) => Promise<{ tone: string; text: string }>;
        scanConfirm: (i: string[], m: string) => Promise<{ tone: string; text: string }>;
        scanMode: (m: string) => Promise<void>;
        scanClosed: () => Promise<void>;
      };
    }).fcbIosApp;
    for (const reply of [await app.scanCode('U1', 'checkin'), await app.scanConfirm(['null'], 'checkin')]) {
      expect(reply.tone).toBe('error');
      expect(reply.text.length).toBeGreaterThan(0);
    }
    await expect(app.scanMode('checkout')).resolves.toBeUndefined();
    await expect(app.scanClosed()).resolves.toBeUndefined();
  });
});
