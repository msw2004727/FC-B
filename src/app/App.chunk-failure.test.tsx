import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { App, _setRouteReloadPageForTest } from '@/app/App';
import { RELOAD_AT_KEY, RELOAD_STALL_MS, _resetChunkReloadGuardForTest, installChunkReloadGuard, isChunkReloadScheduled } from '@/core/chunk-reload';
import { _resetContentStallForTest } from '@/core/content-stall';
import { reportClientError } from '@/core/error-report';
import { _resetFailedPreloadsForTest, installFailedPreloadRecorder } from '@/core/failed-preloads';
import { LEAVING_MS, _resetLeavingForTest, markLeaving } from '@/core/leaving';
import { isModuleLoadFailure } from '@/core/module-load-error';
import { _resetForTest, registerFeatures } from '@/core/feature-registry';
import type { FeatureManifest } from '@/core/feature-types';
import { AUTO_REFRESH_TIMEOUT_MS, FAILED_WAIT_MS, REFRESH_TIMEOUT_MS, _resetRefreshReloadForTest, _setRefreshReloadForTest, refreshThenReload } from '@/core/refresh-reload';
import { _resetReloadSafetyForTest, showChunkFailurePrompt, showReloadBusyToast } from '@/core/reload-safety';
import { _resetRouteLoadingForTest } from '@/core/route-loading';
import { _resetSubmitGuardForTest, beginSubmitting } from '@/core/submit-guard';
import { _resetRouteLoadPendingForTest, isRouteLoadPending } from '@/core/route-load-pending';
import { setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';

// 顧問 §3.260 演練前補測：chunk 載入失敗走到路由時的畫面與上報（D2 加一輪、②、④）。
vi.mock('@/core/error-report', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/error-report')>()),
  reportClientError: vi.fn(),
}));

/** 照 Vite `__vitePreload` 的 handlePreloadError：發可取消的 vite:preloadError；沒被擋就丟原錯誤，被擋就回 undefined。 */
function failingLoad(): Promise<{ default: () => preact.JSX.Element }> {
  return Promise.resolve().then(() => {
    const err = new TypeError('Importing a module script failed.');
    const event = new Event('vite:preloadError', { cancelable: true }) as Event & { payload?: unknown };
    event.payload = err;
    window.dispatchEvent(event);
    if (!event.defaultPrevented) throw err;
    return undefined as unknown as { default: () => preact.JSX.Element };
  });
}

function Fine(): preact.JSX.Element {
  return <p data-testid="fine">fine page</p>;
}

function recordFailedAsset(href: string): string {
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = href;
  document.head.appendChild(link);
  link.dispatchEvent(new Event('error', { bubbles: false }));
  return link.href;
}

function holdFetch(): { fetchMock: ReturnType<typeof vi.fn<typeof fetch>>; resolveAll: () => void } {
  const pending: Array<(value: Response) => void> = [];
  const fetchMock = vi.fn<typeof fetch>(() => new Promise<Response>((resolve) => {
    pending.push(resolve);
  }));
  return {
    fetchMock,
    resolveAll: () => {
      const batch = pending.splice(0, pending.length);
      if (batch.length === 0) throw new Error('沒有等待中的刷新');
      for (const resolve of batch) resolve(new Response(''));
    },
  };
}

const manifests: FeatureManifest[] = [
  { id: 'home', status: 'enabled', routes: [{ path: '/', load: () => Promise.resolve({ default: Fine }), titleKey: 'home.title' }], nav: [{ path: '/', labelKey: 'home.nav', icon: 'home', order: 0 }] },
  { id: 'events', status: 'enabled', routes: [{ path: '/events/:id', load: failingLoad, titleKey: 'events.detail' }] },
];

const reported = vi.mocked(reportClientError);

function prompt(): HTMLElement | null {
  return document.getElementById('sw-reload-deferred-prompt');
}

// 守門整個檔案裝一次：單獨用 -t 跑任一條也成立（Opus 差異審 P3-b）。
beforeAll(() => {
  installChunkReloadGuard();
});

/** jsdom 的返回是非同步的：等 popstate 真的發生才往下走，免得晚到時換掉後面的網址（或下一個測試的）。 */
function backAndSettle(): Promise<void> {
  const popped = new Promise<void>((resolve) => { window.addEventListener('popstate', () => resolve(), { once: true }); });
  window.history.back();
  return popped;
}

describe('App：活動詳情 chunk 載入失敗（自動重載被擋或已用過）', () => {

  beforeEach(() => {
    _resetForTest();
    registerFeatures(manifests);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    reported.mockClear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/events/e1?ref=line#signup');
  });

  afterEach(() => {
    cleanup();
    _resetSubmitGuardForTest();
    _resetReloadSafetyForTest();
    _resetRouteLoadPendingForTest();
    _resetChunkReloadGuardForTest();
    vi.restoreAllMocks();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('② 送出中不能重載：顯示錯誤畫面（不是白畫面）、中性提示、上報一次且是載入失敗', async () => {
    const end = beginSubmitting('signup');
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector('.error-fallback, [role="alert"]')).not.toBeNull());
    end();
    expect(container.querySelector('header')).not.toBeNull();
    expect(prompt()?.dataset.mode).toBe('chunk');
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
    const moduleReports = reported.mock.calls.filter(([, err]) => isModuleLoadFailure(err));
    expect(moduleReports).toHaveLength(1);
  });

  it('D2 加一輪：重載後 60 秒內同一個 chunk 再失敗 → 不再自動重載、錯誤畫面＋中性提示（顧問 §3.268 乙）', async () => {
    const at = String(Date.now() - 5_000);
    sessionStorage.setItem(RELOAD_AT_KEY, at);
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector('.error-fallback, [role="alert"]')).not.toBeNull());
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBe(at);
    expect(prompt()?.dataset.mode).toBe('chunk');
    expect(reported.mock.calls.filter(([, err]) => isModuleLoadFailure(err))).toHaveLength(1);
  });

  it('④ sessionStorage 不可用（無痕）：不重載、不當掉，顯示錯誤畫面', async () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector('.error-fallback, [role="alert"]')).not.toBeNull());
    expect(prompt()).toBeNull();
    expect(container.querySelector('header')).not.toBeNull();
  });
});

describe('離站中路由程式檔被取消（顧問 §3.2078）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    _resetForTest();
    registerFeatures(manifests);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    reported.mockClear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/events/e1');
  });

  afterEach(() => {
    cleanup();
    _resetLeavingForTest();
    _resetReloadSafetyForTest();
    _resetRouteLoadPendingForTest();
    _resetChunkReloadGuardForTest();
    vi.useRealTimers();
    vi.restoreAllMocks();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('離站期間不出錯誤畫面；頁面還在、標記過期後出錯誤畫面與提示，可重試', async () => {
    markLeaving();
    const { container } = render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(LEAVING_MS - 100); });
    expect(container.querySelector('.error-fallback')).toBeNull();
    expect(prompt()).toBeNull();
    expect(reported.mock.calls.filter(([, err]) => isModuleLoadFailure(err))).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(container.querySelector('.error-fallback button')).not.toBeNull();
    expect(prompt()?.dataset.mode).toBe('chunk');
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
    expect(reported.mock.calls.filter(([, err]) => isModuleLoadFailure(err))).toHaveLength(1);
  });
});

describe('③ 自動重載保留網址的 query 與 hash', () => {
  it('重載用 location.reload()（原網址重新載入），不改 location.href／assign／replace', () => {
    const src = readFileSync(resolve(__dirname, '../core/chunk-reload.ts'), 'utf8');
    const refreshSrc = readFileSync(resolve(__dirname, '../core/refresh-reload.ts'), 'utf8');
    const srcCode = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // 比對程式碼裡的呼叫，不比對註解。真正換頁仍是 location.reload()，query 與 hash 留著。
    expect(srcCode).toMatch(/refreshThenReload\(\{/);
    expect(srcCode).toMatch(/\bmanualReload\b/);
    expect(refreshSrc).toContain('location.reload()');
    expect(src).not.toMatch(/location\.(href\s*=|assign\(|replace\()/);
    expect(refreshSrc).not.toMatch(/location\.(href\s*=|assign\(|replace\()/);
  });

  it('reloadPageDefault 的實作走 refreshThenReload，被擋時只出吐司（M9）', () => {
    const appSrc = readFileSync(resolve(__dirname, './App.tsx'), 'utf8');
    const code = appSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const impl = code.match(/const reloadPageDefault = \(\): void => \{[\s\S]*?\};/);
    expect(impl?.[0] ?? '').toMatch(/refreshThenReload\(/);
    expect(impl?.[0] ?? '').toMatch(/showReloadBusyToast\(\)/);
    expect(impl?.[0] ?? '').not.toMatch(/location\.reload\(/);
  });

  it('main.tsx 先裝失敗預載記錄器，再預載詳情 chunk（M8）', () => {
    const main = readFileSync(resolve(__dirname, '../main.tsx'), 'utf8');
    // 先剝掉註解再比對呼叫順序：整行改成 `// installFailedPreloadRecorder();` 時必須失敗（Opus 突變 M8b）。
    const code = main.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const recorderAt = code.indexOf('installFailedPreloadRecorder()');
    const preloadAt = code.indexOf('preloadEventDetailChunks(');
    expect(recorderAt).toBeGreaterThanOrEqual(0);
    expect(preloadAt).toBeGreaterThan(recorderAt);
  });
});

// 顧問 §3.262 P3-1、P3-2：從列表點進詳情時 chunk 失敗；守門決定重載時路由拿到 undefined。
describe('App：從首頁點進活動詳情時 chunk 失敗', () => {
  let attempts = 0;
  let mode: 'reject-once' | 'empty' | 'boom-once' = 'reject-once';

  function Home(): preact.JSX.Element {
    return <a href="/events/e1" data-testid="go-detail">go</a>;
  }

  /** 每個測試一個新的 load 函式：App 的 lazyCache 以 load 函式為鍵，共用會沿用上一個測試載好的元件。 */
  function navManifests(): FeatureManifest[] {
    // 第一次照 Vite 失敗行為（沒被擋就丟、被擋回 undefined）；mode=empty 時一律回 undefined（模擬守門已排重載後 Vite 回的值；守門本身的判斷另見 chunk-reload.test）。之後成功。
    const detailLoad = (): Promise<{ default: () => preact.JSX.Element }> => {
      attempts += 1;
      if (mode === 'empty') return Promise.resolve(undefined as unknown as { default: () => preact.JSX.Element });
      if (mode === 'boom-once' && attempts === 1) return Promise.reject(new Error('boom: not a module load failure'));
      if (attempts === 1) return failingLoad();
      return Promise.resolve({ default: () => <p data-testid="detail">detail page</p> });
    };
    return [
      { id: 'home', status: 'enabled', routes: [{ path: '/', load: () => Promise.resolve({ default: Home }), titleKey: 'home.title' }], nav: [{ path: '/', labelKey: 'home.nav', icon: 'home', order: 0 }] },
      { id: 'events', status: 'enabled', routes: [{ path: '/events/:id', load: detailLoad, titleKey: 'events.detail' }] },
    ];
  }

  beforeEach(async () => {
    const { toast } = await import('@/ui/Toast');
    vi.spyOn(toast, 'show');
    attempts = 0;
    mode = 'reject-once';
    _resetForTest();
    registerFeatures(navManifests());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    reported.mockClear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    cleanup();
    _resetSubmitGuardForTest();
    _resetReloadSafetyForTest();
    _resetRouteLoadPendingForTest();
    _resetChunkReloadGuardForTest();
    vi.restoreAllMocks();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  async function toastCalls(): Promise<number> {
    const { toast } = await import('@/ui/Toast');
    return vi.mocked(toast.show).mock.calls.length;
  }

  for (const variant of ['60 秒窗內', '送出中被擋下'] as const) {
    // 顧問 §3.268：原本的「再點一次可以恢復」與真實瀏覽器不符（staging 演練 D12：同一網址載入失敗後，同一頁再 import() 會沿用失敗結果），已刪除。
    it(`P3-2 ${variant}：留在列表、吐司一次、上報一次`, async () => {
      let end: (() => void) | undefined;
      if (variant === '60 秒窗內') sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now() - 5_000));
      else end = beginSubmitting('signup');
      const { findByTestId } = render(<App />);
      (await findByTestId('go-detail')).click();
      await waitFor(() => expect(reported.mock.calls.filter(([, err]) => isModuleLoadFailure(err))).toHaveLength(1));
      await waitFor(() => expect(window.location.pathname).toBe('/'));
      expect(await findByTestId('go-detail')).toBeTruthy();
      await waitFor(async () => expect(await toastCalls()).toBe(1));
      // 上報總數也只有 1（不只過濾載入失敗那類；Opus 差異審 P3-a）；退回上一頁時沒有多載一次（Flash 差異審 P2）。
      expect(reported).toHaveBeenCalledTimes(1);
      expect(attempts).toBe(1);
      // 兩種都出中性提示（60 秒窗內也出，顧問 §3.268 乙），讓使用者能整頁重新載入。
      expect(prompt()?.dataset.mode).toBe('chunk');
      end?.();
    });
  }

  // 顧問 §3.268：程式檔載入失敗時，頁內重試在真實瀏覽器沒有作用（staging 演練 D13），「重新嘗試」改整頁重新整理；
  // 原本「重新嘗試會重新載入路由並恢復」的斷言與真實瀏覽器不符，改寫成下面三條。
  it('直接開網址、程式檔載入失敗：「重新嘗試」整頁重新整理（不受 60 秒窗限制），不做頁內重試', async () => {
    const reloadPage = vi.fn();
    _setRouteReloadPageForTest(reloadPage);
    try {
      sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now() - 5_000));
      window.history.replaceState({}, '', '/events/e1');
      const { container } = render(<App />);
      await waitFor(() => expect(container.querySelector('.error-fallback__retry')).not.toBeNull());
      (container.querySelector('.error-fallback__retry') as HTMLButtonElement).click();
      expect(reloadPage).toHaveBeenCalledTimes(1);
      expect(attempts).toBe(1);
    } finally {
      _setRouteReloadPageForTest();
    }
  });

  it('送出中按「重新嘗試」：不整頁重整、不做頁內重試，跳「操作尚未完成」吐司（顧問 §3.271）', async () => {
    const reloadPage = vi.fn();
    _setRouteReloadPageForTest(reloadPage);
    const { toast } = await import('@/ui/Toast');
    const toastSpy = vi.spyOn(toast, 'show');
    const end = beginSubmitting('signup');
    try {
      sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now() - 5_000));
      window.history.replaceState({}, '', '/events/e1');
      const { container } = render(<App />);
      await waitFor(() => expect(container.querySelector('.error-fallback__retry')).not.toBeNull());
      toastSpy.mockClear();
      (container.querySelector('.error-fallback__retry') as HTMLButtonElement).click();
      expect(reloadPage).not.toHaveBeenCalled();
      expect(attempts).toBe(1);
      expect(toastSpy).toHaveBeenCalledTimes(1);
      expect(String((toastSpy.mock.calls[0]?.[0] as { message?: string } | undefined)?.message)).toContain('目前操作尚未完成');
    } finally {
      end();
      _setRouteReloadPageForTest();
    }
  });

  it('不是程式檔載入失敗的錯誤：「重新嘗試」維持頁內重試（Opus 審 P2-1）', async () => {
    const reloadPage = vi.fn();
    _setRouteReloadPageForTest(reloadPage);
    try {
      mode = 'boom-once';
      window.history.replaceState({}, '', '/events/e1');
      const { container, findByTestId } = render(<App />);
      await waitFor(() => expect(container.querySelector('.error-fallback__retry')).not.toBeNull());
      (container.querySelector('.error-fallback__retry') as HTMLButtonElement).click();
      expect(await findByTestId('detail')).toBeTruthy();
      expect(attempts).toBe(2);
      expect(reloadPage).not.toHaveBeenCalled();
    } finally {
      _setRouteReloadPageForTest();
    }
  });

  it('P3-1 守門已排重載（路由 load 拿到 undefined）：不上報、不跳吐司、不導回上一頁、不卡死', async () => {
    mode = 'empty';
    // 先在安全頁排定重整。沒排程時 undefined 會立刻丟載入失敗（§3.297）；已排程才等頁面重整、維持不上報。
    const scheduled = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(scheduled);
    expect(scheduled.defaultPrevented).toBe(true);
    const { findByTestId, container } = render(<App />);
    (await findByTestId('go-detail')).click();
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 500);
    });
    expect(window.location.pathname).toBe('/events/e1');
    expect(reported).not.toHaveBeenCalled();
    expect(await toastCalls()).toBe(0);
    expect(container.querySelector('.error-fallback, [role="alert"]')).toBeNull();
    expect(attempts).toBe(1);
    // 重載沒生效、使用者回列表再點進來：停在載入中的 lazy 沒留在快取，會再呼叫一次 load（Flash 差異審 P2）。
    // 只驗「會再呼叫」；真實瀏覽器裡這次是否成功取決於同一網址的失敗結果是否被沿用（演練 D12），這裡不宣稱。
    await backAndSettle();
    (await findByTestId('go-detail')).click();
    await waitFor(() => expect(attempts).toBe(2));
  });
});

// 顧問 §3.263 甲：詳情頁只在路由載入中才放行自動重載。
describe('App：路由載入中旗標與背景載入失敗', () => {
  let attempts = 0;

  function Home(): preact.JSX.Element {
    return <a href="/events/e1" data-testid="go-detail">go</a>;
  }

  function manifestsWith(detailLoad: () => Promise<{ default: () => preact.JSX.Element }>): FeatureManifest[] {
    return [
      { id: 'home', status: 'enabled', routes: [{ path: '/', load: () => Promise.resolve({ default: Home }), titleKey: 'home.title' }], nav: [{ path: '/', labelKey: 'home.nav', icon: 'home', order: 0 }] },
      { id: 'events', status: 'enabled', routes: [{ path: '/events/:id', load: detailLoad, titleKey: 'events.detail' }] },
    ];
  }

  beforeEach(() => {
    attempts = 0;
    _resetForTest();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    reported.mockClear();
    sessionStorage.clear();
    _resetRouteLoadPendingForTest();
  });

  afterEach(() => {
    cleanup();
    _resetSubmitGuardForTest();
    _resetReloadSafetyForTest();
    _resetRouteLoadPendingForTest();
    _resetChunkReloadGuardForTest();
    vi.restoreAllMocks();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('詳情頁已顯示後背景預載失敗：不 preventDefault、不寫時間戳、出中性提示（不整頁重載）', async () => {
    registerFeatures(manifestsWith(() => Promise.resolve({ default: () => <p data-testid="detail">detail</p> })));
    window.history.replaceState({}, '', '/events/e1');
    const { findByTestId } = render(<App />);
    expect(await findByTestId('detail')).toBeTruthy();
    await waitFor(() => expect(isRouteLoadPending()).toBe(false));
    const event = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
    expect(prompt()?.dataset.mode).toBe('chunk');
  });

  it('路由 load 的計數在成功、失敗、換頁後才落定時都會清掉', async () => {
    // 成功
    registerFeatures(manifestsWith(() => Promise.resolve({ default: () => <p data-testid="detail">detail</p> })));
    window.history.replaceState({}, '', '/events/e1');
    const ok = render(<App />);
    expect(await ok.findByTestId('detail')).toBeTruthy();
    await waitFor(() => expect(isRouteLoadPending()).toBe(false));
    ok.unmount();

    // 失敗（60 秒窗內，不重載）
    _resetForTest();
    sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now() - 5_000));
    registerFeatures(manifestsWith(() => {
      attempts += 1;
      return failingLoad();
    }));
    const bad = render(<App />);
    await waitFor(() => expect(bad.container.querySelector('.error-fallback')).not.toBeNull());
    expect(isRouteLoadPending()).toBe(false);
    bad.unmount();

    // 換頁：詳情 load 還在等時就回首頁，之後才落定
    _resetForTest();
    sessionStorage.clear();
    let release: (() => void) | undefined;
    registerFeatures(manifestsWith(() => new Promise((resolvePromise) => {
      release = () => resolvePromise({ default: () => <p data-testid="detail">detail</p> });
    })));
    window.history.replaceState({}, '', '/');
    const nav = render(<App />);
    (await nav.findByTestId('go-detail')).click();
    await waitFor(() => expect(isRouteLoadPending()).toBe(true));
    const settled = backAndSettle();
    release?.();
    await waitFor(() => expect(isRouteLoadPending()).toBe(false));
    await settled;
  });
});

// 顧問 §3.297 P2：自動重整已排程，刷新等待中變成不能重整。按提示框「稍後」後，主內容要出錯誤畫面，不能停在載入中。
describe('App：等待後不能重整，路由改顯示錯誤畫面', () => {
  beforeEach(async () => {
    await setLocale('zh-TW');
    _resetForTest();
    registerFeatures(manifests);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    reported.mockClear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/events/e1');
  });

  afterEach(() => {
    cleanup();
    _setRouteReloadPageForTest();
    _resetSubmitGuardForTest();
    _resetReloadSafetyForTest();
    _resetRouteLoadPendingForTest();
    _resetChunkReloadGuardForTest();
    _resetRefreshReloadForTest();
    _resetFailedPreloadsForTest();
    _resetRouteLoadingForTest();
    document.querySelectorAll('link').forEach((node) => node.remove());
    document.querySelectorAll('.modal.open').forEach((node) => node.remove());
    toast.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('冷開 /events/<id>：等待中變成不能重整，按「稍後」顯示錯誤畫面，再按「重新嘗試」整頁重整', async () => {
    installFailedPreloadRecorder();
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = '/assets/x.js';
    document.head.appendChild(link);
    link.dispatchEvent(new Event('error', { bubbles: false }));

    let resolveFetch: (value: Response) => void = () => {};
    const fetchMock = vi.fn<typeof fetch>(() => new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    }));
    vi.stubGlobal('fetch', fetchMock);

    const reloadPage = vi.fn();
    _setRouteReloadPageForTest(reloadPage);
    let end: (() => void) | undefined;
    try {
      const { container } = render(<App />);
      await waitFor(() => expect(isChunkReloadScheduled()).toBe(true));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(link.href, expect.anything()));
      // 一開始 canReload 為真才會走上自動重整；刷新還沒結束就改成不能重整。
      end = beginSubmitting('signup');
      resolveFetch(new Response(''));
      await waitFor(() => expect(prompt()?.dataset.mode).toBe('chunk'));
      expect(isChunkReloadScheduled()).toBe(false);
      const again = new Event('vite:preloadError', { cancelable: true });
      window.dispatchEvent(again);
      expect(again.defaultPrevented).toBe(false);
      (prompt()?.querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
      await waitFor(() => {
        const alert = container.querySelector('.error-fallback[role="alert"]');
        expect(alert).not.toBeNull();
        expect(alert?.querySelector('.error-fallback__retry')?.textContent).toContain('重新嘗試');
      });
      // 送出中按「重新嘗試」會跳吐司；先結束送出，再確認走整頁重整。
      end();
      end = undefined;
      (container.querySelector('.error-fallback__retry') as HTMLButtonElement).click();
      expect(reloadPage).toHaveBeenCalledTimes(1);
    } finally {
      end?.();
    }
  });

  it('冷開 /events/<id>：preventDefault、寫時間戳、no-cache 刷新後重整一次，沒有錯誤畫面與提示', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    installFailedPreloadRecorder();
    const assetUrl = recordFailedAsset('/assets/detail.js');
    const { fetchMock, resolveAll } = holdFetch();
    vi.stubGlobal('fetch', fetchMock);
    const reload = vi.fn();
    _setRefreshReloadForTest(reload);
    let preloadEvent: Event | undefined;
    const capture = (event: Event): void => {
      preloadEvent ??= event;
    };
    window.addEventListener('vite:preloadError', capture);
    try {
      const { container } = render(<App />);
      // 自動那一輪先等失敗檔記齊。
      await waitFor(() => expect(isChunkReloadScheduled()).toBe(true));
      await vi.advanceTimersByTimeAsync(FAILED_WAIT_MS);
      expect(fetchMock).toHaveBeenCalled();
      // (a) 事件被擋下。
      expect(preloadEvent?.defaultPrevented).toBe(true);
      // (b) 時間戳已寫。
      expect(Number(sessionStorage.getItem(RELOAD_AT_KEY))).toBeGreaterThan(0);
      // (c) 對記到的 /assets/ 網址刷新，參數含 cache:'no-cache'。
      expect(fetchMock).toHaveBeenCalledWith(assetUrl, expect.objectContaining({ cache: 'no-cache' }));
      // 路由計數這時已落定（Vite 回 undefined 後 settled），舊判斷會把它當成背景載入。
      expect(isRouteLoadPending()).toBe(false);
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(prompt()).toBeNull();
      resolveAll();
      // (d) fetch resolve 後 reload 剛好 1 次。
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      // (e) 再等一段刷新逾時，確認不是立刻斷言造成的假綠（Opus P3-5）。不推進到刷新上限＋RELOAD_STALL_MS。
      await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(prompt()).toBeNull();
      expect(reported.mock.calls.filter(([, err]) => isModuleLoadFailure(err))).toHaveLength(0);
    } finally {
      window.removeEventListener('vite:preloadError', capture);
      vi.useRealTimers();
    }
  });

  it('冷開 /events/<id>：守門先觸發、link error 稍後才到，只刷新失敗的那一個', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    installFailedPreloadRecorder();
    const other = document.createElement('link');
    other.rel = 'modulepreload';
    other.href = '/assets/other.js';
    document.head.appendChild(other);
    const late = document.createElement('link');
    late.rel = 'modulepreload';
    late.href = '/assets/late.js';
    document.head.appendChild(late);
    const { fetchMock, resolveAll } = holdFetch();
    vi.stubGlobal('fetch', fetchMock);
    const reload = vi.fn();
    _setRefreshReloadForTest(reload);
    try {
      render(<App />);
      await act(async () => {
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(isChunkReloadScheduled()).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(30);
      late.dispatchEvent(new Event('error', { bubbles: false }));
      expect(fetchMock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(FAILED_WAIT_MS - 30);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(late.href, expect.objectContaining({ cache: 'no-cache' }));
      expect(fetchMock.mock.calls.map((call) => String(call[0]))).not.toContain(other.href);
      resolveAll();
      await act(async () => {
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('冷開 /events/<id>：等待中開啟彈窗就取消排程，之後的失敗不再被默默 preventDefault，按稍後出現錯誤畫面', async () => {
    installFailedPreloadRecorder();
    recordFailedAsset('/assets/modal.js');
    const { fetchMock, resolveAll } = holdFetch();
    vi.stubGlobal('fetch', fetchMock);
    const reload = vi.fn();
    _setRefreshReloadForTest(reload);
    const modal = document.createElement('div');
    modal.className = 'modal open';
    try {
      const { container } = render(<App />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(isChunkReloadScheduled()).toBe(true);
      document.body.appendChild(modal);
      resolveAll();
      await waitFor(() => expect(isChunkReloadScheduled()).toBe(false));
      expect(reload).not.toHaveBeenCalled();
      const again = new Event('vite:preloadError', { cancelable: true });
      window.dispatchEvent(again);
      expect(again.defaultPrevented).toBe(false);
      expect(prompt()?.dataset.mode).toBe('chunk');
      (prompt()?.querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
      await waitFor(() => {
        const alert = container.querySelector('.error-fallback[role="alert"]');
        expect(alert).not.toBeNull();
        expect(alert?.querySelector('.error-fallback__retry')?.textContent).toContain('重新嘗試');
      });
    } finally {
      modal.remove();
    }
  });

  it('等待中被彈窗擋下後，提示框重新載入走手動重整', async () => {
    installFailedPreloadRecorder();
    recordFailedAsset('/assets/manual.js');
    const { fetchMock, resolveAll } = holdFetch();
    vi.stubGlobal('fetch', fetchMock);
    const reload = vi.fn();
    _setRefreshReloadForTest(reload);
    const modal = document.createElement('div');
    modal.className = 'modal open';
    try {
      render(<App />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      document.body.appendChild(modal);
      resolveAll();
      await waitFor(() => expect(prompt()?.dataset.mode).toBe('chunk'));
      expect(reload).not.toHaveBeenCalled();
      const before = fetchMock.mock.calls.length;
      (prompt()?.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
      await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
      resolveAll();
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(prompt()).toBeNull();
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      modal.remove();
    }
  });

  it('錯誤畫面重新嘗試在刷新途中送出：只出吐司，畫面與按鈕留著；結束後再按才重整', async () => {
    installFailedPreloadRecorder();
    const assetUrl = recordFailedAsset('/assets/retry.js');
    const { fetchMock, resolveAll } = holdFetch();
    vi.stubGlobal('fetch', fetchMock);
    const reload = vi.fn();
    _setRefreshReloadForTest(reload);
    const toastSpy = vi.spyOn(toast, 'show');
    sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now() - 5_000));
    let end: (() => void) | undefined;
    try {
      const { container } = render(<App />);
      await waitFor(() => expect(container.querySelector('.error-fallback__retry')).not.toBeNull());
      toastSpy.mockClear();
      (container.querySelector('.error-fallback__retry') as HTMLButtonElement).click();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(assetUrl, expect.objectContaining({ cache: 'no-cache' })));
      end = beginSubmitting('signup');
      resolveAll();
      await waitFor(() => {
        const busy = toastSpy.mock.calls.filter((call) => String((call[0] as { message?: string } | undefined)?.message).includes('目前操作尚未完成'));
        expect(busy).toHaveLength(1);
      });
      expect(reload).not.toHaveBeenCalled();
      expect(container.querySelector('.error-fallback[role="alert"]')).not.toBeNull();
      expect(container.querySelector('.error-fallback__retry')).not.toBeNull();
      end();
      end = undefined;
      toastSpy.mockClear();
      const before = fetchMock.mock.calls.length;
      (container.querySelector('.error-fallback__retry') as HTMLButtonElement).click();
      await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
      resolveAll();
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(toastSpy).not.toHaveBeenCalled();
      expect(container.querySelector('.error-fallback[role="alert"]')).not.toBeNull();
      expect(container.querySelector('.error-fallback__retry')).not.toBeNull();
    } finally {
      end?.();
    }
  });

  it('冷開 /events/<id>：刷新成功、reload 替身不導航，推進總延遲後主內容顯示錯誤畫面', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    installFailedPreloadRecorder();
    recordFailedAsset('/assets/stall-nav.js');
    const { fetchMock, resolveAll } = holdFetch();
    vi.stubGlobal('fetch', fetchMock);
    const reload = vi.fn();
    _setRefreshReloadForTest(reload);
    try {
      const { container } = render(<App />);
      // 自動那一輪先等失敗檔記齊。
      await waitFor(() => expect(isChunkReloadScheduled()).toBe(true));
      await vi.advanceTimersByTimeAsync(FAILED_WAIT_MS);
      expect(fetchMock).toHaveBeenCalled();
      expect(container.querySelector('.error-fallback[role="alert"]')).toBeNull();
      resolveAll();
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(isChunkReloadScheduled()).toBe(true);
      expect(prompt()).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AUTO_REFRESH_TIMEOUT_MS + REFRESH_TIMEOUT_MS + RELOAD_STALL_MS);
      });
      expect(container.querySelector('.error-fallback[role="alert"]')).not.toBeNull();
      expect(isChunkReloadScheduled()).toBe(false);
    } finally {
      _resetContentStallForTest();
      vi.useRealTimers();
    }
  });

  it('手動刷新進行中，守門接手後被送出中擋下：推進總延遲後離開載入中（Opus P3-2）', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    installFailedPreloadRecorder();
    recordFailedAsset('/assets/merge.js');
    const { fetchMock, resolveAll } = holdFetch();
    vi.stubGlobal('fetch', fetchMock);
    const reload = vi.fn();
    _setRefreshReloadForTest(reload);
    let end: (() => void) | undefined;
    try {
      // 手動那一輪的 onBlocked 不出 cancelScheduledReload；守門若併進這一輪，被擋後排程會留著。
      const manual = refreshThenReload({
        onBlocked: () => {
          showReloadBusyToast();
          showChunkFailurePrompt(() => {
            void refreshThenReload();
          }, 'chunk-load');
        },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const { container } = render(<App />);
      await waitFor(() => expect(isChunkReloadScheduled()).toBe(true));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(container.querySelector('.error-fallback[role="alert"]')).toBeNull();

      end = beginSubmitting('signup');
      resolveAll();
      await manual;
      expect(reload).not.toHaveBeenCalled();
      expect(isChunkReloadScheduled()).toBe(true);
      expect(container.querySelector('.error-fallback[role="alert"]')).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(AUTO_REFRESH_TIMEOUT_MS + REFRESH_TIMEOUT_MS + RELOAD_STALL_MS);
      });
      expect(container.querySelector('.error-fallback[role="alert"]')).not.toBeNull();
      expect(isChunkReloadScheduled()).toBe(false);
    } finally {
      end?.();
      _resetContentStallForTest();
      vi.useRealTimers();
    }
  });

  it('合併後被擋已出提示，按稍後再推進總延遲不再跳提示，錯誤畫面出現', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    installFailedPreloadRecorder();
    recordFailedAsset('/assets/later.js');
    const { fetchMock, resolveAll } = holdFetch();
    vi.stubGlobal('fetch', fetchMock);
    const reload = vi.fn();
    _setRefreshReloadForTest(reload);
    let end: (() => void) | undefined;
    try {
      // 送出中先失敗：只出提示、不排程。按「重新載入」走進守門的手動那一輪（刷新停在半路）。
      end = beginSubmitting('signup');
      window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
      expect(isChunkReloadScheduled()).toBe(false);
      expect(prompt()?.dataset.mode).toBe('chunk');
      end();
      end = undefined;

      (prompt()?.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(prompt()).toBeNull();
      expect(reload).not.toHaveBeenCalled();

      // 路由載入失敗併進上面那一輪。被送出中擋下時提示已出，排程仍留著。
      const { container } = render(<App />);
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      expect(isChunkReloadScheduled()).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(container.querySelector('.error-fallback[role="alert"]')).toBeNull();

      end = beginSubmitting('signup');
      resolveAll();
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      expect(prompt()?.dataset.mode).toBe('chunk');
      expect(reload).not.toHaveBeenCalled();
      expect(isChunkReloadScheduled()).toBe(true);

      (prompt()?.querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
      expect(prompt()).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(AUTO_REFRESH_TIMEOUT_MS + REFRESH_TIMEOUT_MS + RELOAD_STALL_MS);
      });
      expect(prompt()).toBeNull();
      expect(container.querySelector('.error-fallback[role="alert"]')).not.toBeNull();
      expect(isChunkReloadScheduled()).toBe(false);
      expect(reload).not.toHaveBeenCalled();
    } finally {
      end?.();
      _resetContentStallForTest();
      vi.useRealTimers();
    }
  });
});
