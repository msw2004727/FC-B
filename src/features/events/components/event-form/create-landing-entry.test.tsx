import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLanding, detectCreateLanding } from '@/core/create-landing';
import { on } from '@/core/events';
import { _resetAutoLoginSuppressForTest, markAutoLoginSuppressed } from '@/data/login-redirect';
import { createGuestViewer, createMinimalViewer, type ViewerView } from '@/features/profile/data/viewer';
import { _resetCreateResumeForTest } from './create-resume';
import { useCreateEventEntry, type CreateEventEntry } from './use-create-event-entry';

// 從開團專用網址 /create-event 進站：已登入直接開表單；訪客只自動要求登入一次。
const mocks = vi.hoisted(() => ({ show: vi.fn(), tallied: [] as string[], loadForm: vi.fn(), reloading: false, sheets: null as unknown }));
vi.mock('@/core/chunk-reload', async (original) => {
  const real = await original<typeof import('@/core/chunk-reload')>();
  return { ...real, isChunkReloadScheduled: () => mocks.reloading || real.isChunkReloadScheduled() };
});
vi.mock('@/core/tally', async (original) => ({
  ...(await original<typeof import('@/core/tally')>()),
  tally: (key: string) => { mocks.tallied.push(key); },
}));
vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.show } }));
vi.mock('./create-event-sheets-loader', () => ({
  getCreateEventSheets: () => mocks.sheets,
  loadCreateEventSheets: vi.fn(),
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
const UTM = 'utm_source=meta&utm_medium=paid_social&utm_campaign=tx_v4_host_20261230&utm_content=full486';
const guest = createGuestViewer();
const pending: ViewerView = { ...guest, authPending: true };
function full(uid = 'u1', capabilities = ['create']): ViewerView {
  return {
    ...createMinimalViewer(uid),
    capabilities,
    permissionSources: { rolePermissions: null, userGrants: [], customRoles: [] },
  };
}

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
async function mount(value: ViewerView): Promise<void> {
  await act(async () => { view = render(<Probe value={value} />); });
}
async function become(value: ViewerView): Promise<void> {
  await act(async () => { view.rerender(<Probe value={value} />); });
}
/** 整頁重新載入：記憶體全部歸零，再照 main.tsx 開機。 */
async function loadPage(url: string, value: ViewerView): Promise<void> {
  cleanup();
  _resetCreateResumeForTest();
  _resetAutoLoginSuppressForTest();
  createLanding.here = createLanding.waiting = false;
  history.replaceState(null, '', url);
  detectCreateLanding();
  await mount(value);
  await tick();
}
const params = (): URLSearchParams => new URLSearchParams(location.search);
const creating = (): boolean => document.documentElement.hasAttribute('data-fcb-creating')
  || params().has('fcbCreate');
/** 這次從廣告開團記了哪幾步。 */
const adSteps = (): string[] => mocks.tallied.filter((key) => key.startsWith('ad_'));
const allStorage = (): string => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
/** 記號、代號都不在網址上，也沒有再要求登入。 */
function expectHome(count = 1): void {
  expect(location.pathname).toBe('/');
  expect(location.search).not.toMatch(/fcb(Create|Ad)/);
  expect(logins).toHaveLength(count);
  expect(entry.formOpen).toBe(false);
}

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.lang = 'zh-TW';
  vi.clearAllMocks();
  mocks.tallied.length = 0;
  mocks.loadForm.mockResolvedValue(() => null);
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
  createLanding.here = createLanding.waiting = false;
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
  vi.useRealTimers();
});

describe('已登入', () => {
  it.each(['/create-event', '/Create-Event/', '/CREATE-EVENT'])('%s：直接開填寫表單，不要求登入', async (path) => {
    await loadPage(`${path}?${UTM}`, pending);
    expect(entry.formOpen).toBe(false);
    await become(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(entry.preset).toBeNull();
    expect(adSteps()).toEqual(['ad_m01a_1', 'ad_m01a_2', 'ad_m01a_3']);
    expect(logins).toHaveLength(0);
    expect(location.search).toBe(`?${UTM}`);
    await act(async () => { entry.closeForm(); });
    // 關掉後停在首頁，重新整理也不再開。
    await loadPage(location.pathname + location.search, full());
    expectHome(0);
    expect(adSteps()).toHaveLength(3);
  });

  it('網址另外帶了單獨的 code：照樣開表單', async () => {
    await loadPage('/create-event?code=spring', full());
    expect(entry.formOpen).toBe(true);
  });

  it.each([[1, ['ad_m01a_2', 'ad_m01a_3']], [2, ['ad_m01a_3']]])('缺檔重載前已記到第 %d 步：接續後只記後面的', async (step, rest) => {
    history.replaceState({ fcbStep: step }, '', `/create-event?${UTM}`);
    detectCreateLanding();
    await mount(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(adSteps()).toEqual(rest);
  });

  it('沒有 UTM：沒有代號，照樣開表單', async () => {
    await loadPage('/create-event', full());
    expect(entry.formOpen).toBe(true);
    expect(adSteps()).toEqual([]);
  });

  it('表單檔沒載到、自己再按開團並開出下一步：進站網址清掉', async () => {
    mocks.loadForm.mockRejectedValue(new Error('chunk'));
    await loadPage(`/create-event?${UTM}`, full());
    await tick(20_000);
    expect(entry.formOpen).toBe(false);
    expect(createLanding.url).toBe(`/create-event?${UTM}`);
    mocks.sheets = {};
    await act(async () => { void entry.onClick(); });
    await tick();
    mocks.sheets = null;
    expect(createLanding.url).toBe('');
  });

  it('沒權限：照原本的訊息，停在首頁', async () => {
    await loadPage(`/create-event?${UTM}`, full('u1', []));
    expect(mocks.show).toHaveBeenCalledTimes(1);
    expect(mocks.show).toHaveBeenCalledWith(DENY);
    expectHome(0);
    expect(adSteps()).toEqual(['ad_m01a_1', 'ad_m01a_2']);
  });

  it('換帳號：關掉表單，不再記任何一步', async () => {
    await loadPage(`/create-event?${UTM}`, full('u1'));
    expect(adSteps()).toHaveLength(3);
    await become(full('u2'));
    await tick(4000);
    expect(entry.formOpen).toBe(false);
    expect(adSteps()).toHaveLength(3);
  });

  it('接續程式還沒載好就算開團中：自動彈窗讓路，到關掉表單才結束', async () => {
    history.replaceState(null, '', '/create-event');
    detectCreateLanding();
    await mount(full());
    expect(creating()).toBe(true);
    await tick();
    expect(creating()).toBe(true);
    await act(async () => { entry.closeForm(); });
    await tick(4000);
    expect(creating()).toBe(false);
  });
});

describe('訪客', () => {
  it('身分還沒確認前不要求登入；確認是訪客才自動要求一次，之後不重複', async () => {
    await loadPage(`/create-event?${UTM}&fbclid=Xy_1`, pending);
    await tick(5000);
    expect(logins).toHaveLength(0);
    await become(guest);
    await tick();
    expect(logins).toEqual([{ auto: true }]);
    await tick(60_000);
    expect(logins).toHaveLength(1);
    // 網址列的原參數不動，只在後面加記號與代號。
    expect(location.search).toMatch(new RegExp(`^\\?${UTM}&fbclid=Xy_1&fcbCreate=\\d{13}&fcbAd=m01a$`));
  });

  it('登入後開表單：每一步各記一次，代號從網址拿掉', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    expect(adSteps()).toEqual(['ad_m01a_1']);
    await become(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(adSteps()).toEqual(['ad_m01a_1', 'ad_m01a_2', 'ad_m01a_3']);
    expect(location.search).toBe(`?${UTM}`);
    expect(logins).toHaveLength(1);
  });

  it('確認登入後、資料還沒載好就重新整理：網址已沒有代號，照樣接續但不再記', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    await become(createMinimalViewer('u1'));
    await tick();
    expect(adSteps()).toEqual(['ad_m01a_1', 'ad_m01a_2']);
    expect(entry.formOpen).toBe(false);
    expect(params().has('fcbCreate')).toBe(true);
    expect(params().has('fcbAd')).toBe(false);
    await loadPage(location.pathname + location.search, full());
    expect(entry.formOpen).toBe(true);
    expect(adSteps()).toHaveLength(2);
  });

  it('確認登入後首頁原地重掛：接得上，開出表單照記', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    await become(createMinimalViewer('u1'));
    await tick();
    view.unmount();
    await mount(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(adSteps().at(-1)).toBe('ad_m01a_3');
  });

  it('登入前取消：只有進站；之後另外按「我要開團」不算廣告', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    window.dispatchEvent(new Event('fcb:create-void'));
    await tick();
    expectHome();
    await act(async () => { void entry.onClick(); });
    await tick();
    await become(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(adSteps()).toEqual(['ad_m01a_1']);
  });

  it('跨頁登入回來（網址只有記號＋代號）：開表單；代號再核對一次', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    const back = `/?fcbCreate=${params().get('fcbCreate')}&fcbAd=m01a`;
    await loadPage(`${back}&code=c&liffClientId=1&state=s`, guest);
    expect(logins).toHaveLength(1);
    history.replaceState(null, '', back);
    await become(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(adSteps()).toEqual(['ad_m01a_1', 'ad_m01a_2', 'ad_m01a_3']);
    expect(location.search).toBe('');
  });

  it.each([['沒登記的代號', 'fcbAd=z99z'], ['重複的代號', 'fcbAd=m01a&fcbAd=m01b']])('讀回%s：照樣開表單，代號當 other', async (_name, ad) => {
    await loadPage(`/?fcbCreate=${Date.now() - 1000}&${ad}`, full());
    expect(entry.formOpen).toBe(true);
    expect(adSteps()).toEqual(['ad_other_2', 'ad_other_3']);
    expect(location.search).toBe('');
  });

  it('專用網址自己夾帶記號或代號：不採用', async () => {
    await loadPage('/create-event?fcbCreate=1&fcbAd=m01a', guest);
    expect(params().getAll('fcbCreate')).toHaveLength(1);
    expect(params().get('fcbCreate')).toMatch(/^\d{13}$/);
    expect(params().has('fcbAd')).toBe(false);
  });

  it('關掉登入框：記號與代號一起拿掉；重新整理、之後自己登入都不再觸發', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    await act(async () => { window.dispatchEvent(new Event('fcb:create-void')); });
    expectHome();
    await loadPage(location.pathname + location.search, guest);
    await tick(20_000);
    expectHome();
    await become(full());
    await tick();
    expectHome();
  });

  it('在 LINE 頁取消回來：停在首頁，不再要求登入', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    const value = params().get('fcbCreate');
    await loadPage(`/?fcbCreate=${value}&fcbAd=m01a&error=access_denied&liffClientId=1`, guest);
    await tick(20_000);
    expectHome();
  });

  it('從 LINE 頁按返回（快取復原）：停在首頁', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    const event = new Event('pageshow');
    Object.defineProperty(event, 'persisted', { value: true });
    await act(async () => { window.dispatchEvent(event); });
    await tick(20_000);
    expectHome();
  });

  it('按返回或重新整理（整頁重新載入）：停在首頁', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    expect(location.pathname).toBe('/');
    await loadPage(location.pathname + location.search, guest);
    await tick(20_000);
    expectHome();
  });

  it('登入失敗：記號與代號一起拿掉', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    document.body.insertAdjacentHTML('beforeend', '<div class="app-login-alert"></div>');
    await tick();
    expectHome();
  });

  it('缺檔造成登入失敗、正要整頁重載：記號與進站網址都留著；重載取消才算失敗，進站網址仍留給「重新載入」', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    mocks.reloading = true;
    document.body.insertAdjacentHTML('beforeend', '<div class="app-login-alert"></div>');
    await tick(3_000);
    expect(params().has('fcbCreate')).toBe(true);
    expect(createLanding.url).toBe(`/create-event?${UTM}`);
    mocks.reloading = false;
    await tick();
    expectHome();
    expect(createLanding.url).toBe(`/create-event?${UTM}`);
  });

  it('自己取消、或已開出表單：進站網址清掉，之後重載只是首頁', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    expect(createLanding.url).toBe(`/create-event?${UTM}`);
    await act(async () => { window.dispatchEvent(new Event('fcb:create-void')); });
    expect(createLanding.url).toBe('');
    await loadPage(`/create-event?${UTM}`, full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(createLanding.url).toBe('');
  });

  it('超過 10 分鐘：記號與代號一起拿掉', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    await tick(600_500);
    expectHome();
  });

  it('這一頁剛取消授權或正在登出：不要求登入，直接停在首頁', async () => {
    history.replaceState(null, '', `/create-event?${UTM}`);
    detectCreateLanding();
    markAutoLoginSuppressed('cancel');
    await mount(guest);
    await tick();
    expectHome(0);
  });

  it('取消後自己按「我要開團」：照原本流程，不帶代號', async () => {
    await loadPage(`/create-event?${UTM}`, guest);
    await act(async () => { window.dispatchEvent(new Event('fcb:create-void')); });
    await act(async () => { void entry.onClick(); });
    await tick();
    expect(logins).toEqual([{ auto: true }, {}]);
    expect(params().has('fcbCreate')).toBe(true);
    expect(params().has('fcbAd')).toBe(false);
  });

  it('網址另外帶了單獨的 code：照常要求登入一次，登入後開表單', async () => {
    await loadPage(`/create-event?code=spring&${UTM}`, guest);
    expect(logins).toEqual([{ auto: true }]);
    await become(full());
    await tick();
    expect(entry.formOpen).toBe(true);
    expect(adSteps()).toHaveLength(3);
    expect(location.search).toBe(`?code=spring&${UTM}`);
  });

  it('轉交回跳頁（fcbHandoff）：完全不碰', async () => {
    await loadPage('/create-event?fcbHandoff=abc', guest);
    expect(location.search).toBe('?fcbHandoff=abc');
    expect(logins).toHaveLength(0);
  });
});

it('全程不把代號、UTM、fbclid 寫進瀏覽器儲存空間，也沒有多記次數', async () => {
  await loadPage(`/create-event?${UTM}&fbclid=CLICKID`, guest);
  expect(allStorage()).not.toMatch(/m01a|utm_|full486|CLICKID|fcbAd/);
  await become(full());
  await tick();
  expect(adSteps()).toHaveLength(3);
  await act(async () => { entry.closeForm(); });
  await tick(4000);
  expect(allStorage()).not.toMatch(/m01a|utm_|full486|CLICKID|fcbAd/);
  expect(mocks.tallied).toEqual(['ad_m01a_1', 'ad_m01a_2', 'fl_create_event_2', 'ad_m01a_3']);
});
