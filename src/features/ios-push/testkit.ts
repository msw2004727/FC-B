// 測試用的假 App 與假後端。只給 *.test.ts(x) 引用。代號、雜湊、帳號都是假值。
export const TOKEN = 'ab'.repeat(32);
export const HASH = 'cd'.repeat(32);

type Message = { type: string; uid?: string; releaseHash?: string };

export interface FakeApp {
  sent: Message[];
  /** 依 type 覆寫回覆；可回 Promise 控制先後。 */
  on: Record<string, (m: Message) => unknown>;
  status: Record<string, unknown>;
  types(): string[];
}

export function installFakeApp(features: string[] = ['account', 'push']): FakeApp {
  const app: FakeApp = {
    sent: [],
    on: {},
    status: { ok: true, permission: 'undetermined', enabled: false, refresh: false },
    types: () => app.sent.filter((m) => m.type !== 'hello').map((m) => m.type),
  };
  const answer = (m: Message): unknown => {
    if (app.on[m.type]) return app.on[m.type]!(m);
    switch (m.type) {
      case 'hello': return { ok: true, v: 1, features };
      case 'push.status': return { ...app.status };
      case 'push.enable': return { ok: true, token: TOKEN, releaseHash: HASH, appVersion: '1.0' };
      case 'push.confirm':
        app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };
        return { ok: true };
      case 'push.disable':
        app.status = { ...app.status, enabled: false };
        return { ok: true };
      default: return { ok: true };
    }
  };
  (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { toosterxApp: {
    postMessage: async (m: Message) => { app.sent.push(m); return answer(m); },
  } } };
  return app;
}

export function removeFakeApp(): void {
  delete (window as unknown as { webkit?: unknown }).webkit;
  delete (window as unknown as { fcbIosApp?: unknown }).fcbIosApp;
}

export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
export const settle = (): Promise<void> => new Promise((done) => { setTimeout(done, 15); });
