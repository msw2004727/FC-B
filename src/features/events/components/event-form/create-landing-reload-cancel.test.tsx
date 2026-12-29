import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLanding, detectCreateLanding } from '@/core/create-landing';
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
  await open('/?a=1&fcbCreate=1767000000000&fcbAd=f01a', createMinimalViewer('u1'));
  expect(location.search).toBe('?a=1&fcbCreate=1767000000000&fcbAd=f01a');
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
  ['開頁時就是轉交', '/?fcbCreate=1767000000000&fcbAd=f01a&fcbHandoff=h', null],
  ['等待期間變成轉交', '/?fcbCreate=1767000000000&fcbAd=f01a', '/?fcbCreate=1767000000000&fcbAd=f01a&fcbHandoff=h'],
  ['轉交參數先被清掉', '/?fcbCreate=1767000000000&fcbAd=f01a&fcbHandoff=h', '/?fcbCreate=1767000000000&fcbAd=f01a'],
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
