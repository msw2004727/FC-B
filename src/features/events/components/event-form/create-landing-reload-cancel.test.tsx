import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLanding, detectCreateLanding, prepareReload } from '@/core/create-landing';
import { on } from '@/core/events';
import { createGuestViewer, createMinimalViewer, type ViewerView } from '@/features/profile/data/viewer';
import { useCreateEventEntry, type CreateEventEntry } from './use-create-event-entry';

// 接續程式下載失敗、守門安排整頁重載時，import() 會拿到空值；重載後來取消，要和載入失敗一樣收尾。
const mocks = vi.hoisted(() => ({ show: vi.fn(), wait: vi.fn<() => Promise<void>>() }));
vi.mock('./create-resume-loader', async (original) => {
  const real = await original<typeof import('./create-resume-loader')>();
  return { loadCreateResume: () => real.loadCreateResume(async () => undefined) };
});
vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.show } }));
vi.mock('@/core/chunk-reload', async (original) => ({
  ...(await original<typeof import('@/core/chunk-reload')>()),
  waitForChunkReloadCancelled: mocks.wait,
}));

const LOAD_FAIL = { message: '活動建立功能載入失敗，請稍後再試' };
let entry: CreateEventEntry;
let view: ReturnType<typeof render>;
let cancelReload: () => void;
let logins: unknown[] = [];
let off: () => void;
function Probe({ value }: { value: ViewerView }) {
  entry = useCreateEventEntry(value, { resume: true });
  return null;
}
/** 等到真的開始等重載（守門模組是動態取用，不能只等固定的時間）。 */
const waiting = async (): Promise<void> => {
  await act(async () => { await vi.waitFor(() => expect(mocks.wait).toHaveBeenCalled(), { timeout: 5000 }); });
};
async function open(url: string, value: ViewerView): Promise<void> {
  history.replaceState(null, '', url);
  detectCreateLanding();
  await act(async () => { view = render(<Probe value={value} />); });
  if (location.search) await waiting();
}
const creating = (): boolean => document.documentElement.hasAttribute('data-fcb-creating');

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
  vi.clearAllMocks();
  mocks.wait.mockImplementation(() => new Promise((ok) => { cancelReload = ok; }));
  logins = [];
  off = on('auth:login-request', (p) => { logins.push(p); });
});
afterEach(() => {
  cleanup();
  off();
  createLanding.here = createLanding.waiting = false;
  history.replaceState(null, '', '/');
});

it('專用網址：等重載時算開團中；重載取消就提示並結束', async () => {
  await open('/create-event?utm_source=x', createGuestViewer());
  expect(creating()).toBe(true);
  expect(mocks.show).not.toHaveBeenCalled();
  await act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); });
  expect(creating()).toBe(false);
  expect(createLanding.waiting).toBe(false);
  expect(mocks.show).toHaveBeenCalledWith(LOAD_FAIL);
  expect(location.search).toBe('?utm_source=x');
});

it('網址帶記號：等重載時記號留著；重載取消就連代號一起拿掉', async () => {
  await open('/?a=1&fcbCreate=1767000000000&fcbAd=m01a', createMinimalViewer('u1'));
  expect(location.search).toBe('?a=1&fcbCreate=1767000000000&fcbAd=m01a');
  await act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); });
  expect(location.search).toBe('?a=1');
  expect(mocks.show).toHaveBeenCalledWith(LOAD_FAIL);
});

it('等重載時已經換到別頁：不提示、不改網址，也不再算開團中', async () => {
  await open('/?fcbCreate=1767000000000', createMinimalViewer('u1'));
  history.replaceState(null, '', '/activities?fcbCreate=1767000000000');
  await act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); });
  expect(location.search).toBe('?fcbCreate=1767000000000');
  expect(mocks.show).not.toHaveBeenCalled();
  expect(creating()).toBe(false);
});

it.each([
  ['開頁時就是轉交', '/?fcbCreate=1767000000000&fcbAd=m01a&fcbHandoff=h', null],
  ['等待期間變成轉交', '/?fcbCreate=1767000000000&fcbAd=m01a', '/?fcbCreate=1767000000000&fcbAd=m01a&fcbHandoff=h'],
  ['轉交參數先被清掉', '/?fcbCreate=1767000000000&fcbAd=m01a&fcbHandoff=h', '/?fcbCreate=1767000000000&fcbAd=m01a'],
  ['包在 liff.state 裡', '/?fcbCreate=1767000000000&liff.state=%3FfcbHandoff%3Dh', null],
])('轉交頁（%s）：載入失敗也不動網址上的記號', async (_name, url, later) => {
  await open(url, createMinimalViewer('u1'));
  if (later) history.replaceState(null, '', later);
  await act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); });
  expect(location.pathname + location.search).toBe(later ?? url);
  expect(creating()).toBe(false);
  expect(mocks.show).not.toHaveBeenCalled();
});

it('開頁網址帶轉交、首頁出現前就從網址拿掉了：載入失敗也不動記號', async () => {
  const spy = vi.spyOn(performance, 'getEntriesByType')
    .mockReturnValue([{ name: `${location.origin}/?fcbCreate=1767000000000&fcbHandoff=h` }] as never);
  await open('/?fcbCreate=1767000000000', createMinimalViewer('u1'));
  await act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); });
  spy.mockRestore();
  expect(location.search).toBe('?fcbCreate=1767000000000');
  expect(mocks.show).not.toHaveBeenCalled();
});

it('等重載時離開頁面：取消後不提示、不改網址', async () => {
  await open('/?fcbCreate=1767000000000', createMinimalViewer('u1'));
  view.unmount();
  await act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); });
  expect(location.search).toBe('?fcbCreate=1767000000000');
  expect(mocks.show).not.toHaveBeenCalled();
});

it.each([
  ['訪客：改成一般登入', createGuestViewer(), [{}], 0],
  ['會員資料還沒好：提示載入失敗', { ...createMinimalViewer('u1'), authPending: true }, [], 1],
])('首頁按鈕，%s，而且等重載取消才做', async (_name, value, expected, toasts) => {
  await open('/', value);
  let result: boolean | undefined;
  await act(async () => { void entry.onClick().then((ok) => { result = ok; }); });
  await waiting();
  expect(entry.busy).toBe(true);
  expect(logins).toEqual([]);
  expect(mocks.show).not.toHaveBeenCalled();
  await act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); });
  expect(entry.busy).toBe(false);
  expect(result).toBe(false);
  expect(logins).toEqual(expected);
  expect(mocks.show).toHaveBeenCalledTimes(toasts);
});

describe('接續程式等不到而放棄：按「重新載入」仍接著開團', () => {
  const fresh = (): string => String(Date.now() - 60_000);
  const LOGIN = 'code=c1&state=s1&liffClientId=1';
  const giveUp = (): Promise<unknown> => act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); }) as Promise<unknown>;
  const reloadUrl = (): string => { prepareReload(); return location.pathname + location.search; };
  afterEach(() => { createLanding.url = ''; vi.restoreAllMocks(); });

  it('登入回來（65 秒缺檔那筆）：記號從網址拿掉，按下才還原，不帶登入代碼', async () => {
    const mark = fresh();
    await open(`/?fcbCreate=${mark}&fcbAd=m01a&${LOGIN}`, createMinimalViewer('u1'));
    await giveUp();
    expect(location.search).toBe(`?${LOGIN}`);
    expect(reloadUrl()).toBe('/create-event');
    expect(history.state).toMatchObject({ fcbAt: Number(mark), fcbAd: 'm01a', fcbStep: 1 });
  });

  it.each<[string, (mark: string) => string, ViewerView]>([
    ['確定是訪客、也不是登入回來', (mark) => `/?fcbCreate=${mark}`, createGuestViewer()],
    ['在 LINE 頁取消回來', (mark) => `/?fcbCreate=${mark}&error=access_denied&liffClientId=1`, createMinimalViewer('u1')],
    ['超過 10 分鐘', () => `/?fcbCreate=${Date.now() - 600_001}`, createMinimalViewer('u1')],
    ['未來的時間', () => `/?fcbCreate=${Date.now() + 60_000}`, createMinimalViewer('u1')],
  ])('%s：不保留', async (_name, url, value) => {
    await open(url(fresh()), value);
    await giveUp();
    expect(reloadUrl()).not.toContain('create-event');
  });

  it('記號已經用過（返回鍵帶回舊網址）：不保留', async () => {
    const mark = fresh();
    localStorage.setItem('fcb:create-used', JSON.stringify([mark]));
    await open(`/?fcbCreate=${mark}`, createMinimalViewer('u1'));
    await giveUp();
    localStorage.clear();
    expect(reloadUrl()).toBe('/');
  });

  it('等待期間使用者又按了一次：舊的作廢，提示只跳一次', async () => {
    await open(`/?fcbCreate=${fresh()}`, { ...createMinimalViewer('u1'), authPending: true });
    await act(async () => { void entry.onClick(); });
    const cancelFirst = cancelReload;
    await waiting();
    await act(async () => { cancelFirst(); cancelReload(); await new Promise((ok) => setTimeout(ok)); });
    await act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); });
    expect(mocks.show).toHaveBeenCalledTimes(1);
    expect(entry.busy).toBe(false);
    expect(reloadUrl()).toBe('/');
  });
});

it('首頁按鈕等重載時已經換到別頁（舊頁還掛著）：不提示、不要求登入，也不再轉圈', async () => {
  for (const value of [createGuestViewer(), { ...createMinimalViewer('u1'), authPending: true }]) {
    await open('/', value);
    await act(async () => { void entry.onClick(); });
    await waiting();
    history.replaceState(null, '', '/activities');
    await act(async () => { cancelReload(); await new Promise((ok) => setTimeout(ok)); });
    expect(mocks.show).not.toHaveBeenCalled();
    expect(logins).toEqual([]);
    expect(entry.busy).toBe(false);
    cleanup();
    mocks.wait.mockClear();
  }
});
