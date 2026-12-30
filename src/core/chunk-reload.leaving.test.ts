// 離站中（去 LINE 登入、整頁換頁）瀏覽器會取消還在下載的程式檔。這種失敗不得重整，否則會蓋掉使用者要去的頁面（顧問 §3.2078）。
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import {
  RELOAD_AT_KEY,
  _resetChunkReloadGuardForTest,
  installChunkReloadGuard,
  isChunkReloadScheduled,
  waitForChunkReloadCancelled,
} from './chunk-reload';
import { _resetFailedPreloadsForTest } from './failed-preloads';
import { LEAVING_MS, SIGN_IN_HOLD_MS, _resetLeavingForTest, holdForSignIn, isLeaving, leavingEnded, markLeaving, mustDeferReload } from './leaving';
import { REFRESH_TIMEOUT_MS, _resetRefreshReloadForTest, _setRefreshReloadForTest, refreshThenReload } from './refresh-reload';
import { onlineSite } from './online-site.test-fake';
import { _resetReloadSafetyForTest } from './reload-safety';
import { _resetRouteLoadingForTest } from './route-loading';

const PROMPT = 'sw-reload-deferred-prompt';
const prompt = () => document.getElementById(PROMPT);

function fail(): boolean {
  const event = new Event('vite:preloadError', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function pageshow(persisted: boolean): void {
  const event = new Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: persisted });
  window.dispatchEvent(event);
}

/** 文件有候選程式檔、刷新由測試決定何時完成。 */
function holdRefresh(): () => void {
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = '/assets/a.js';
  document.head.appendChild(link);
  let release: (value: Response) => void = () => {};
  vi.stubGlobal('fetch', vi.fn(onlineSite(() => new Promise<Response>((resolve) => { release = resolve; }))));
  return () => release(new Response(''));
}

describe('離站中的程式檔載入失敗', () => {
  let reload: ReturnType<typeof vi.fn<() => void>>;

  beforeAll(async () => {
    await setLocale('zh-TW');
  });

  beforeEach(() => {
    vi.useFakeTimers();
    reload = vi.fn<() => void>();
    _setRefreshReloadForTest(reload);
    history.replaceState(null, '', '/');
    sessionStorage.clear();
    vi.stubGlobal('fetch', onlineSite());
    installChunkReloadGuard();
  });

  afterEach(() => {
    _resetLeavingForTest();
    _resetReloadSafetyForTest();
    _resetChunkReloadGuardForTest();
    _resetRefreshReloadForTest();
    _resetFailedPreloadsForTest();
    _resetRouteLoadingForTest();
    document.querySelectorAll('link').forEach((node) => node.remove());
    vi.unstubAllGlobals();
    vi.useRealTimers();
    sessionStorage.clear();
  });

  it.each(['beforeunload', 'pagehide'])('%s 之後失敗：不重整、不寫時間戳、不提示，原錯誤照丟', async (type) => {
    window.dispatchEvent(new Event(type));
    expect(fail()).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
    expect(isChunkReloadScheduled()).toBe(false);
    expect(prompt()).toBeNull();
  });

  it('只靠明確標記（iPhone 不發 beforeunload）：同樣不重整、不寫時間戳', async () => {
    markLeaving();
    expect(fail()).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
  });

  it('頁面還在、標記過期：出手動提示，按下就重整一次；期間沒失敗過則不出提示', async () => {
    markLeaving();
    fail();
    await vi.advanceTimersByTimeAsync(LEAVING_MS - 1);
    expect(prompt()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(isLeaving()).toBe(false);
    expect(prompt()?.dataset.mode).toBe('chunk');
    expect(reload).not.toHaveBeenCalled();
    (prompt()?.querySelector('button') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).toHaveBeenCalledTimes(1);

    _resetReloadSafetyForTest();
    markLeaving();
    await vi.advanceTimersByTimeAsync(LEAVING_MS);
    expect(prompt()).toBeNull();
  });

  it('標記過期後恢復正常守門：之後的失敗自動重整並寫時間戳', async () => {
    markLeaving();
    await vi.advanceTimersByTimeAsync(LEAVING_MS);
    expect(fail()).toBe(true);
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('再次標記會重新計時', async () => {
    markLeaving();
    await vi.advanceTimersByTimeAsync(LEAVING_MS - 1);
    markLeaving();
    await vi.advanceTimersByTimeAsync(LEAVING_MS - 1);
    expect(isLeaving()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(isLeaving()).toBe(false);
  });

  it('從快取返回：立刻清掉標記並補出提示；一般載入的 pageshow 不清', async () => {
    markLeaving();
    fail();
    pageshow(false);
    expect(isLeaving()).toBe(true);
    pageshow(true);
    expect(isLeaving()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(prompt()?.dataset.mode).toBe('chunk');
    expect(fail()).toBe(true);
  });

  it('已排重整、刷新還沒完才離站：到點不重整；標記過期才取消排程、叫醒路由、出提示', async () => {
    const release = holdRefresh();
    expect(fail()).toBe(true);
    let woken = false;
    void (async () => { await waitForChunkReloadCancelled(); woken = true; })();
    await vi.advanceTimersByTimeAsync(500);
    markLeaving();
    release();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).not.toHaveBeenCalled();
    expect(prompt()).toBeNull();
    expect(woken).toBe(false);
    await vi.advanceTimersByTimeAsync(LEAVING_MS);
    expect(reload).not.toHaveBeenCalled();
    expect(isChunkReloadScheduled()).toBe(false);
    expect(woken).toBe(true);
    expect(prompt()?.dataset.mode).toBe('chunk');
  });

  it('離站標記延長到超過停滯時間：等離站結束才取消排程與提示，按「稍後」後不再出第二次', async () => {
    const release = holdRefresh();
    fail();
    await vi.advanceTimersByTimeAsync(2_000);
    markLeaving();
    release();
    await vi.advanceTimersByTimeAsync(9_500);
    markLeaving();
    await vi.advanceTimersByTimeAsync(2_000);
    markLeaving();
    await vi.advanceTimersByTimeAsync(LEAVING_MS - 1); // 已過 23 秒的停滯時間
    expect(prompt()).toBeNull();
    expect(isChunkReloadScheduled()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(isChunkReloadScheduled()).toBe(false);
    expect(prompt()?.dataset.mode).toBe('chunk');
    expect(reload).not.toHaveBeenCalled();
    _resetReloadSafetyForTest();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(prompt()).toBeNull();
  });

  it('重整已呼叫但頁面沒換掉、之後才離站也沒成：離站結束後仍取消排程並出提示', async () => {
    expect(fail()).toBe(true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(prompt()?.dataset.mode).toBe('chunk'); // 5 秒時已出，留著
    await vi.advanceTimersByTimeAsync(170_000);
    markLeaving();
    await vi.advanceTimersByTimeAsync(LEAVING_MS - 1);
    expect(isChunkReloadScheduled()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(isChunkReloadScheduled()).toBe(false);
    expect(prompt()?.dataset.mode).toBe('chunk');
  });

  it('沒有候選檔、只等 100 毫秒那條路也要擋', async () => {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = '/assets/a.js';
    document.head.appendChild(link);
    vi.stubGlobal('fetch', vi.fn());
    void refreshThenReload();
    link.remove();
    markLeaving();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).not.toHaveBeenCalled();
  });

  it('標記期間使用者自己按重新載入：照樣重整（先標記、後按）', async () => {
    markLeaving();
    void refreshThenReload();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('登入進行中但還沒離站：程式檔失敗照常處理，等登入結束才重整；登入一直沒結束就到期重整', async () => {
    const release = holdForSignIn();
    expect(fail()).toBe(true);
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).not.toHaveBeenCalled();
    release();
    await vi.advanceTimersByTimeAsync(500);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(mustDeferReload()).toBe(false);
    _resetChunkReloadGuardForTest();
    holdForSignIn();
    expect(fail()).toBe(true);
    await vi.advanceTimersByTimeAsync(SIGN_IN_HOLD_MS + 500);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('舊的登入結束不會放掉新的；沒放開也會到期', async () => {
    const first = holdForSignIn();
    holdForSignIn();
    first();
    expect(mustDeferReload()).toBe(true);
    await vi.advanceTimersByTimeAsync(SIGN_IN_HOLD_MS);
    expect(mustDeferReload()).toBe(false);
  });

  it('沒有離站（正常換版）：第一次失敗自動重整、寫時間戳、錯誤攔下', async () => {
    expect(fail()).toBe(true);
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leavingEnded：沒在離站立刻完成；離站中等到結束', async () => {
    await leavingEnded();
    markLeaving();
    let done = false;
    void (async () => { await leavingEnded(); done = true; })();
    await vi.advanceTimersByTimeAsync(LEAVING_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });
});
