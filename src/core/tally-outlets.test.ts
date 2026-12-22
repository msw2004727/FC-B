// 三個伺服器動作出口包上使用次數統計後，正式呼叫仍剛好執行一次，結果與錯誤不變（顧問 §3.2069 必改 B）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TallyItem, TallySink } from './tally';

const h = vi.hoisted(() => ({
  callable: vi.fn<(name: string, data: unknown) => Promise<{ data: unknown }>>(),
  boot: vi.fn(),
}));
vi.mock('firebase/functions', () => ({
  getFunctions: () => ({}),
  httpsCallable: (_functions: unknown, name: string) => (data: unknown) => h.callable(name, data),
}));
vi.mock('@/data/firebase', async (original) => ({
  ...(await original<typeof import('@/data/firebase')>()),
  getFirebase: async () => ({ app: {}, functions: {}, db: {}, auth: {} }),
  shouldUseEmulator: () => false,
}));
vi.mock('@/features/competitions/data/cp-firebase', () => ({
  getCpFirebase: async () => ({ functions: {}, functionsAsia: {}, db: {} }),
}));
vi.mock('./tally-rt', () => ({ boot: h.boot }));

type State = '排隊中' | '佇列已滿' | '開關關閉' | '已接手' | '計數出錯';
const STATES: State[] = ['排隊中', '佇列已滿', '開關關閉', '已接手', '計數出錯'];
let got: TallyItem[] = [];

async function setup(state: State) {
  vi.resetModules();
  const tally = await import('./tally');
  if (state === '佇列已滿') for (let i = 0; i < 250; i += 1) tally.tally('visit');
  if (state === '開關關閉' || state === '已接手' || state === '計數出錯') {
    const sink: TallySink = {
      push: (item) => {
        if (state === '計數出錯') throw new Error('計數壞掉');
        got.push(item);
      },
    };
    h.boot.mockImplementation(async () => {
      if (state === '開關關閉') throw new Error('off');
      return sink;
    });
    vi.stubEnv('PROD', true);
    vi.stubGlobal('location', { hostname: 'toosterx.com', pathname: '/', search: '', href: 'https://toosterx.com/' });
    vi.useFakeTimers();
    // 只觸發這次註冊的 load 監聽；重載模組後，舊的監聽仍掛在同一個 window。
    const listen = vi.spyOn(window, 'addEventListener').mockImplementation(() => undefined);
    tally.startTally({ roleOf: () => null, firstRun: () => false });
    const onLoad = listen.mock.calls.find(([type]) => type === 'load')![1] as () => void;
    listen.mockRestore();
    onLoad();
    await vi.advanceTimersByTimeAsync(1_500);
    vi.useRealTimers();
    await vi.waitFor(() => expect(h.boot).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const [{ callFn }, cp, wp] = await Promise.all([
    import('@/data/callables'),
    import('@/features/competitions/data/cp-callables'),
    import('@/features/profile/web-push/wp-callables'),
  ]);
  return { callFn, cp, wp };
}

beforeEach(() => {
  got = [];
  h.callable.mockReset();
  h.boot.mockReset();
  vi.stubEnv('VITE_CALLABLE_MODE', 'live');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each(STATES)('統計狀態：%s', (state) => {
  it.each([
    ['registerForEvent', { eventId: 'e1' }],
    ['cancelRegistration', { eventId: 'e1' }],
  ] as const)('%s 成功：只呼叫一次、回傳同一個物件、請求原樣送出', async (name, req) => {
    const { callFn } = await setup(state);
    const data = { success: true };
    h.callable.mockResolvedValue({ data });
    await expect(callFn(name, req as never)).resolves.toBe(data);
    expect(h.callable.mock.calls).toEqual([[name, req]]);
    expect(h.callable.mock.calls[0]![1]).toBe(req);
  });

  it.each(['registerForEvent', 'cancelRegistration'] as const)('%s 失敗：只呼叫一次，錯誤代碼與訊息不變', async (name) => {
    const { callFn } = await setup(state);
    h.callable.mockRejectedValue(Object.assign(new Error('EVENT_ENDED'), { code: 'functions/failed-precondition' }));
    await expect(callFn(name, { eventId: 'e1' } as never)).rejects.toMatchObject({ name: 'CallableError', message: 'EVENT_ENDED' });
    expect(h.callable).toHaveBeenCalledTimes(1);
  });

  it('賽事與推播出口失敗：只呼叫一次，仍是各自的錯誤類別', async () => {
    const { cp, wp } = await setup(state);
    h.callable.mockRejectedValue(Object.assign(new Error('REG_CLOSED'), { code: 'functions/failed-precondition', details: { reason: 'REG_CLOSED' } }));
    await expect(cp.cpEntryConfirmRoster({ cid: 'c1', enId: 'x1' })).rejects.toBeInstanceOf(cp.CpCallError);
    expect(h.callable).toHaveBeenCalledTimes(1);
    await expect(wp.unregisterWebPushSubscription({ endpoint: 'https://push.example/s1' })).rejects.toBeInstanceOf(wp.WebPushCallError);
    expect(h.callable).toHaveBeenCalledTimes(2);
  });
});

it('已接手時三個出口都有記到，且不含請求內容', async () => {
  const { callFn, cp, wp } = await setup('已接手');
  h.callable.mockResolvedValue({ data: { ok: true, success: true } });
  await callFn('registerForEvent', { eventId: '不可外洩' } as never);
  await cp.cpEntryConfirmRoster({ cid: '不可外洩', enId: '不可外洩' });
  await wp.unregisterWebPushSubscription({ endpoint: '不可外洩' });
  expect(got.map((item) => item[2])).toEqual(['registerForEvent', 'cpEntry', 'unregisterWebPushSubscription']);
  expect(JSON.stringify(got)).not.toContain('不可外洩');
});
