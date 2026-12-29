import { readFileSync } from 'node:fs';
import { act, cleanup, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { on } from '@/core/events';
import {
  createGuestViewer,
  createMinimalViewer,
  type ViewerView,
} from '@/features/profile/data/viewer';
import * as sheetsModule from './create-event-sheets';
import { _resetCreateResumeForTest } from './create-resume';
import { useCreateEventEntry, type CreateEventEntry } from './use-create-event-entry';

const mocks = vi.hoisted(() => ({
  show: vi.fn(),
  tallied: [] as string[],
  loaded: null as unknown,
  load: vi.fn(),
  loadForm: vi.fn(),
  reload: vi.fn(async () => undefined as void),
  ios: false,
  consentUid: null as string | null,
  consentStatus: 'none',
}));
vi.mock('@/core/tally', async (original) => ({
  ...(await original<typeof import('@/core/tally')>()),
  tally: (key: string) => { mocks.tallied.push(key); },
}));
vi.mock('@/core/chunk-reload', async (original) => ({
  ...(await original<typeof import('@/core/chunk-reload')>()),
  waitForChunkReloadCancelled: mocks.reload,
}));
vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.show } }));
vi.mock('@/core/android-app', async (original) => ({
  ...(await original<typeof import('@/core/android-app')>()),
  isIosApp: () => mocks.ios,
}));
vi.mock('@/features/ios-login/consent', () => ({
  confirmedIosConsentUid: () => mocks.consentUid,
  getIosConsentStatus: () => mocks.consentStatus,
}));
vi.mock('./create-event-sheets-loader', () => ({
  getCreateEventSheets: () => mocks.loaded,
  loadCreateEventSheets: mocks.load,
  scheduleCreateEventSheetsPrefetch: () => () => undefined,
}));
vi.mock('@/features/home/data/event-form-loader', () => ({ loadEventFormModal: mocks.loadForm }));
vi.mock('../../data/event-create-guard', () => ({
  canCreateEvent: (ctx: { capabilities: string[] }) => ctx.capabilities.includes('create'),
}));
vi.mock('../../data/event-create-context', () => ({
  createEventContextFromViewer: (v: ViewerView) => (v.uid ? { capabilities: v.capabilities } : null),
}));

const DENY = { message: '權限不足：需要建立活動權限' };
const LOAD_FAIL = { message: '活動建立功能載入失敗，請稍後再試' };

const guest = createGuestViewer();
const pending: ViewerView = { ...createGuestViewer(), authPending: true };
const minimal = (uid = 'u1'): ViewerView => createMinimalViewer(uid);
function full(uid = 'u1', extra: Partial<ViewerView> = {}): ViewerView {
  return {
    ...createMinimalViewer(uid),
    capabilities: ['create'],
    permissionSources: { rolePermissions: null, userGrants: [], customRoles: [] },
    ...extra,
  };
}

let entry: CreateEventEntry;
let logins: unknown[] = [];
let offLogin: () => void;

function Probe({ value, resume = true }: { value: ViewerView; resume?: boolean }) {
  entry = useCreateEventEntry(value, { resume });
  return <>{entry.overlays}</>;
}

let view: ReturnType<typeof render>;
async function mount(value: ViewerView, resume = true): Promise<void> {
  await act(async () => { view = render(<Probe value={value} resume={resume} />); });
  await tick(0);
}
async function become(value: ViewerView): Promise<void> {
  await act(async () => { view.rerender(<Probe value={value} />); });
}
async function tick(ms = 400): Promise<void> {
  // 動態載入要讓出幾輪事件迴圈。
  for (let i = 0; i < 5; i += 1) await act(async () => { await vi.dynamicImportSettled(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function click(): Promise<void> {
  await act(async () => { void entry.onClick(); });
  await tick(0);
}
const typeSheet = (): boolean => screen.queryByText('選擇活動類型') !== null;
/** 有開出下一步：填寫表單，或（沒經過登入時）類型選擇。 */
const opened = (): boolean => entry.formOpen || typeSheet();
const creating = (): boolean => document.documentElement.hasAttribute('data-fcb-creating');
const mark = (): string | null => new URLSearchParams(location.search).get('fcbCreate');
const go = (url: string, state: unknown = null): void => history.replaceState(state, '', url);
const stamp = (offset = -1000): string => String(Date.now() + offset);

function addDialog(html: string): HTMLElement {
  const box = document.createElement('div');
  box.innerHTML = html;
  document.body.appendChild(box);
  return box;
}

/** 訪客按下後，回傳寫進網址的記號。 */
async function guestPress(): Promise<string> {
  await mount(guest);
  await click();
  expect(logins).toHaveLength(1);
  return mark()!;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.lang = 'zh-TW';
  vi.clearAllMocks();
  mocks.tallied.length = 0;
  mocks.ios = false;
  mocks.consentUid = null;
  mocks.consentStatus = 'none';
  mocks.loaded = sheetsModule;
  mocks.load.mockImplementation(async () => { mocks.loaded = sheetsModule; return sheetsModule; });
  mocks.loadForm.mockResolvedValue(() => null);
  localStorage.clear();
  go('/');
  logins = [];
  offLogin = on('auth:login-request', (p) => { logins.push(p); });
});

afterEach(() => {
  cleanup();
  offLogin();
  _resetCreateResumeForTest();
  document.body.innerHTML = '';
  delete (window as { __fcbLiffStateConsumed?: boolean }).__fcbLiffStateConsumed;
  vi.useRealTimers();
});

describe('按下時的狀態', () => {
  it('訪客：寫記號、要求一次登入（不帶 auto）、不提示權限不足', async () => {
    const value = await guestPress();
    expect(value).toMatch(/^\d{13}$/);
    expect(logins).toEqual([{}]);
    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.tallied).toEqual(['fl_create_event_1']);
  });

  it('其他頁的訪客：只要求登入，不寫記號', async () => {
    await mount(guest, false);
    await click();
    expect(logins).toHaveLength(1);
    expect(mark()).toBeNull();
  });

  it('登入還原中：轉圈、不提示；還原成會員就開，不要求登入、不寫記號', async () => {
    await mount(pending);
    await click();
    expect(entry.busy).toBe(true);
    await become(minimal());
    await tick();
    expect(entry.busy).toBe(true);
    await become(full());
    await tick();
    expect(opened()).toBe(true);
    expect(entry.busy).toBe(false);
    expect(typeSheet()).toBe(true);
    expect(logins).toHaveLength(0);
    expect(mark()).toBeNull();
    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.tallied).toEqual(['fl_create_event_1']);
  });

  it('登入還原中、結果是訪客：改走登入並寫記號', async () => {
    await mount(pending);
    await click();
    await become(guest);
    await tick();
    expect(logins).toHaveLength(1);
    expect(mark()).toMatch(/^\d{13}$/);
    expect(entry.busy).toBe(false);
  });

  it('uid 先到、權限晚到：轉圈、連點無效，載完開出一次', async () => {
    await mount(minimal());
    await click();
    expect(entry.busy).toBe(true);
    await click();
    expect(mocks.show).not.toHaveBeenCalled();
    await tick(5000);
    expect(opened()).toBe(false);
    await become(full());
    await tick();
    expect(opened()).toBe(true);
    expect(mocks.tallied).toEqual(['fl_create_event_1']);
  });

  it('資料 15 秒載不到：顯示載入失敗，不說權限不足；之後載到也不跳', async () => {
    await mount(minimal());
    await click();
    await tick(15_500);
    expect(mocks.show).toHaveBeenCalledTimes(1);
    expect(mocks.show).toHaveBeenCalledWith(LOAD_FAIL);
    expect(entry.busy).toBe(false);
    await become(full());
    await tick();
    expect(opened()).toBe(false);
  });

  it('載完但清單是空的：原本的權限不足訊息', async () => {
    await mount(full('u1', { capabilities: [] }));
    await click();
    expect(mocks.show).toHaveBeenCalledWith(DENY);
  });

  it('開關文件讀取失敗（disabledCodes 為 null）：顯示載入失敗', async () => {
    await mount(full('u1', {
      capabilities: [],
      permissionSources: { rolePermissions: null, userGrants: [], customRoles: [], disabledCodes: null },
    }));
    await click();
    expect(mocks.show).toHaveBeenCalledWith(LOAD_FAIL);
    expect(mocks.show).not.toHaveBeenCalledWith(DENY);
  });
});

describe('登入後接續', () => {
  it('同一頁登入：直接開填寫表單、不經過類型與分類；記號拿掉、每一步只記一次', async () => {
    await guestPress();
    await become(minimal());
    await tick();
    await become(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(entry.preset).toBeNull();
    expect(entry.intensity).toBe('');
    expect(typeSheet()).toBe(false);
    expect(mark()).toBeNull();
    expect(mocks.tallied).toEqual(['fl_create_event_1', 'fl_create_event_2']);
    expect(mocks.show).not.toHaveBeenCalled();
    // 表單開著都算開團中，關掉才結束。
    expect(creating()).toBe(true);
    await act(async () => { entry.closeForm(); });
    expect(creating()).toBe(false);
    await tick(5000);
    expect(opened()).toBe(false);
  });

  it('表單下載中：記號還在；載好才拿掉並開啟', async () => {
    let finish!: () => void;
    mocks.loadForm.mockReturnValue(new Promise<void>((ok) => { finish = ok; }));
    const value = await guestPress();
    await become(full());
    await tick();
    expect(mark()).toBe(value);
    await act(async () => { finish(); });
    await tick();
    expect(opened()).toBe(true);
    expect(mark()).toBeNull();
    expect(creating()).toBe(true);
  });

  it('接續後按返回回到舊網址、離開首頁再回來、重新整理：都不再開', async () => {
    const value = await guestPress();
    await become(full());
    await tick();
    cleanup();
    go(`/?fcbCreate=${value}`);
    await mount(full());
    await tick();
    expect(opened()).toBe(false);
    expect(mark()).toBeNull();
    cleanup();
    _resetCreateResumeForTest();
    go(`/?fcbCreate=${value}`);
    await mount(full());
    await tick();
    expect(opened()).toBe(false);
    expect(mark()).toBeNull();
  });

  it('取消登入（提示框送事件）：清掉記號；返回鍵帶回舊網址也拿掉；之後登入不開', async () => {
    const value = await guestPress();
    await act(async () => { window.dispatchEvent(new Event('fcb:create-void')); });
    expect(mark()).toBeNull();
    go(`/?fcbCreate=${value}`);
    await tick();
    expect(mark()).toBeNull();
    await become(full());
    await tick();
    expect(opened()).toBe(false);
  });

  it('清記號時其他參數、hash、history state 原樣保留', async () => {
    go('/?utm_source=a%20b&fbclid=Xy_1&gclid=2#part', { keep: 1 });
    await guestPress();
    expect(location.search).toMatch(/^\?utm_source=a%20b&fbclid=Xy_1&gclid=2&fcbCreate=\d{13}$/);
    await act(async () => { window.dispatchEvent(new Event('fcb:create-void')); });
    expect(location.search).toBe('?utm_source=a%20b&fbclid=Xy_1&gclid=2');
    expect(location.hash).toBe('#part');
    expect(history.state).toEqual({ keep: 1 });
  });

  it('開頁帶著記號、已登入：開一次（不需要登入要求）', async () => {
    go(`/?fcbCreate=${stamp()}`);
    await mount(full());
    await tick();
    expect(opened()).toBe(true);
    expect(mark()).toBeNull();
    expect(logins).toHaveLength(0);
  });

  it('開頁帶著記號、訪客：拿掉記號、不觸發登入，之後登入也不開', async () => {
    go(`/?fcbCreate=${stamp()}`);
    await mount(pending);
    await tick();
    expect(mark()).not.toBeNull();
    await become(guest);
    await tick();
    expect(mark()).toBeNull();
    expect(logins).toHaveLength(0);
    await become(full());
    await tick();
    expect(opened()).toBe(false);
  });

  it('登入回跳（code／state）：回跳參數還在時不改網址，登入後開一次', async () => {
    const value = stamp();
    const back = `/?fcbCreate=${value}&code=c&liffClientId=1&state=s`;
    go(back);
    await mount(guest);
    await tick();
    expect(location.search).toBe(back.slice(1));
    go(`/?fcbCreate=${value}`);
    await tick();
    expect(mark()).toBe(value);
    await become(full());
    await tick();
    expect(opened()).toBe(true);
  });

  it('網址同時帶 liff.state 與記號：等參數清掉才處理', async () => {
    const value = stamp();
    go(`/?fcbCreate=${value}&liff.state=x`);
    await mount(full());
    await tick(1000);
    expect(opened()).toBe(false);
    go(`/?fcbCreate=${value}`);
    await tick();
    expect(opened()).toBe(true);
  });

  it('Mini App 接手中（開頁腳本已消掉 liff.state）：訪客階段保留記號', async () => {
    (window as { __fcbLiffStateConsumed?: boolean }).__fcbLiffStateConsumed = true;
    go(`/?fcbCreate=${stamp()}`);
    await mount(guest);
    await tick(1000);
    expect(mark()).not.toBeNull();
    await become(full());
    await tick();
    expect(opened()).toBe(true);
  });

  it('LINE 授權頁取消回來：拿掉記號', async () => {
    go(`/?fcbCreate=${stamp()}&error=access_denied&liffClientId=1`);
    await mount(guest);
    await tick();
    expect(mark()).toBeNull();
  });

  it('瀏覽器轉交頁（fcbHandoff）：不碰網址、不接續', async () => {
    const url = `/?fcbCreate=${stamp()}&fcbHandoff=abc`;
    go(url);
    await mount(full());
    await tick(1000);
    expect(opened()).toBe(false);
    expect(location.search).toBe(url.slice(1));
  });

  it.each([
    ['逾時', () => `fcbCreate=${stamp(-600_001)}`],
    ['未來時間', () => `fcbCreate=${stamp(60_000)}`],
    ['位數不對', () => 'fcbCreate=123'],
    ['重複參數', () => `fcbCreate=${stamp()}&fcbCreate=${stamp(-2000)}`],
  ])('壞記號（%s）：拿掉、不開', async (_name, query) => {
    go(`/?${query()}`);
    await mount(full());
    await tick();
    expect(opened()).toBe(false);
    expect(mark()).toBeNull();
    expect(mocks.show).not.toHaveBeenCalled();
  });

  it('登入拖過 10 分鐘：不開', async () => {
    await guestPress();
    await tick(600_500);
    await become(full());
    await tick();
    expect(opened()).toBe(false);
    expect(mark()).toBeNull();
  });

  it('畫面顯示登入失敗：作廢，之後另外登入成功也不跳', async () => {
    await guestPress();
    const alert = addDialog('<div class="app-login-alert" role="alert">x</div>');
    await tick();
    expect(mark()).toBeNull();
    alert.remove();
    await become(full());
    await tick();
    expect(opened()).toBe(false);
  });

  it('登出（uid 變回 null）作廢', async () => {
    await guestPress();
    await become(minimal());
    await tick();
    await become(guest);
    await tick();
    expect(mark()).toBeNull();
    await become(full());
    await tick();
    expect(opened()).toBe(false);
  });

  it('換帳號作廢', async () => {
    await guestPress();
    await become(minimal('u1'));
    await tick();
    await become(full('u2'));
    await tick();
    expect(opened()).toBe(false);
    expect(mark()).toBeNull();
  });

  it('換頁作廢，回首頁也不補開', async () => {
    const value = await guestPress();
    go('/activities');
    await tick();
    cleanup();
    go(`/?fcbCreate=${value}`);
    await mount(full());
    await tick();
    expect(opened()).toBe(false);
  });

  it('卸載時已在別頁：作廢；計時器清掉', async () => {
    const value = await guestPress();
    go('/teams');
    await act(async () => { view.unmount(); });
    expect(vi.getTimerCount()).toBe(0);
    expect(localStorage.getItem('fcb:create-used')).toContain(value);
  });

  it('首頁原地卸載：不作廢，重掛後照常接續；卸載不留計時器', async () => {
    const value = await guestPress();
    await act(async () => { view.unmount(); });
    expect(vi.getTimerCount()).toBe(0);
    expect(mark()).toBe(value);
    await mount(full());
    await tick();
    expect(opened()).toBe(true);
  });

  it('等待中再按一次：舊記號作廢，只開一個', async () => {
    const first = await guestPress();
    await tick(100);
    await click();
    expect(logins).toHaveLength(2);
    expect(mark()).not.toBe(first);
    await become(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(mocks.tallied.filter((k) => k === 'fl_create_event_2')).toHaveLength(1);
  });

  it('背景分頁不接續，回到前景才開', async () => {
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await guestPress();
    await become(full());
    await tick(2000);
    expect(opened()).toBe(false);
    spy.mockReturnValue('visible');
    await tick();
    expect(opened()).toBe(true);
    spy.mockRestore();
  });

  it('沒權限：原訊息一次、記號拿掉', async () => {
    await guestPress();
    await become(full('u1', { capabilities: [] }));
    await tick(1000);
    expect(mocks.show).toHaveBeenCalledTimes(1);
    expect(mocks.show).toHaveBeenCalledWith(DENY);
    expect(mark()).toBeNull();
  });

  it('接續時資料 15 秒載不到：載入失敗、作廢', async () => {
    await guestPress();
    await become(minimal());
    await tick(15_500);
    expect(mocks.show).toHaveBeenCalledWith(LOAD_FAIL);
    expect(mark()).toBeNull();
  });

  it('表單載入失敗：提示、不開', async () => {
    mocks.loadForm.mockRejectedValue(new Error('chunk'));
    await guestPress();
    await become(full());
    await tick();
    expect(mocks.show).toHaveBeenCalledWith(LOAD_FAIL);
    expect(mark()).toBeNull();
  });

  it('整頁從快取復原且仍是訪客：作廢', async () => {
    await guestPress();
    const event = new Event('pageshow');
    Object.defineProperty(event, 'persisted', { value: true });
    await act(async () => { window.dispatchEvent(event); });
    expect(mark()).toBeNull();
  });
});

describe('複審補上的情況', () => {
  it('在授權頁取消、但別的分頁已登入：也不開', async () => {
    go(`/?fcbCreate=${stamp()}&error=access_denied&liffClientId=1&state=s`);
    await mount(full());
    await tick();
    expect(opened()).toBe(false);
    expect(mark()).toBeNull();
  });

  it('同一個網址在另一個訪客分頁打開：只清那一頁，不影響正在登入的分頁', async () => {
    const value = stamp();
    go(`/?fcbCreate=${value}`);
    await mount(guest);
    await tick();
    expect(mark()).toBeNull();
    expect(localStorage.getItem('fcb:create-used')).toBeNull();
    cleanup();
    _resetCreateResumeForTest(); // 換成另一個分頁
    go(`/?fcbCreate=${value}&code=c&liffClientId=1&state=s`);
    await mount(guest);
    go(`/?fcbCreate=${value}`);
    await become(full());
    await tick();
    expect(opened()).toBe(true);
  });

  it('表單一直下載不完：30 秒後提示、停止轉圈；晚到也不開', async () => {
    let finish!: () => void;
    mocks.loadForm.mockReturnValue(new Promise<void>((ok) => { finish = ok; }));
    await guestPress();
    await become(full());
    await tick(29_000);
    expect(entry.busy).toBe(true);
    await tick(2_000);
    expect(mocks.show).toHaveBeenCalledWith(LOAD_FAIL);
    expect(entry.busy).toBe(false);
    await act(async () => { finish(); });
    await tick();
    expect(opened()).toBe(false);
  });

  it('下載時切到背景超過 30 秒：照樣算逾時，回前景不開', async () => {
    let finish!: () => void;
    mocks.loadForm.mockReturnValue(new Promise<void>((ok) => { finish = ok; }));
    await guestPress();
    await become(full());
    await tick();
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await tick(31_000);
    await act(async () => { finish(); });
    spy.mockReturnValue('visible');
    await tick();
    expect(opened()).toBe(false);
    expect(entry.busy).toBe(false);
    expect(mark()).toBeNull();
    spy.mockRestore();
  });

  it('表單檔案載入失敗、正在整頁重新載入：記號留著；重載取消才算失敗', async () => {
    let cancelled!: () => void;
    mocks.reload.mockReturnValueOnce(new Promise<void>((ok) => { cancelled = ok; }));
    mocks.loadForm.mockRejectedValue(new Error('chunk'));
    const value = await guestPress();
    await become(full());
    await tick(35_000); // 等重載時不受 30 秒下載期限影響
    expect(mark()).toBe(value);
    expect(mocks.show).not.toHaveBeenCalled();
    await act(async () => { cancelled(); });
    await tick();
    expect(mark()).toBeNull();
    expect(mocks.show).toHaveBeenCalledWith(LOAD_FAIL);
  });

  it('網址上單獨的 code 不是登入回跳：會員照常接續，訪客立刻清掉記號', async () => {
    go(`/?fcbCreate=${stamp()}&code=c`);
    await mount(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(location.search).toBe('?code=c');
    cleanup();
    go(`/?fcbCreate=${stamp()}&code=c`);
    await mount(guest);
    await tick();
    expect(mark()).toBeNull();
  });

  it('等登入時網址變成轉交回跳：不開表單、不動網址', async () => {
    const value = await guestPress();
    const url = `/?fcbCreate=${value}&code=c&fcbHandoff=h`;
    history.replaceState(null, '', url);
    await become(full());
    await tick();
    expect(entry.formOpen).toBe(false);
    expect(location.pathname + location.search).toBe(url);
  });

  it.each(['code=c&liffClientId=1', 'liff.state=%3Fa%3D1', 'code=c&fcbHandoff=h'])('真的登入回跳或轉交（%s）：處理完之前不動網址', async (query) => {
    const url = `/?fcbCreate=${stamp()}&${query}`;
    go(url);
    await mount(full());
    await tick(5000);
    expect(location.pathname + location.search).toBe(url);
    expect(entry.formOpen).toBe(false);
  });
});

describe('其他彈窗', () => {
  async function loggedInWaiting(): Promise<void> {
    await guestPress();
    await become(minimal());
  }

  it('使用者開了抽屜／彈窗：作廢，關掉後不補開', async () => {
    await loggedInWaiting();
    const box = addDialog('<nav aria-modal="true">drawer</nav>');
    await tick();
    expect(mark()).toBeNull();
    box.remove();
    await become(full());
    await tick();
    expect(opened()).toBe(false);
  });

  it('收合（aria-hidden）或 display:none 的常駐框不算', async () => {
    await loggedInWaiting();
    addDialog('<div aria-hidden="true"><aside aria-modal="true">x</aside></div><div style="display:none"><div aria-modal="true">y</div></div>');
    await become(full());
    await tick();
    expect(opened()).toBe(true);
  });

  it('登入框還開著：等它收掉；歷史紀錄晚一步退掉不算', async () => {
    await loggedInWaiting();
    const box = addDialog('<div id="mobile-line-login-hint-modal" aria-modal="true">l</div>');
    go(location.href, { __overlay: 1 });
    await become(full());
    await tick(3000);
    expect(opened()).toBe(false);
    box.remove();
    await tick(600);
    expect(mark()).not.toBeNull();
    go(location.href, null);
    await tick();
    expect(opened()).toBe(true);
  });

  it('只剩 __overlay 超過寬限：作廢', async () => {
    await loggedInWaiting();
    go(location.href, { __overlay: 7 });
    await become(full());
    await tick(2500);
    expect(opened()).toBe(false);
    expect(mark()).toBeNull();
  });

  it('運動偏好已先跳出來：不疊上去，比照其他彈窗作廢', async () => {
    await loggedInWaiting();
    const box = addDialog('<div class="modal open" id="sport-prefs-modal" aria-modal="true">s</div>');
    await become(full());
    await tick();
    expect(opened()).toBe(false);
    expect(mark()).toBeNull();
    box.remove();
    await tick();
    expect(opened()).toBe(false);
  });
});

describe('iPhone App 同意框', () => {
  const CONSENT = '<dialog open aria-modal="true" class="ios-login"><div id="mobile-line-login-hint-modal">c</div></dialog>';

  it('等同意完成才開', async () => {
    mocks.ios = true;
    mocks.consentStatus = 'required';
    await guestPress();
    const box = addDialog(CONSENT);
    await become(full());
    await tick(30_000);
    expect(opened()).toBe(false);
    expect(mark()).not.toBeNull();
    mocks.consentStatus = 'accepted';
    mocks.consentUid = 'u1';
    box.remove();
    await tick();
    expect(opened()).toBe(true);
  });

  it('讀不到同意狀態超過 15 秒：載入失敗、作廢', async () => {
    mocks.ios = true;
    mocks.consentStatus = 'unknown';
    await guestPress();
    await become(full());
    await tick(15_500);
    expect(opened()).toBe(false);
    expect(mocks.show).toHaveBeenCalledWith(LOAD_FAIL);
    expect(mark()).toBeNull();
  });
});

it('首頁的開團入口有開啟登入後接續', () => {
  expect(readFileSync('src/features/home/pages/HomePage.tsx', 'utf8'))
    .toContain('useCreateEventEntry(viewer, { resume: true })');
});
