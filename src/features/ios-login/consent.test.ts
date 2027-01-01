import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 同意狀態：本機記錄、查詢、同意、撤回、換帳號與晚到的回覆。
const h = vi.hoisted(() => ({ call: vi.fn(), current: null as { uid: string } | null }));
vi.mock('@/data/callables', () => ({ callFn: h.call }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ auth: { currentUser: h.current } }) }));

const A = `U${'a'.repeat(32)}`;
const B = `U${'b'.repeat(32)}`;
const KEY = 'toosterx:auth:ios-consent';
const yes = { accepted: true, currentVersion: 'ios-1', latestVersion: 'ios-2', latestAccepted: true, latestDeferred: false };
const no = { accepted: false, currentVersion: 'ios-1' };
const serverError = (message: string, code = 'functions/failed-precondition') => Object.assign(new Error(message), { code });

let c: typeof import('./consent');
let events: typeof import('@/core/events');
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown;
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const login = async (uid: string | null) => {
  h.current = uid === null ? null : { uid };
  c.setIosConsentAccount(uid);
  await flush();
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  h.current = null;
  h.call.mockReset().mockResolvedValue(no);
  c = await import('./consent');
  events = await import('@/core/events');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('查詢', () => {
  it('沒登入：不呼叫', async () => {
    await login(null);
    expect(h.call).not.toHaveBeenCalled();
    expect(c.confirmedIosConsentUid()).toBeNull();
  });
  it('已同意：記到本機，下次不再問', async () => {
    h.call.mockResolvedValue(yes);
    await login(A);
    expect(h.call).toHaveBeenCalledWith('iosAppConsent', { action: 'status' }, expect.anything());
    expect(c.confirmedIosConsentUid()).toBe(A);
    expect(stored()).toEqual({ uid: A, version: 'ios-2' });
    await login(null);
    h.call.mockClear();
    await login(A);
    expect(h.call).not.toHaveBeenCalled();
    expect(c.confirmedIosConsentUid()).toBe(A);
  });
  it('沒同意：required，不寫本機', async () => {
    await login(A);
    expect(c.getIosConsentStatus()).toBe('required');
    expect(c.confirmedIosConsentUid()).toBeNull();
    expect(stored()).toBeNull();
  });
  it.each([
    ['別人的記錄', { uid: B, version: 'ios-2' }],
    ['舊版本的記錄', { uid: A, version: 'ios-1' }],
    ['壞掉的記錄', 'x'],
  ])('%s：不採用，照樣查', async (_label, value) => {
    localStorage.setItem(KEY, typeof value === 'string' ? value : JSON.stringify(value));
    await login(A);
    expect(h.call).toHaveBeenCalledTimes(1);
    expect(c.confirmedIosConsentUid()).toBeNull();
  });
  it.each([
    ['斷網', serverError('internal', 'functions/internal')],
    ['後端暫時失敗', serverError('TRY_LATER', 'functions/unavailable')],
    ['回覆格式不對', null],
  ])('%s：未確定，不當成已同意；之後可再問', async (_label, error) => {
    if (error) h.call.mockRejectedValueOnce(error);
    else h.call.mockResolvedValueOnce({});
    await login(A);
    expect(c.getIosConsentStatus()).toBe('unknown');
    expect(c.confirmedIosConsentUid()).toBeNull();
    expect(stored()).toBeNull();
    h.call.mockResolvedValue(yes);
    c.retryIosConsent();
    await flush();
    expect(c.confirmedIosConsentUid()).toBe(A);
  });
  it('超過時間沒回覆：未確定', async () => {
    vi.useFakeTimers();
    h.call.mockReturnValue(new Promise(() => undefined));
    h.current = { uid: A };
    c.setIosConsentAccount(A);
    await vi.advanceTimersByTimeAsync(c.IOS_CONSENT_TIMEOUT_MS);
    expect(c.getIosConsentStatus()).toBe('unknown');
  });
  it('登入者和要查的人不同：不送出', async () => {
    h.current = { uid: B };
    c.setIosConsentAccount(A);
    await flush();
    expect(h.call).not.toHaveBeenCalled();
    expect(c.confirmedIosConsentUid()).toBeNull();
  });
});

describe('換帳號與晚到的回覆', () => {
  it('甲的回覆晚到，不套到乙，也不寫本機', { repeats: 9 }, async () => {
    const first = deferred<typeof yes>();
    const second = deferred<typeof no>();
    h.call.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await login(A);
    await login(B);
    first.resolve(yes);
    await flush();
    expect(c.confirmedIosConsentUid()).toBeNull();
    expect(stored()).toBeNull();
    second.resolve(no);
    await flush();
    expect(c.getIosConsentStatus()).toBe('required');
  });
  it('同一人登出又登入：上一次的回覆晚到不採用', { repeats: 9 }, async () => {
    const old = deferred<typeof yes>();
    h.call.mockReturnValueOnce(old.promise).mockResolvedValueOnce(no);
    await login(A);
    await login(null);
    await login(A);
    old.resolve(yes);
    await flush();
    expect(c.getIosConsentStatus()).toBe('required');
    expect(stored()).toBeNull();
  });
  it('送出後換了人（畫面還沒跟上）：回覆丟掉', { repeats: 9 }, async () => {
    const reply = deferred<typeof yes>();
    h.call.mockReturnValueOnce(reply.promise);
    await login(A);
    h.current = { uid: B };
    reply.resolve(yes);
    await flush();
    expect(c.confirmedIosConsentUid()).toBeNull();
    expect(stored()).toBeNull();
  });
  it('登出事件一到就收回已同意', async () => {
    h.call.mockResolvedValue(yes);
    await login(A);
    const seen = vi.fn(() => c.confirmedIosConsentUid());
    c.subscribeIosConsent(seen);
    events.emit('auth:changed', { uid: null });
    expect(seen).toHaveReturnedWith(null);
    expect(c.confirmedIosConsentUid()).toBeNull();
  });
  it('按了同意後換帳號：套用函式沒有作用', { repeats: 9 }, async () => {
    await login(A);
    h.call.mockResolvedValueOnce(yes);
    const apply = await c.acceptIosConsent();
    h.call.mockReturnValue(new Promise(() => undefined));
    await login(B);
    apply();
    expect(c.confirmedIosConsentUid()).toBeNull();
    expect(stored()).toBeNull();
  });
});

describe('同意與撤回', () => {
  it('同意：帶版本；套用後才算已同意', async () => {
    await login(A);
    h.call.mockResolvedValueOnce(yes);
    const apply = await c.acceptIosConsent();
    expect(h.call).toHaveBeenLastCalledWith('iosAppConsent', { action: 'accept', version: 'ios-2' }, expect.anything());
    expect(c.confirmedIosConsentUid()).toBeNull();
    apply();
    expect(c.confirmedIosConsentUid()).toBe(A);
    expect(stored()).toEqual({ uid: A, version: 'ios-2' });
  });
  it.each([
    ['TRY_LATER', 'later'],
    ['RATE_LIMITED', 'limit'],
    ['ACCOUNT_NOT_ELIGIBLE', 'account'],
    ['APP_CONSENT_REQUIRED', 'version'],
    ['UNAUTHENTICATED', 'auth'],
    ['internal', 'network'],
    ['INVALID_REQUEST', 'other'],
  ])('同意失敗 %s → %s，仍未同意，錯誤不含代號', async (message, kind) => {
    await login(A);
    h.call.mockRejectedValueOnce(serverError(message, message === 'internal' ? 'functions/internal' : 'functions/failed-precondition'));
    const error = await c.acceptIosConsent().then(() => null, (err: unknown) => err as Error & { kind: string });
    expect(error?.kind).toBe(kind);
    expect(`${error?.message}${error?.stack}`).not.toContain(A);
    expect(c.getIosConsentStatus()).toBe('required');
    expect(stored()).toBeNull();
  });
  it('後端要的版本比這一頁新：算版本過期', async () => {
    await login(A);
    h.call.mockResolvedValueOnce({ accepted: false, currentVersion: 'ios-2' });
    await expect(c.acceptIosConsent()).rejects.toMatchObject({ kind: 'version' });
  });
  it('撤回成功：清本機、不再算已同意', async () => {
    h.call.mockResolvedValue(yes);
    await login(A);
    h.call.mockResolvedValueOnce(no);
    await c.withdrawIosConsent();
    expect(h.call).toHaveBeenLastCalledWith('iosAppConsent', { action: 'withdraw' }, expect.anything());
    expect(c.confirmedIosConsentUid()).toBeNull();
    expect(stored()).toBeNull();
  });
  it('撤回失敗：維持原狀', async () => {
    h.call.mockResolvedValue(yes);
    await login(A);
    h.call.mockRejectedValueOnce(serverError('TRY_LATER'));
    await expect(c.withdrawIosConsent()).rejects.toMatchObject({ kind: 'later' });
    expect(c.confirmedIosConsentUid()).toBe(A);
    expect(stored()).not.toBeNull();
  });
});

describe('新版說明', () => {
  const old = { accepted: true, currentVersion: 'ios-1', latestVersion: 'ios-2', latestAccepted: false, latestDeferred: false, latestAsk: 'pm' };
  it('只同意舊版：照樣算已同意，但還要問新版，也不寫本機記錄', async () => {
    h.call.mockResolvedValue(old);
    await login(A);
    expect(c.confirmedIosConsentUid()).toBe(A);
    expect(c.getIosConsentLatest()).toBe('no');
    expect(stored()).toBeNull();
  });
  it('選過先不要：不再主動問', async () => {
    h.call.mockResolvedValue({ ...old, latestDeferred: true });
    await login(A);
    expect(c.getIosConsentLatest()).toBe('later');
  });
  it('後端還是舊的（沒有新版欄位）：不問', async () => {
    h.call.mockResolvedValue({ accepted: true, currentVersion: 'ios-1' });
    await login(A);
    expect(c.confirmedIosConsentUid()).toBe(A);
    expect(c.getIosConsentLatest()).toBe('yes');
    expect(stored()).toBeNull();
  });
  it.each(['off', undefined, 'other'])('站內信推播還沒開（%s）：不問', async (latestAsk) => {
    h.call.mockResolvedValue({ ...old, latestAsk });
    await login(A);
    expect(c.confirmedIosConsentUid()).toBe(A);
    expect(c.getIosConsentLatest()).toBe('yes');
    expect(stored()).toBeNull();
  });
  it.each([['inbox', false], ['pm', true]])('私訊推播開了才提私訊 %s', async (latestAsk, chats) => {
    h.call.mockResolvedValue({ ...old, latestAsk });
    await login(A);
    expect([c.getIosConsentLatest(), c.isIosLatestWithChats()]).toEqual(['no', chats]);
  });
  it('先不要：記在帳號上一次，不影響登入；存不到也不報錯', async () => {
    h.call.mockResolvedValue(old);
    await login(A);
    h.call.mockClear();
    h.call.mockRejectedValueOnce(serverError('TRY_LATER'));
    await c.deferIosLatest();
    expect(h.call).toHaveBeenCalledWith('iosAppConsent', { action: 'later', version: 'ios-2' }, expect.anything());
    expect(c.getIosConsentLatest()).toBe('later');
    expect(c.confirmedIosConsentUid()).toBe(A);
    c.askIosLatest();
    await c.deferIosLatest();
    expect(c.isIosLatestAsking()).toBe(false);
    expect(h.call).toHaveBeenCalledTimes(1);
  });
  it('同意後不再問；換帳號不留給下一位', async () => {
    h.call.mockResolvedValue(old);
    await login(A);
    c.askIosLatest();
    (await c.acceptIosConsent())();
    expect([c.getIosConsentLatest(), c.isIosLatestAsking()]).toEqual(['yes', false]);
    c.askIosLatest();
    await login(B);
    expect([c.getIosConsentLatest(), c.isIosLatestAsking()]).toEqual(['no', false]);
  });
});
