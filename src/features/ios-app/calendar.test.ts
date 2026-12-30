import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareEvent } from '@/features/events/data/event-share-builders';

const auth = vi.hoisted(() => ({ uid: 'U1' as string | null | undefined }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => auth.uid }));
const confirm = vi.hoisted(() => ({ ask: vi.fn<(message: string, options?: unknown) => Promise<boolean>>() }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: confirm.ask }));

type Message = Record<string, unknown>;

interface App {
  sent: Message[];
  replies: unknown[];
}

/** 假的 App：hello 回 features；calendar.add 依序取 replies。 */
function installChannel(features: string[] = ['account', 'calendar'], replies: unknown[] = []): App {
  const app: App = { sent: [], replies };
  (window as unknown as { webkit?: unknown }).webkit = {
    messageHandlers: {
      toosterxApp: {
        postMessage: (message: Message) => {
          if (message.type === 'hello') return Promise.resolve({ ok: true, v: 1, features });
          app.sent.push(message);
          const next = app.replies.length ? app.replies.shift() : { ok: true, result: 'saved' };
          if (next instanceof Error) return Promise.reject(next);
          return next instanceof Promise ? next : Promise.resolve(next);
        },
      },
    },
  };
  return app;
}

const EVENT: ShareEvent = {
  id: 'ce_1', title: '週六大安羽球雙打', location: '大安運動中心 4 樓',
  date: '2099/06/06 19:00~21:00', fee: 200, feeEnabled: true,
};
const DISCLAIMER = '時間地點可能異動，以活動頁為準';
const at = (iso: string): number => Date.parse(iso);

async function load() {
  const events = await import('@/core/events');
  const calendar = await import('@/features/events/data/event-calendar');
  const controller = new AbortController();
  const toasts: string[] = [];
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  return {
    open,
    toasts,
    controller,
    login: (uid: string | null) => { auth.uid = uid; events.emit('auth:changed', { uid }); },
    add: (event: ShareEvent = EVENT, waitlisted?: boolean) => calendar.addEventToCalendar(event, {
      signal: controller.signal, showToast: (message) => toasts.push(message), waitlisted,
    }),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetModules();
  auth.uid = 'U1';
  confirm.ask.mockReset().mockResolvedValue(true);
  history.replaceState(null, '', '/events/ce_1');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as unknown as { webkit?: unknown }).webkit;
});

describe('沒有原生行事曆', () => {
  it('非 App：同一個呼叫堆疊內就開 Google 行事曆', async () => {
    const env = await load();
    const pending = env.add();
    // 不能先 await，否則瀏覽器擋彈窗
    expect(env.open).toHaveBeenCalledOnce();
    await pending;
    expect(String(env.open.mock.calls[0]?.[0])).toContain('calendar.google.com');
    expect(env.toasts).toEqual(['正在開啟 Google 行事曆…']);
  });

  it('App 沒回報 calendar：開 Google 行事曆，不送 calendar.add', async () => {
    const app = installChannel(['account', 'scan']);
    const env = await load();
    await env.add();
    expect(app.sent).toEqual([]);
    expect(env.open).toHaveBeenCalledOnce();
  });

  it('活動代號 App 不收：改開 Google 行事曆', async () => {
    const app = installChannel();
    const env = await load();
    await env.add({ ...EVENT, id: 'a/b' });
    expect(app.sent).toEqual([]);
    expect(env.open).toHaveBeenCalledOnce();
  });
});

describe('送給 App 的內容', () => {
  it('欄位與備註順序', async () => {
    const app = installChannel();
    const env = await load();
    await env.add({ ...EVENT, notes: '請帶球拍', type: 'play', max: 12, current: 10 }, true);
    expect(app.sent).toEqual([{
      v: 1, type: 'calendar.add', eventId: 'ce_1', title: '週六大安羽球雙打', location: '大安運動中心 4 樓',
      startMs: at('2099-06-06T19:00:00+08:00'), endMs: at('2099-06-06T21:00:00+08:00'),
      notes: `加入時為候補\n費用：NT$200\n請帶球拍\n${DISCLAIMER}`,
    }]);
    expect(env.open).not.toHaveBeenCalled();
    expect(env.toasts).toEqual(['已加入行事曆']);
  });

  it('免費、沒注意事項、沒地點：location 與 notes 仍帶', async () => {
    const app = installChannel();
    const env = await load();
    await env.add({ id: 'ce_1', title: 't', date: '2099/06/06 19:00', fee: 100, feeEnabled: false });
    expect(app.sent[0]).toMatchObject({ location: '', notes: DISCLAIMER });
    expect(app.sent[0]?.endMs).toBe(at('2099-06-06T21:00:00+08:00'));
  });

  it.each([
    ['跨午夜算隔天', '2099/06/06 23:00~01:00', '2099-06-07T01:00:00+08:00'],
    ['結束等於開始改兩小時', '2099/06/06 19:00~19:00', '2099-06-06T21:00:00+08:00'],
  ])('%s', async (_name, date, end) => {
    const app = installChannel();
    const env = await load();
    await env.add({ ...EVENT, date });
    expect(app.sent[0]?.endMs).toBe(at(end));
  });

  it.each(['', '   ', '\u200B\u0085'])('標題空白（%j）用預設字，App 不會拒絕', async (title) => {
    const app = installChannel();
    const env = await load();
    await env.add({ ...EVENT, title });
    expect(app.sent[0]?.title).toBe('未命名活動');
  });

  it('超過上限截短，不切壞 emoji，備註保留最後一行', async () => {
    const app = installChannel();
    const env = await load();
    const family = '👨‍👩‍👧‍👦';
    await env.add({
      ...EVENT,
      title: 'a'.repeat(195) + family,
      location: 'b'.repeat(199) + '🏸',
      notes: '🏸'.repeat(2000),
    }, true);
    const sent = app.sent[0] as { title: string; location: string; notes: string };
    expect(sent.title).toBe('a'.repeat(195));
    expect(sent.location).toBe('b'.repeat(199));
    expect(sent.notes.length).toBeLessThanOrEqual(2000);
    expect(sent.notes.length).toBeGreaterThan(1990);
    expect(sent.notes.startsWith('加入時為候補\n費用：NT$200\n🏸')).toBe(true);
    expect(sent.notes.endsWith(`🏸\n${DISCLAIMER}`)).toBe(true);
    expect(sent.notes).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

describe('App 的回覆', () => {
  it('canceled 不提示', async () => {
    installChannel(['calendar'], [{ ok: true, result: 'canceled' }]);
    const env = await load();
    await env.add();
    expect(env.toasts).toEqual([]);
    expect(env.open).not.toHaveBeenCalled();
    expect(confirm.ask).not.toHaveBeenCalled();
  });

  it.each([
    [{ ok: false, reason: 'failed' }, '無法開啟行事曆，請稍後再試'],
    [{ ok: false, reason: 'bad-request' }, '無法開啟行事曆，請稍後再試'],
    [{ ok: false, reason: 'busy' }, '目前有其他畫面開啟中'],
    [{ ok: false, reason: 'not-allowed' }, '目前無法加入行事曆'],
    [new Error('raw native error'), '無法開啟行事曆，請稍後再試'],
    [{ ok: true, result: 'surprise' }, '無法開啟行事曆，請稍後再試'],
  ])('%s 用固定文字', async (reply, text) => {
    installChannel(['calendar'], [reply]);
    const env = await load();
    await env.add();
    expect(env.toasts).toEqual([text]);
    expect(env.open).not.toHaveBeenCalled();
  });

  it.each([
    ['time-changed', '活動時間已改\n行事曆裡的舊行程不會自動更新，\n請自行刪除', '加入新時間'],
    ['already-added', '這場已加入行事曆', '再加一次'],
  ])('%s：同意才帶 confirmed 重送', async (result, message, okText) => {
    const app = installChannel(['calendar'], [{ ok: true, result }]);
    const env = await load();
    await env.add();
    expect(confirm.ask).toHaveBeenCalledWith(message, { okText, danger: false });
    expect(app.sent).toHaveLength(2);
    expect(app.sent[0]).not.toHaveProperty('confirmed');
    expect(app.sent[1]).toEqual({ ...app.sent[0], confirmed: true });
    expect(env.toasts).toEqual(['已加入行事曆']);
  });

  it.each(['time-changed', 'already-added'])('%s：按取消不重送', async (result) => {
    confirm.ask.mockResolvedValue(false);
    const app = installChannel(['calendar'], [{ ok: true, result }]);
    const env = await load();
    await env.add();
    expect(app.sent).toHaveLength(1);
    expect(env.toasts).toEqual([]);
  });

  it('使用者停很久也不逾時；期間再按不重送', async () => {
    const reply = deferred<unknown>();
    const app = installChannel(['calendar'], [reply.promise]);
    const env = await load();
    await import('./calendar');
    vi.useFakeTimers();
    const first = env.add();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    await env.add();
    expect(app.sent).toHaveLength(1);
    expect(env.toasts).toEqual([]);
    reply.resolve({ ok: true, result: 'saved' });
    await first;
    expect(env.toasts).toEqual(['已加入行事曆']);
  });
});

type Leave = (env: Awaited<ReturnType<typeof load>>) => void;

const LEAVES: [string, Leave][] = [
  ['換帳號', (env) => env.login('U2')],
  ['登出', (env) => env.login(null)],
  ['換頁', () => history.pushState(null, '', '/events/ce_2')],
  ['離開畫面', (env) => env.controller.abort()],
];

describe('晚到的回覆', () => {
  it.each(LEAVES)('%s後的回覆不提示、不重送', async (_name, leave) => {
    const reply = deferred<unknown>();
    const app = installChannel(['calendar'], [reply.promise]);
    const env = await load();
    const pending = env.add();
    await vi.waitFor(() => expect(app.sent).toHaveLength(1));
    leave(env);
    reply.resolve({ ok: true, result: 'time-changed' });
    await pending;
    expect(confirm.ask).not.toHaveBeenCalled();
    expect(env.toasts).toEqual([]);
    expect(app.sent).toHaveLength(1);
  });

  it.each(LEAVES)('提示開著時%s：按同意也不重送', async (_name, leave) => {
    const answer = deferred<boolean>();
    confirm.ask.mockReturnValue(answer.promise);
    const app = installChannel(['calendar'], [{ ok: true, result: 'already-added' }]);
    const env = await load();
    const pending = env.add();
    await vi.waitFor(() => expect(confirm.ask).toHaveBeenCalled());
    leave(env);
    answer.resolve(true);
    await pending;
    expect(app.sent).toHaveLength(1);
    expect(env.toasts).toEqual([]);
  });

  it('離開畫面後不等回覆，新畫面可以再按', async () => {
    const app = installChannel(['calendar'], [deferred<unknown>().promise]);
    const env = await load();
    const pending = env.add();
    await vi.waitFor(() => expect(app.sent).toHaveLength(1));
    env.controller.abort();
    await pending;
    const calendar = await import('@/features/events/data/event-calendar');
    await calendar.addEventToCalendar(EVENT, { signal: new AbortController().signal, showToast: () => undefined });
    expect(app.sent).toHaveLength(2);
  });
});
