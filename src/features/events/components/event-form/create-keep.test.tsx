import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLanding, detectCreateLanding, prepareReload } from '@/core/create-landing';
import { on } from '@/core/events';
import { _resetAutoLoginSuppressForTest, suppressAutoLoginThisPage } from '@/data/login-redirect';
import { createGuestViewer, createMinimalViewer, type ViewerView } from '@/features/profile/data/viewer';
import { _resetCreateResumeForTest } from './create-resume';
import { useCreateEventEntry, type CreateEventEntry } from './use-create-event-entry';

// 開團做到一半、程式檔等不到而放棄之後：只有使用者自己按「重新載入」才接著開團（顧問 2026-12-29）。
const mocks = vi.hoisted(() => ({ show: vi.fn(), tallied: [] as string[], loadForm: vi.fn() }));
vi.mock('@/core/tally', async (original) => ({
  ...(await original<typeof import('@/core/tally')>()),
  tally: (key: string) => { mocks.tallied.push(key); },
}));
vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.show } }));
vi.mock('./create-event-sheets-loader', () => ({
  getCreateEventSheets: () => ({}),
  loadCreateEventSheets: vi.fn(),
  scheduleCreateEventSheetsPrefetch: () => () => undefined,
}));
vi.mock('@/features/home/data/event-form-loader', () => ({ loadEventFormModal: mocks.loadForm }));
vi.mock('../../data/event-create-guard', () => ({ canCreateEvent: () => true }));
vi.mock('../../data/event-create-context', () => ({ createEventContextFromViewer: (v: ViewerView) => (v.uid ? {} : null) }));

const LOAD_FAIL = { message: '活動建立功能載入失敗，請稍後再試' };
const LOGIN = 'code=c1&state=s1&liffClientId=1';
const guest = createGuestViewer();
const full = (uid = 'u1'): ViewerView => ({
  ...createMinimalViewer(uid),
  permissionSources: { rolePermissions: null, userGrants: [], customRoles: [] },
});

let entry: CreateEventEntry;
let logins: unknown[] = [];
let off: () => void;
let view: ReturnType<typeof render>;
function Probe({ value }: { value: ViewerView }) {
  entry = useCreateEventEntry(value, { resume: true });
  return null;
}
async function tick(ms = 400): Promise<void> {
  for (let i = 0; i < 5; i += 1) await act(async () => { await vi.dynamicImportSettled(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function become(value: ViewerView): Promise<void> {
  await act(async () => { view.rerender(<Probe value={value} />); });
  await tick();
}
/** 新的一頁：記憶體全部歸零（本機儲存與歷史紀錄留著），照 main.tsx 開機。 */
async function boot(value: ViewerView): Promise<void> {
  cleanup();
  _resetCreateResumeForTest();
  _resetAutoLoginSuppressForTest();
  Object.assign(createLanding, { here: false, waiting: false, url: '', at: 0, step: 0, ad: '', byHand: false });
  detectCreateLanding();
  await act(async () => { view = render(<Probe value={value} />); });
  await tick();
}
const here = (): string => location.pathname + location.search;
/** 使用者按「重新載入」（auto＝守門自動重載）：回傳重載前一刻的網址，再開新的一頁。 */
async function reload(value: ViewerView, auto = false): Promise<string> {
  prepareReload(auto);
  const url = here();
  await boot(value);
  return url;
}
/** 訪客在首頁按「我要開團」、同頁登入完成，但表單檔等不到。回傳按下的時間。 */
async function stuck(): Promise<number> {
  history.replaceState(null, '', '/?a=1');
  await boot(guest);
  await act(async () => { void entry.onClick(); });
  await tick();
  expect(location.search).toMatch(/^\?a=1&fcbCreate=\d{13}$/);
  const pressed = Number(location.search.slice(-13));
  await become(full());
  expect(mocks.show.mock.calls).toEqual([[LOAD_FAIL]]);
  // 放棄後不留在網址上。
  expect(here()).toBe('/?a=1');
  expect(entry.formOpen).toBe(false);
  return pressed;
}
const adSteps = (): string[] => mocks.tallied.filter((key) => key.startsWith('ad_'));

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.lang = 'zh-TW';
  vi.clearAllMocks();
  mocks.tallied.length = 0;
  mocks.loadForm.mockRejectedValue(new Error('chunk'));
  localStorage.clear();
  sessionStorage.clear();
  logins = [];
  off = on('auth:login-request', (p) => { logins.push(p); });
});
afterEach(() => {
  cleanup();
  off();
  _resetCreateResumeForTest();
  _resetAutoLoginSuppressForTest();
  Object.assign(createLanding, { here: false, waiting: false, url: '', at: 0, step: 0, ad: '', byHand: false });
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
  vi.useRealTimers();
});

describe('等不到檔案而放棄之後', () => {
  it('按「重新載入」：接著開表單；開出後就作廢，再重載只是首頁', async () => {
    await stuck();
    mocks.loadForm.mockResolvedValue(() => null);
    expect(await reload(full())).toBe('/create-event');
    expect(location.pathname).toBe('/');
    expect(entry.formOpen).toBe(true);
    await act(async () => { entry.closeForm(); });
    await tick(4_000);
    expect(await reload(full())).toBe('/');
    expect(entry.formOpen).toBe(false);
  });

  it('下載表單途中已離開首頁（舊頁還掛著）才失敗：不提示，也不保留', async () => {
    let fail!: (reason: Error) => void;
    mocks.loadForm.mockImplementation(() => new Promise((_ok, no) => { fail = no; }));
    history.replaceState(null, '', `/?fcbCreate=${Date.now() - 60_000}`);
    await boot(full());
    expect(mocks.loadForm).toHaveBeenCalledTimes(1);
    history.replaceState(null, '', '/activities');
    // 不推時間：要趕在每 0.2 秒查網址之前。
    await act(async () => { fail(new Error('chunk')); });
    expect(mocks.show).not.toHaveBeenCalled();
    expect(createLanding.url).toBe('');
  });

  it('自動重載不還原', async () => {
    await stuck();
    mocks.loadForm.mockResolvedValue(() => null);
    expect(await reload(full(), true)).toBe('/?a=1');
    expect(entry.formOpen).toBe(false);
  });

  it('沒有寫進瀏覽器儲存空間的新東西；重載沒發生就換回原網址', async () => {
    await stuck();
    const saved = JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    prepareReload();
    expect(here()).toBe('/create-event');
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).toBe(saved);
    await tick(10_000);
    expect(here()).toBe('/?a=1');
  });

  it('重載後又等不到：10 分鐘從最初按下時算，不因重載延長', async () => {
    const pressed = await stuck();
    await tick(300_000);
    expect(await reload(full())).toBe('/create-event');
    await tick(200_000);
    expect(await reload(full())).toBe('/create-event');
    await tick(pressed + 600_000 - Date.now());
    prepareReload();
    expect(here()).toBe('/create-event');
    history.replaceState(null, '', '/');
    await tick(400);
    expect(await reload(full())).toBe('/');
  });

  it('重載後在等登入：滿最初的 10 分鐘就不再接續', async () => {
    const pressed = await stuck();
    await tick(500_000);
    mocks.loadForm.mockResolvedValue(() => null);
    expect(await reload(guest)).toBe('/create-event');
    expect(location.search).toMatch(/fcbCreate=\d{13}/);
    await tick(pressed + 600_500 - Date.now());
    expect(here()).toBe('/');
    await become(full());
    expect(entry.formOpen).toBe(false);
  });

  it.each<[string, () => void | Promise<void>]>([
    ['離開首頁', () => { history.replaceState(null, '', '/activities'); view.unmount(); history.replaceState(null, '', '/'); }],
    ['離開首頁，舊頁還掛著就回來', async () => { history.replaceState(null, '', '/activities'); await tick(); history.replaceState(null, '', '/'); }],
    ['取消登入', () => { window.dispatchEvent(new Event('fcb:create-void')); }],
    ['從 LINE 按返回', () => { window.dispatchEvent(Object.defineProperty(new Event('pageshow'), 'persisted', { value: true })); }],
    ['登出', () => become(guest)],
    ['換帳號', () => become(full('u2'))],
    ['又按一次', () => act(async () => { void entry.onClick(); })],
    ['開了別的彈窗', async () => {
      document.body.insertAdjacentHTML('beforeend', '<div aria-modal="true" id="x"></div>');
      await tick();
      document.getElementById('x')!.remove();
    }],
  ])('%s：作廢，按「重新載入」只是重載', async (_name, act_) => {
    await stuck();
    await act_();
    await tick();
    prepareReload();
    expect(location.pathname).toBe('/');
  });

  it('收合的面板與登入框不算別的彈窗', async () => {
    await stuck();
    document.body.insertAdjacentHTML('beforeend', '<div aria-hidden="true"><div aria-modal="true"></div></div><div id="mobile-line-login-hint-modal"><div aria-modal="true"></div></div>');
    await tick();
    prepareReload();
    expect(here()).toBe('/create-event');
  });
});

describe('登入回來那一頁等不到檔案', () => {
  /** 從廣告進站、去 LINE 登入，回來時登入檔載不到。 */
  async function back(): Promise<void> {
    history.replaceState(null, '', `/?fcbCreate=${Date.now() - 60_000}&fcbAd=m01a&${LOGIN}`);
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ name: location.href }] as never);
    await boot(guest);
    // 登入失敗後參數會被清掉。
    history.replaceState(null, '', location.href.replace(`&${LOGIN}`, ''));
    document.body.innerHTML = '<div class="app-login-alert"></div>';
    await tick();
    document.body.innerHTML = '';
    expect(here()).toBe('/');
  }
  afterEach(() => { vi.restoreAllMocks(); });

  it('按「重新載入」：不帶登入代碼，重新要求登入一次，登入後開表單；廣告次數不重複也不漏', async () => {
    await back();
    mocks.loadForm.mockResolvedValue(() => null);
    expect(await reload(guest)).toBe('/create-event');
    expect(logins).toEqual([{ auto: true }]);
    expect(location.search).toMatch(/^\?fcbCreate=\d{13}&fcbAd=m01a$/);
    await become(full());
    expect(entry.formOpen).toBe(true);
    // 第 1 步在進站那一頁已經算過。
    expect(adSteps()).toEqual(['ad_m01a_2', 'ad_m01a_3']);
    expect(logins).toHaveLength(1);
  });

  it('這一頁已算過第 2 步：重載後只補第 3 步', async () => {
    history.replaceState(null, '', `/?fcbCreate=${Date.now() - 60_000}&fcbAd=m01a`);
    await boot(full());
    expect(adSteps()).toEqual(['ad_m01a_2']);
    createLanding.step = 2; // tally-rt 收到後寫入
    mocks.loadForm.mockResolvedValue(() => null);
    expect(await reload(full())).toBe('/create-event');
    expect(adSteps()).toEqual(['ad_m01a_2', 'ad_m01a_3']);
  });

  it('登入代碼還在網址上時按：也不帶過去', async () => {
    await back();
    history.replaceState(null, '', `/?${LOGIN}`);
    prepareReload();
    expect(here()).toBe('/create-event');
  });

  it('這一頁已取消登入：不保留', async () => {
    history.replaceState(null, '', `/?fcbCreate=${Date.now() - 60_000}`);
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ name: `${location.href}&${LOGIN}` }] as never);
    document.body.innerHTML = '<div class="app-login-alert"></div>';
    cleanup();
    detectCreateLanding();
    suppressAutoLoginThisPage();
    await act(async () => { view = render(<Probe value={guest} />); });
    await tick();
    prepareReload();
    expect(here()).toBe('/');
  });
});

it('從專用網址進站、放棄後：重載的時間也從進站算', async () => {
  history.replaceState(null, '', '/create-event?utm_source=x');
  const entered = Date.now();
  await boot(full());
  expect(mocks.show).toHaveBeenCalledTimes(1);
  await tick(300_000);
  expect(await reload(full())).toBe('/create-event?utm_source=x');
  await tick(entered + 600_500 - Date.now());
  expect(await reload(full())).toBe('/?utm_source=x');
});
