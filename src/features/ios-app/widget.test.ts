import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextActivityResult } from '@/features/home/data/next-activity';

const auth = vi.hoisted(() => ({ uid: undefined as string | null | undefined }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => auth.uid }));

const read = vi.hoisted(() => ({
  resolve: vi.fn<(deps: unknown, uid: string) => Promise<unknown>>(),
  incomplete: vi.fn<(uid: string) => boolean>(),
}));
vi.mock('@/features/home/data/next-activity', async (original) => ({
  ...(await original<typeof import('@/features/home/data/next-activity')>()),
  resolveNextActivity: read.resolve,
  loadNextActivityLoad: () => Promise.resolve({ nextActivityReadIncomplete: read.incomplete }),
}));

type Message = Record<string, unknown>;

interface App {
  sent: Message[];
  installed: boolean;
  features: string[];
  widget: (message: Message) => unknown;
}

function installChannel(options: Partial<App> = {}): App {
  const app: App = {
    sent: [],
    installed: true,
    features: ['account', 'widget'],
    widget: () => ({ ok: true, installed: app.installed }),
    ...options,
  };
  (window as unknown as { webkit?: unknown }).webkit = {
    messageHandlers: {
      toosterxApp: {
        postMessage: (message: Message) => {
          app.sent.push(message);
          if (message.type === 'hello') return Promise.resolve({ ok: true, v: 1, features: app.features });
          if (String(message.type).startsWith('widget.')) return Promise.resolve(app.widget(message));
          return Promise.resolve({ ok: true });
        },
      },
    },
  };
  return app;
}

const widgets = (app: App): Message[] => app.sent.filter((m) => String(m.type).startsWith('widget.'));
/** widget.set 記 state，其他記 type。 */
const log = (app: App): string[] => widgets(app).map((m) => String(m.state ?? m.type).replace('widget.', ''));

function result(extra: Record<string, unknown> = {}, rest: Record<string, unknown> = {}): NextActivityResult {
  return {
    event: { id: 'ce_1', title: '夜跑', location: '公園', date: '2099/06/06 19:00~21:00', ...extra },
    registration: { status: 'confirmed' },
    managedRole: '',
    ...rest,
  } as NextActivityResult;
}

async function load(settled: () => boolean = () => true) {
  const events = await import('@/core/events');
  const bridge = await import('./bridge');
  const writer = await import('@/features/home/data/next-activity-snapshot-write');
  const watchers = new Set<() => void>();
  bridge.installIosApp({
    settled,
    watch: (cb) => { watchers.add(cb); return () => { watchers.delete(cb); }; },
  });
  return {
    writer,
    login: (uid: string | null) => { auth.uid = uid; events.emit('auth:changed', { uid }); },
    notifyGate: () => { for (const cb of watchers) cb(); },
    cancel: (eventId = 'ce_1', userId = 'U1') => events.emit('registration:cancelled', { eventId, userId }),
    signup: (eventId = 'ce_2', userId = 'U1') => events.emit('registration:created', { eventId, userId }),
  };
}

/** 動態載入＋回覆都是非同步；讓它們跑完。 */
const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(50); };
const debounce = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(2100); };

async function signedIn(options: Partial<App> = {}) {
  const app = installChannel(options);
  const env = await load();
  env.login('U1');
  await settle();
  app.sent.length = 0;
  const give = async (value: NextActivityResult, uid = 'U1') => {
    env.writer.writeNextActivitySnapshot(uid, value);
    await settle();
  };
  return { app, env, give };
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ now: Date.parse('2099-06-01T12:00:00+08:00') });
  auth.uid = undefined;
  localStorage.clear();
  localStorage.setItem('fcb:signed-in', '1');
  read.resolve.mockReset().mockResolvedValue(result({ id: 'ce_2' }));
  read.incomplete.mockReset().mockReturnValue(false);
  // 延後檔先載好，假時鐘下的動態載入才穩定
  await import('./widget');
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as unknown as { webkit?: unknown }).webkit;
  delete (window as unknown as { fcbIosApp?: unknown }).fcbIosApp;
});

describe('沒有小工具功能', () => {
  it('App 沒回報 widget：完全不送、不讀', async () => {
    const { app, env, give } = await signedIn({ features: ['account'] });
    await give(result());
    env.writer.removeNextActivitySnapshot('U1');
    env.signup();
    env.cancel();
    await debounce();
    expect(widgets(app)).toEqual([]);
    expect(read.resolve).not.toHaveBeenCalled();
  });
});

describe('首頁交來的資料', () => {
  it('只送白名單欄位', async () => {
    const { app, give } = await signedIn();
    await give(result({
      image: 'https://cdn.example/c.jpg', fee: 200, participants: ['甲'], token: 'x', creatorUid: 'U9',
    }));
    expect(widgets(app)).toStrictEqual([{
      v: 1, type: 'widget.set', uid: 'U1', state: 'event', savedAt: expect.any(Number),
      event: {
        id: 'ce_1', title: '夜跑', location: '公園',
        startMs: Date.parse('2099-06-06T19:00:00+08:00'), endMs: Date.parse('2099-06-06T21:00:00+08:00'),
        status: 'confirmed',
      },
    }]);
  });

  it.each([
    [{ registration: { status: 'waitlisted' } }, 'waitlisted'],
    [{ managedRole: 'owner', registration: { managedRole: 'owner' } }, 'owner'],
    [{ managedRole: 'delegate', registration: null }, 'delegate'],
  ])('%j → %s', async (rest, status) => {
    const { app, give } = await signedIn();
    await give(result({}, rest));
    expect(widgets(app)[0]?.event).toMatchObject({ status });
  });

  it('沒有結束時間就不帶 endMs；跨午夜算隔天', async () => {
    const { app, give } = await signedIn();
    await give(result({ date: '2099/06/06 19:00' }));
    await give(result({ date: '2099/06/06 23:00~01:00' }));
    expect(widgets(app)[0]?.event).not.toHaveProperty('endMs');
    expect(widgets(app)[1]?.event).toMatchObject({ endMs: Date.parse('2099-06-07T01:00:00+08:00') });
  });

  it('標題與地點各 100 字；沒有地點帶空字串；標題空白用預設字', async () => {
    const { app, give } = await signedIn();
    await give(result({ title: 'a'.repeat(99) + '🏸', location: 'b'.repeat(300) }));
    await give(result({ title: ' \u0007\u200B', location: undefined }));
    expect(widgets(app)[0]?.event).toMatchObject({ title: 'a'.repeat(99), location: 'b'.repeat(100) });
    expect(widgets(app)[1]?.event).toMatchObject({ title: '未命名活動', location: '' });
  });

  it.each([{ id: 'a/b' }, { date: '2099/06/06' }, { date: undefined }])('送不出去的活動（%j）不送', async (extra) => {
    const { app, give } = await signedIn();
    await give(result(extra));
    expect(widgets(app)).toEqual([]);
  });

  it('確定沒有活動才送 none', async () => {
    const { app, env } = await signedIn();
    env.writer.removeNextActivitySnapshot();
    env.writer.removeNextActivitySnapshotOfOthers('U1');
    await settle();
    expect(widgets(app)).toEqual([]);
    env.writer.removeNextActivitySnapshot('U1');
    await settle();
    expect(widgets(app)).toStrictEqual([
      { v: 1, type: 'widget.set', uid: 'U1', state: 'none', savedAt: expect.any(Number) },
    ]);
  });

  it('讀取有失敗時不送「沒有活動」', async () => {
    read.incomplete.mockReturnValue(true);
    const { app, env } = await signedIn();
    env.writer.removeNextActivitySnapshot('U1');
    await settle();
    expect(widgets(app)).toEqual([]);
  });

  it('App 拒絕或丟錯都安靜略過', async () => {
    const { app, env, give } = await signedIn({ widget: () => ({ ok: false, reason: 'unavailable' }) });
    await give(result());
    env.cancel();
    env.signup();
    await debounce();
    app.widget = () => Promise.reject(new Error('x'));
    await give(result());
    env.cancel();
    await debounce();
    expect(read.resolve).not.toHaveBeenCalled();
  });
});

describe('帳號與同意', () => {
  it('沒同意不送、不讀；account.set 收到 ok 後才補送', async () => {
    let ok = false;
    const app = installChannel();
    const env = await load(() => ok);
    env.login('U1');
    await settle();
    env.writer.writeNextActivitySnapshot('U1', result());
    env.signup();
    env.cancel('ce_9');
    await debounce();
    expect(widgets(app)).toEqual([]);
    expect(read.resolve).not.toHaveBeenCalled();
    ok = true;
    env.notifyGate();
    await settle();
    expect(app.sent.map((m) => m.type).filter((t) => t !== 'hello')).toEqual(['account.set', 'widget.set']);
  });

  it('等同意期間取消的活動，之後不補送', async () => {
    let ok = false;
    const app = installChannel();
    const env = await load(() => ok);
    env.login('U1');
    await settle();
    env.writer.writeNextActivitySnapshot('U1', result());
    await settle();
    env.cancel('ce_1');
    ok = true;
    env.notifyGate();
    await settle();
    expect(widgets(app)).toEqual([]);
  });

  it.each([['換帳號', 'U2'], ['登出', null]])('帳號確定前%s：舊資料不送', async (_name, next) => {
    let ok = false;
    const app = installChannel();
    const env = await load(() => ok);
    env.login('U1');
    await settle();
    env.writer.writeNextActivitySnapshot('U1', result());
    await settle();
    env.login(next);
    ok = true;
    env.notifyGate();
    await settle();
    expect(widgets(app)).toEqual([]);
  });

  it('不是目前帳號的資料不送', async () => {
    const { app, env, give } = await signedIn();
    await give(result(), 'U9');
    env.writer.removeNextActivitySnapshot('U9');
    await settle();
    expect(widgets(app)).toEqual([]);
  });

  it('晚到的別人資料不蓋掉等待中的本人資料', async () => {
    let ok = false;
    const app = installChannel();
    const env = await load(() => ok);
    env.login('U1');
    await settle();
    env.writer.writeNextActivitySnapshot('U1', result());
    await settle();
    env.writer.writeNextActivitySnapshot('U9', result({ id: 'ce_9' }));
    await settle();
    ok = true;
    env.notifyGate();
    await settle();
    expect(widgets(app).map((m) => m.uid)).toEqual(['U1']);
  });

  it('account.set 之後同意狀態變回未定：不送、不讀', async () => {
    let ok = true;
    const app = installChannel();
    const env = await load(() => ok);
    env.login('U1');
    await settle();
    ok = false;
    env.writer.writeNextActivitySnapshot('U1', result());
    env.signup();
    env.cancel();
    await debounce();
    expect(widgets(app)).toEqual([]);
    expect(read.resolve).not.toHaveBeenCalled();
  });

  it.each([['換帳號', 'U2'], ['登出', null]])('等待合併時%s：不讀、不送', async (_name, next) => {
    const { app, env } = await signedIn();
    env.signup();
    await settle();
    env.login(next);
    await debounce();
    expect(read.resolve).not.toHaveBeenCalled();
    expect(log(app)).not.toContain('event');
  });

  it.each([['換帳號', 'U2'], ['登出', null]])('讀取途中%s：結果丟掉', async (_name, next) => {
    let done!: (value: unknown) => void;
    read.resolve.mockReturnValue(new Promise((resolve) => { done = resolve; }));
    const { app, env } = await signedIn();
    env.signup();
    await debounce();
    expect(read.resolve).toHaveBeenCalledOnce();
    env.login(next);
    await settle();
    done(result({ id: 'ce_2' }));
    await settle();
    expect(log(app)).not.toContain('event');
  });
});

describe('報名與取消後', () => {
  it('取消：立刻 widget.clear，2 秒後重讀', async () => {
    const { app, env } = await signedIn();
    env.cancel('ce_1');
    await settle();
    expect(widgets(app)).toStrictEqual([{ v: 1, type: 'widget.clear', uid: 'U1', eventId: 'ce_1' }]);
    expect(read.resolve).not.toHaveBeenCalled();
    await debounce();
    expect(log(app)).toEqual(['clear', 'event']);
    expect(widgets(app)[1]?.event).toMatchObject({ id: 'ce_2' });
    expect(read.resolve).toHaveBeenCalledWith({}, 'U1');
  });

  it('報名：先問 widget.status 再重讀', async () => {
    const { app, env } = await signedIn();
    env.signup();
    await debounce();
    expect(log(app)).toEqual(['status', 'event']);
    expect(widgets(app)[0]).toStrictEqual({ v: 1, type: 'widget.status' });
  });

  it('沒放小工具：不多讀；取消照樣送 clear', async () => {
    const { app, env } = await signedIn({ installed: false });
    env.signup();
    env.cancel('ce_1');
    await debounce();
    expect(log(app)).toEqual(['status', 'clear']);
    expect(read.resolve).not.toHaveBeenCalled();
  });

  it('2 秒內多次只讀一次', async () => {
    const { env } = await signedIn();
    env.signup('ce_2');
    await vi.advanceTimersByTimeAsync(1500);
    env.signup('ce_3');
    await vi.advanceTimersByTimeAsync(1500);
    expect(read.resolve).not.toHaveBeenCalled();
    env.cancel('ce_3');
    await debounce();
    await debounce();
    expect(read.resolve).toHaveBeenCalledOnce();
  });

  it('重讀丟錯：只清掉，不說沒有活動', async () => {
    read.resolve.mockRejectedValue(new Error('offline'));
    const { app, env } = await signedIn();
    env.cancel('ce_1');
    await debounce();
    expect(log(app)).toEqual(['clear']);
  });

  it('重讀有部分失敗且查無：不送 none', async () => {
    read.resolve.mockResolvedValue(null);
    read.incomplete.mockReturnValue(true);
    const { app, env } = await signedIn();
    env.cancel('ce_1');
    await debounce();
    expect(log(app)).toEqual(['clear']);
  });

  it('不完整的讀取又帶回已取消那場：不送（首頁交來的也一樣）', async () => {
    read.resolve.mockResolvedValue(result());
    read.incomplete.mockReturnValue(true);
    const { app, env, give } = await signedIn();
    env.cancel('ce_1');
    await debounce();
    await give(result());
    expect(log(app)).toEqual(['clear']);
  });

  it('完整的讀取仍有那場（例如只取消夥伴）：照送', async () => {
    read.resolve.mockResolvedValue(result());
    const { app, env } = await signedIn();
    env.cancel('ce_1');
    await debounce();
    expect(log(app)).toEqual(['clear', 'event']);
  });

  it('重讀確定沒有：送 none', async () => {
    read.resolve.mockResolvedValue(null);
    const { app, env } = await signedIn();
    env.cancel('ce_1');
    await debounce();
    expect(log(app)).toEqual(['clear', 'none']);
  });

  it('別人的事件不理', async () => {
    const { app, env } = await signedIn();
    env.cancel('ce_1', 'U9');
    env.signup('ce_2', 'U9');
    await debounce();
    expect(widgets(app)).toEqual([]);
    expect(read.resolve).not.toHaveBeenCalled();
  });
});

describe('非 iOS App', () => {
  it('寫快照不載入小工具模組', async () => {
    const loaded = vi.fn();
    vi.resetModules();
    vi.doMock('./widget', () => { loaded(); return {}; });
    const writer = await import('@/features/home/data/next-activity-snapshot-write');
    writer.writeNextActivitySnapshot('U1', result());
    writer.removeNextActivitySnapshot('U1');
    await settle();
    expect(loaded).not.toHaveBeenCalled();
    vi.doUnmock('./widget');
  });
});
