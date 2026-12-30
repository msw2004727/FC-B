// 站內區塊缺檔時走共用的自動重載（顧問 2026-12-29，§3.263 甲的例外，只限 /tournaments 且選站內）。
// 守門、重載、輸入中判斷、路由計數都用真的，只換掉下載與 location.reload。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { JSX } from 'preact';
import { LocationProvider, useLocation } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RELOADS_KEY, RELOAD_AT_KEY, _resetChunkReloadGuardForTest, installChunkReloadGuard, isChunkReloadScheduled } from '@/core/chunk-reload';
import { _resetFailedPreloadsForTest, installFailedPreloadRecorder } from '@/core/failed-preloads';
import { AUTO_REFRESH_TIMEOUT_MS, REFRESH_TIMEOUT_MS, _resetRefreshReloadForTest, _setRefreshReloadForTest } from '@/core/refresh-reload';
import { onlineSite } from '@/core/online-site.test-fake';
import { _resetReloadSafetyForTest } from '@/core/reload-safety';
import { _resetRouteLoadPendingForTest, beginRouteLoad, isRouteLoadPending } from '@/core/route-load-pending';
import type { ViewerView } from '@/features/profile/data/viewer';
import TournamentsPage, { COMPETITIONS_PREFER_IN_CAP_MS } from './TournamentsPage';

vi.mock('@/feature-overrides', () => ({ COMPETITIONS_ENABLED: true, FEATURE_OVERRIDES: { competitions: true } }));
const download = vi.hoisted(() => ({ calls: [] as Array<{ resolve: (mod: unknown) => void; reject: (err: unknown) => void }> }));
// 只換掉下載本身；import 那一行由其他賽事頁測試與成品走查涵蓋。
vi.mock('../main-section', async (importOriginal) => {
  const real = await importOriginal<typeof import('../main-section')>();
  const load = (): Promise<never> => new Promise((resolve, reject) => {
    download.calls.push({ resolve: resolve as (mod: unknown) => void, reject });
  });
  return { useMainSection: (_load: unknown, main: boolean, onMissing: () => void) => real.useMainSection(load, main, onMissing) };
});
vi.mock('@/features/profile/data/viewer', () => ({
  useViewer: (): ViewerView => ({
    uid: null, role: 'guest', roleLevel: 0, teamIds: new Set(), capabilities: [], displayName: null, pictureUrl: null, hasPermission: () => false,
  } as unknown as ViewerView),
}));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => null }));
vi.mock('../data/cards-repo', () => ({
  TournamentCardError: class extends Error {},
  loadTournamentCards: async () => [],
}));

const reload = vi.fn();
let assetStatus = 404;

function chunkEvent(): boolean {
  const event = new Event('vite:preloadError', { cancelable: true }) as Event & { payload?: unknown };
  event.payload = new TypeError('Importing a module script failed.');
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/** 照 Vite：先發事件；守門沒接手就丟錯，接手了就回空值。回傳守門有沒有接手。 */
async function failDownload(index = download.calls.length - 1): Promise<boolean> {
  let taken = false;
  await act(async () => {
    taken = chunkEvent();
    if (taken) download.calls[index]!.resolve(undefined);
    else download.calls[index]!.reject(new TypeError('Importing a module script failed.'));
  });
  await tick();
  return taken;
}

async function tick(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 5; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(0);
  });
}

let go: (url: string) => void = () => {};
function Page({ mounted = true }: { mounted?: boolean }): JSX.Element {
  const location = useLocation();
  go = (url) => location.route(url);
  return <>{mounted ? <TournamentsPage /> : null}<input id="typing" /></>;
}
const view = (mounted = true): JSX.Element => <LocationProvider><Page mounted={mounted} /></LocationProvider>;

async function open(url = '/tournaments'): Promise<ReturnType<typeof render>> {
  history.replaceState(null, '', url);
  const page = render(view());
  await tick();
  expect(download.calls).toHaveLength(1);
  return page;
}

const skeleton = (): Element | null => document.querySelector('[data-cp-pending-in]');
const alert = (): HTMLElement | null => screen.queryByRole('alert');
const prompt = (): HTMLElement | null => document.getElementById('sw-reload-deferred-prompt');
const sourceTab = (which: 'in' | 'ext'): HTMLElement => document.getElementById(`tournaments-source-${which}`)!;

beforeAll(() => { installChunkReloadGuard(); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-12-29T02:00:00Z'));
  sessionStorage.clear();
  localStorage.clear();
  download.calls = [];
  assetStatus = 404;
  reload.mockReset();
  _setRefreshReloadForTest(reload);
  installFailedPreloadRecorder();
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = '/assets/InAppSection-aaaaaaaa.js';
  link.id = 'failed-link';
  document.head.append(link);
  link.dispatchEvent(new Event('error'));
  vi.stubGlobal('fetch', vi.fn(onlineSite(() => new Response('', { status: assetStatus }))));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  document.getElementById('failed-link')?.remove();
  _resetReloadSafetyForTest();
  _resetRouteLoadPendingForTest();
  _resetChunkReloadGuardForTest();
  _resetRefreshReloadForTest();
  _resetFailedPreloadsForTest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

describe('站內區塊缺檔', () => {
  it('回空值（守門接手）：骨架留著，檔案恢復才重載一次', async () => {
    await open();
    expect(await failDownload()).toBe(true);
    await tick(3_000);
    expect(reload).not.toHaveBeenCalled();
    expect(skeleton()).toBeTruthy();
    expect(alert()).toBeNull();
    assetStatus = 200;
    await tick(4_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).not.toBeNull();
  });

  it('一直缺檔：5 秒出「重新載入」，等滿 90 秒不重載、骨架換成重試', async () => {
    await open();
    expect(await failDownload()).toBe(true);
    await tick(5_500);
    expect(prompt()).toBeTruthy();
    expect(skeleton()).toBeTruthy();
    await tick(AUTO_REFRESH_TIMEOUT_MS);
    expect(reload).not.toHaveBeenCalled();
    expect(alert()).toBeTruthy();
    expect(skeleton()).toBeNull();
  });

  it('import 失敗（守門沒接手，例如離線）：直接顯示重試，不重載', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await open();
    expect(await failDownload()).toBe(false);
    expect(alert()).toBeTruthy();
    expect(skeleton()).toBeNull();
    await tick(AUTO_REFRESH_TIMEOUT_MS + 500);
    expect(reload).not.toHaveBeenCalled();
  });

  it('沒有排重載卻回空值：顯示重試，不停在骨架', async () => {
    await open();
    await act(async () => { download.calls[0]!.resolve(undefined); });
    await tick();
    expect(alert()).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('不可打斷使用者', () => {
  it('失敗當下已在輸入：不重載，顯示重試', async () => {
    await open();
    document.getElementById('typing')!.focus();
    expect(await failDownload()).toBe(false);
    await tick(AUTO_REFRESH_TIMEOUT_MS + 500);
    expect(alert()).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('失敗當下開著彈窗：不重載，顯示重試', async () => {
    await open();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    const taken = await failDownload();
    dialog.remove();
    expect(taken).toBe(false);
    expect(alert()).toBeTruthy();
  });

  it('等待途中才開始輸入：重載取消，骨架換成重試，之後檔案恢復也不重載', async () => {
    await open();
    expect(await failDownload()).toBe(true);
    await tick(2_000);
    expect(skeleton()).toBeTruthy();
    document.getElementById('typing')!.focus();
    await tick(1_000);
    expect(isChunkReloadScheduled()).toBe(false);
    expect(alert()).toBeTruthy();
    expect(skeleton()).toBeNull();
    assetStatus = 200;
    await tick(AUTO_REFRESH_TIMEOUT_MS + 5_000);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('自動重載次數用完', () => {
  it('仍缺檔：不再自動重載、顯示重試；按重試只重載一次', async () => {
    sessionStorage.setItem(RELOADS_KEY, Array(3).fill(Date.now() - 5_000).join());
    await open();
    expect(await failDownload()).toBe(false);
    await tick(AUTO_REFRESH_TIMEOUT_MS + 5_000);
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(alert()!.querySelector('button')!);
    await tick(REFRESH_TIMEOUT_MS + 500);
    expect(reload).toHaveBeenCalledTimes(1);
    await tick(30_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(download.calls).toHaveLength(1);
  });
});

describe('放行準時結束', () => {
  it('下載中算路由載入；成功後立刻結束', async () => {
    await open();
    expect(isRouteLoadPending()).toBe(true);
    await act(async () => { download.calls[0]!.resolve(() => null); });
    expect(isRouteLoadPending()).toBe(false);
  });

  it.each([['失敗', true], ['回空值', false]])('下載%s後立刻結束', async (_label, rejects) => {
    await open();
    expect(isRouteLoadPending()).toBe(true);
    await act(async () => {
      if (rejects) download.calls[0]!.reject(new Error('x'));
      else download.calls[0]!.resolve(undefined);
    });
    expect(isRouteLoadPending()).toBe(false);
  });

  it('下載中離頁到活動詳情（舊頁還掛著）：立刻結束，之後背景檔失敗不重載', async () => {
    await open();
    await act(async () => { go('/events/e1'); });
    expect(location.pathname).toBe('/events/e1');
    expect(isRouteLoadPending()).toBe(false);
    expect(chunkEvent()).toBe(false);
    await tick(AUTO_REFRESH_TIMEOUT_MS + 500);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
  });

  it('下載中卸載：立刻結束', async () => {
    const page = await open();
    expect(isRouteLoadPending()).toBe(true);
    page.rerender(view(false));
    expect(isRouteLoadPending()).toBe(false);
  });

  it('下載中切到外部：立刻結束，之後缺檔不重載；切回站內顯示重試', async () => {
    await open();
    fireEvent.click(sourceTab('ext'));
    await tick();
    expect(isRouteLoadPending()).toBe(false);
    expect(await failDownload()).toBe(false);
    await tick(AUTO_REFRESH_TIMEOUT_MS + 500);
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(sourceTab('in'));
    await tick();
    expect(alert()).toBeTruthy();
    expect(isRouteLoadPending()).toBe(false);
  });

  it('切到外部再切回站內、下載仍未完成：重新放行，不重複下載；缺檔照樣自動重載', async () => {
    await open();
    fireEvent.click(sourceTab('ext'));
    await tick(1_000);
    expect(isRouteLoadPending()).toBe(false);
    fireEvent.click(sourceTab('in'));
    await tick();
    expect(isRouteLoadPending()).toBe(true);
    expect(skeleton()).toBeTruthy();
    expect(download.calls).toHaveLength(1);
    expect(await failDownload()).toBe(true);
    assetStatus = 200;
    await tick(3_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('在外部停過 12 秒上限才切回、下載仍未完成：區塊重掛並重新放行；兩次下載都缺檔也只重載一次', async () => {
    await open();
    fireEvent.click(sourceTab('ext'));
    await tick(COMPETITIONS_PREFER_IN_CAP_MS + 1_000);
    fireEvent.click(sourceTab('in'));
    await tick();
    expect(skeleton()).toBeTruthy();
    expect(download.calls).toHaveLength(2);
    expect(await failDownload(0)).toBe(true);
    expect(await failDownload(1)).toBe(true);
    assetStatus = 200;
    await tick(3_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('?src=ext 進頁：不放行，缺檔不重載', async () => {
    await open('/tournaments?src=ext');
    expect(isRouteLoadPending()).toBe(false);
    expect(await failDownload()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('結束多次不影響別人的路由載入', async () => {
    const page = await open();
    const other = beginRouteLoad();
    await act(async () => { download.calls[0]!.resolve(() => null); });
    fireEvent.click(sourceTab('ext'));
    await tick();
    page.unmount();
    expect(isRouteLoadPending()).toBe(true);
    other();
    expect(isRouteLoadPending()).toBe(false);
  });
});

it('重載排定後頁面沒換掉：到點取消，骨架換成重試', async () => {
  await open();
  assetStatus = 200;
  expect(await failDownload()).toBe(true);
  await tick(2_000);
  expect(reload).toHaveBeenCalledTimes(1);
  await tick(AUTO_REFRESH_TIMEOUT_MS + 13_000);
  expect(isChunkReloadScheduled()).toBe(false);
  expect(alert()).toBeTruthy();
  expect(skeleton()).toBeNull();
  // 取消後重試按鈕走「程式檔」那條（整頁重新整理），不是頁內重讀。
  fireEvent.click(alert()!.querySelector('button')!);
  await tick(REFRESH_TIMEOUT_MS + 500);
  expect(reload).toHaveBeenCalledTimes(2);
  expect(prompt()).toBeTruthy();
});
