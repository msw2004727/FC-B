import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAppMetaForTest } from './app-meta';
import { markLeaving, LEAVING_MS } from './leaving';
import { onlineSite } from './online-site.test-fake';
import { beginRouteLoading, endRouteLoading } from './route-loading';
import { _resetFailedPreloadsForTest, installFailedPreloadRecorder } from './failed-preloads';
import { _resetReloadSafetyForTest } from './reload-safety';
import { AUTO_REFRESH_TIMEOUT_MS, FAILED_WAIT_MS, REFRESH_TIMEOUT_MS, _resetRefreshReloadForTest, _setRefreshReloadForTest, refreshThenReload } from './refresh-reload';
import { _resetSubmitGuardForTest, beginSubmitting } from './submit-guard';
import { getToasts, toast } from '@/ui/Toast';

vi.mock('./route-loading', () => ({
  beginRouteLoading: vi.fn(() => 1),
  endRouteLoading: vi.fn(),
}));

function addLink(rel: string, href: string): HTMLLinkElement {
  const link = document.createElement('link');
  link.rel = rel;
  link.href = href;
  document.head.appendChild(link);
  return link;
}

function recordFailure(rel: string, href: string): string {
  const link = addLink(rel, href);
  installFailedPreloadRecorder();
  link.dispatchEvent(new Event('error', { bubbles: false }));
  return link.href;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(beginRouteLoading).mockClear();
});

afterEach(() => {
  _resetRefreshReloadForTest();
  _resetFailedPreloadsForTest();
  _resetSubmitGuardForTest();
  _resetReloadSafetyForTest();
  document.querySelectorAll('link').forEach((node) => node.remove());
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
  toast.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setAppMetaForTest(null);
  vi.clearAllMocks();
});

describe('refreshThenReload', () => {
  it('有記到：只 fetch 記到的網址，參數含 no-cache 與 same-origin，且在第一個 resolve 前全部發出', async () => {
    history.replaceState(null, '', '/events/e1?ref=1#signup');
    const keptA = recordFailure('modulepreload', '/assets/a.js');
    const keptB = recordFailure('preload', '/assets/b.css');
    const other = addLink('stylesheet', '/assets/other.css').href;
    const log: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      log.push(`start:${url}`);
      return new Promise<Response>((resolve) => {
        queueMicrotask(() => {
          log.push(`done:${url}`);
          resolve(new Response(''));
        });
      });
    });
    const reload = vi.fn();
    const pending = refreshThenReload({ fetchImpl, reload, online: () => true });
    expect(log).toEqual([`start:${keptA}`, `start:${keptB}`]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenCalledWith(keptA, { cache: 'no-cache', credentials: 'same-origin' });
    expect(fetchImpl).toHaveBeenCalledWith(keptB, { cache: 'no-cache', credentials: 'same-origin' });
    expect(fetchImpl).not.toHaveBeenCalledWith(other, expect.anything());
    expect(vi.mocked(beginRouteLoading)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(beginRouteLoading)).toHaveBeenCalledWith({ path: '/events/e1' });
    await pending;
    expect(log).toEqual([`start:${keptA}`, `start:${keptB}`, `done:${keptA}`, `done:${keptB}`]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('沒記到：100ms 內一直沒記到才 fetch 全部 modulepreload／preload／stylesheet 的 /assets/ 網址', async () => {
    // 固定等待時間：涵蓋實測 10～30ms 的事件先後差，改小（例如 40）會失去餘裕（Opus 差異審 P3）。
    expect(FAILED_WAIT_MS).toBe(100);
    const js = addLink('modulepreload', '/assets/a.js').href;
    const pre = addLink('preload', '/assets/b.js').href;
    const css = addLink('stylesheet', '/assets/c.css').href;
    addLink('icon', '/assets/icon.js');
    addLink('stylesheet', 'https://cdn.example.com/assets/ext.css');
    addLink('modulepreload', '/vendor/nope.js');
    addLink('modulepreload', '/assets/a.js');
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn();
    const pending = refreshThenReload({ fetchImpl, reload, online: () => true });
    // 載入提示在等待之前就開始，這時還沒 fetch。
    expect(vi.mocked(beginRouteLoading)).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(FAILED_WAIT_MS - 1);
    expect(fetchImpl).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    // 後插入優先：最後的重複 a.js、再 c.css、再 b.js。
    expect(fetchImpl.mock.calls.map((call) => String(call[0]))).toEqual([js, css, pre]);
    await pending;
    expect(reload).toHaveBeenCalledTimes(1);
    expect(vi.mocked(beginRouteLoading)).toHaveBeenCalledWith({ path: location.pathname });
  });

  it('開始記錄是空的，30ms 後才記到失敗網址：只 fetch 那一個', async () => {
    installFailedPreloadRecorder();
    const other = addLink('modulepreload', '/assets/other.js').href;
    const late = addLink('modulepreload', '/assets/late.js');
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn();
    const pending = refreshThenReload({ fetchImpl, reload, online: () => true });
    expect(vi.mocked(beginRouteLoading)).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30);
    late.dispatchEvent(new Event('error', { bubbles: false }));
    expect(fetchImpl).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(FAILED_WAIT_MS - 30);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(late.href, { cache: 'no-cache', credentials: 'same-origin' });
    expect(fetchImpl).not.toHaveBeenCalledWith(other, expect.anything());
    await pending;
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('等待算在 3 秒內：fetch 永不 resolve，從開始算 3000ms 呼叫 reload 剛好 1 次', async () => {
    addLink('modulepreload', '/assets/hang-all.js');
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
    const reload = vi.fn();
    const pending = refreshThenReload({ fetchImpl, reload, online: () => true });
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(FAILED_WAIT_MS);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS - FAILED_WAIT_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(FAILED_WAIT_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    await pending;
  });

  it('一開始就有記錄：不等，立刻 fetch', async () => {
    const href = recordFailure('modulepreload', '/assets/now.js');
    const other = addLink('stylesheet', '/assets/other-now.css').href;
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
    const reload = vi.fn();
    refreshThenReload({ fetchImpl, reload, online: () => true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(href, { cache: 'no-cache', credentials: 'same-origin' });
    expect(fetchImpl).not.toHaveBeenCalledWith(other, expect.anything());
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('離線且記錄是空的：不等、不 fetch、直接 reload', async () => {
    addLink('modulepreload', '/assets/off-all.js');
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn();
    const pending = refreshThenReload({ fetchImpl, reload, online: () => false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(vi.mocked(beginRouteLoading)).not.toHaveBeenCalled();
    await pending;
  });

  it('fetch 永不 resolve：3000ms 時 reload 剛好 1 次', async () => {
    expect(REFRESH_TIMEOUT_MS).toBe(3000);
    recordFailure('modulepreload', '/assets/hang.js');
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
    const reload = vi.fn();
    const pending = refreshThenReload({ fetchImpl, reload, online: () => true });
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2999);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    await pending;
  });

  it('fetch reject 或同步 throw：仍 reload 1 次', async () => {
    recordFailure('modulepreload', '/assets/bad.js');
    const rejected = vi.fn<typeof fetch>(async () => {
      throw new Error('no');
    });
    const reloadReject = vi.fn();
    await refreshThenReload({ fetchImpl: rejected, reload: reloadReject, online: () => true });
    expect(rejected).toHaveBeenCalledTimes(1);
    expect(reloadReject).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reloadReject).toHaveBeenCalledTimes(1);

    _resetRefreshReloadForTest();
    _resetFailedPreloadsForTest();
    document.querySelectorAll('link').forEach((node) => node.remove());
    recordFailure('preload', '/assets/sync-a.js');
    recordFailure('stylesheet', '/assets/sync-b.css');
    let calls = 0;
    const throwing = vi.fn<typeof fetch>(() => {
      calls += 1;
      if (calls === 1) throw new Error('sync');
      return Promise.resolve(new Response(''));
    });
    const reloadThrow = vi.fn();
    const pending = refreshThenReload({ fetchImpl: throwing, reload: reloadThrow, online: () => true });
    expect(throwing).toHaveBeenCalledTimes(2);
    await pending;
    expect(reloadThrow).toHaveBeenCalledTimes(1);
  });

  it('離線：fetch 0 次、reload 1 次', async () => {
    recordFailure('modulepreload', '/assets/off.js');
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn();
    await refreshThenReload({ fetchImpl, reload, online: () => false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('沒有 fetch：不 fetch，直接 reload 1 次', async () => {
    recordFailure('modulepreload', '/assets/nofetch.js');
    const saved = globalThis.fetch;
    Reflect.deleteProperty(globalThis, 'fetch');
    const reload = vi.fn();
    try {
      await refreshThenReload({ reload, online: () => true });
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = saved;
    }
  });

  it('進行中再呼叫：同一個 promise，fetch 不加倍、reload 仍 1 次', async () => {
    recordFailure('modulepreload', '/assets/once.js');
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
    const reload = vi.fn();
    const first = refreshThenReload({ fetchImpl, reload, online: () => true });
    const secondFetch = vi.fn<typeof fetch>(async () => new Response(''));
    const secondReload = vi.fn();
    const second = refreshThenReload({ fetchImpl: secondFetch, reload: secondReload, online: () => true });
    expect(second).toBe(first);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(secondFetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(secondReload).not.toHaveBeenCalled();
    await first;
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('名單是空的：不 fetch，直接 reload 1 次', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn();
    await refreshThenReload({ fetchImpl, reload, online: () => true });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
    // 載入提示一律在等待前開始；名單是空時開始後立刻收掉（提示 220ms 後才顯示，畫面不會閃）。
    expect(vi.mocked(beginRouteLoading)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(endRouteLoading)).toHaveBeenCalledWith(1);
  });

  it('等待後 canReload 回 false：reload 0 次、onBlocked 1 次；retry 再 fetch，改回 true 後 reload 1 次', async () => {
    recordFailure('modulepreload', '/assets/wait.js');
    let allow = false;
    const canReload = vi.fn(() => allow);
    const onBlocked = vi.fn();
    let markReloaded: () => void = () => {};
    const reloaded = new Promise<void>((resolve) => {
      markReloaded = resolve;
    });
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn(() => {
      markReloaded();
    });
    await refreshThenReload({ fetchImpl, reload, online: () => true, canReload, onBlocked });
    expect(reload).not.toHaveBeenCalled();
    // 被擋時收掉等待用的載入提示（同一個序號）。
    expect(endRouteLoading).toHaveBeenCalledWith(1);
    expect(onBlocked).toHaveBeenCalledTimes(1);
    expect(canReload).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    allow = true;
    const retry = onBlocked.mock.calls[0]?.[0] as () => void;
    retry();
    await reloaded;
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(canReload).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('onBlocked 同步呼叫 retry：清掉 inFlight 後重走一輪並重整', async () => {
    recordFailure('modulepreload', '/assets/sync-retry.js');
    let allow = false;
    let startedRetry = false;
    let markReloaded: () => void = () => {};
    const reloaded = new Promise<void>((resolve) => {
      markReloaded = resolve;
    });
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn(() => {
      markReloaded();
    });
    const pending = refreshThenReload({
      fetchImpl,
      reload,
      online: () => true,
      canReload: () => allow,
      onBlocked: (retry) => {
        if (startedRetry) throw new Error('第二輪不該再被擋');
        startedRetry = true;
        allow = true;
        retry();
      },
    });
    await pending;
    await reloaded;
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('預設 canReload：beginSubmitting 期間被擋，出吐司、不重整、不出提示框', async () => {
    recordFailure('modulepreload', '/assets/sub.js');
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn();
    const pending = refreshThenReload({ fetchImpl, reload, online: () => true });
    const end = beginSubmitting('signup');
    try {
      await pending;
      expect(reload).not.toHaveBeenCalled();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(document.getElementById('sw-reload-deferred-prompt')).toBeNull();
      const busy = getToasts().filter((item) => item.message.includes('目前操作尚未完成'));
      expect(busy).toHaveLength(1);
    } finally {
      end();
    }
  });

  it('沒傳 reload 時改走測試掛勾；有傳則仍用傳入的', async () => {
    const hooked = vi.fn();
    _setRefreshReloadForTest(hooked);
    await refreshThenReload({ online: () => true });
    expect(hooked).toHaveBeenCalledTimes(1);

    _resetRefreshReloadForTest();
    const hookedAgain = vi.fn();
    const explicit = vi.fn();
    _setRefreshReloadForTest(hookedAgain);
    await refreshThenReload({ reload: explicit, online: () => true });
    expect(explicit).toHaveBeenCalledTimes(1);
    expect(hookedAgain).not.toHaveBeenCalled();
  });

  it('離線路徑不呼叫 canReload', async () => {
    recordFailure('modulepreload', '/assets/off-check.js');
    const canReload = vi.fn(() => false);
    const onBlocked = vi.fn();
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn();
    await refreshThenReload({ fetchImpl, reload, online: () => false, canReload, onBlocked });
    expect(canReload).not.toHaveBeenCalled();
    expect(onBlocked).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('沒有網址而直接重整：不呼叫 canReload', async () => {
    const canReload = vi.fn(() => false);
    const onBlocked = vi.fn();
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(''));
    const reload = vi.fn();
    await refreshThenReload({ fetchImpl, reload, online: () => true, canReload, onBlocked });
    expect(canReload).not.toHaveBeenCalled();
    expect(onBlocked).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('canReload 丟錯：不 reload、不 reject', async () => {
    recordFailure('modulepreload', '/assets/boom.js');
    const reload = vi.fn();
    const onBlocked = vi.fn();
    const pending = refreshThenReload({
      fetchImpl: async () => new Response(''),
      reload,
      online: () => true,
      canReload: () => {
        throw new Error('boom');
      },
      onBlocked,
    });
    await expect(pending).resolves.toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
    expect(onBlocked).toHaveBeenCalledTimes(1);
  });

  it('onBlocked 丟錯：不 reload、不 reject', async () => {
    recordFailure('modulepreload', '/assets/boom-block.js');
    const reload = vi.fn();
    const pending = refreshThenReload({
      fetchImpl: async () => new Response(''),
      reload,
      online: () => true,
      canReload: () => false,
      onBlocked: () => {
        throw new Error('nope');
      },
    });
    await expect(pending).resolves.toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('自動那一輪：等檔案恢復再重載', () => {
  const same = async (): Promise<boolean> => false;
  const html = (): Response => new Response('<!doctype html><script src="/assets/index-AAAAAAAA.js"></script>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
  const missing = (): Response => new Response('', { status: 404 });
  const ok = (): Response => new Response('x', { headers: { 'content-type': 'application/javascript' } });
  const auto = { auto: true, online: () => true, canReload: () => true } as const;
  /** 只回答本頁的程式檔；線上首頁與主程式照常讀得到。 */
  const page = (asset: (url: string) => Promise<Response>) => vi.fn<typeof fetch>((input) => (String(input) === '/' ? Promise.resolve(html()) : String(input).includes('index-AAAAAAAA') ? Promise.resolve(ok()) : asset(String(input))));
  /** 線上首頁與主程式的請求不算。 */
  const assets = (mock: { mock: { calls: unknown[][] } }): string[] => mock.mock.calls.map((call) => String(call[0])).filter((url) => url !== '/' && !url.includes('index-AAAAAAAA'));

  it('版本相同、檔案暫時缺：間隔逐次拉長再抓，恢復後才重載一次；已成功的不再抓', async () => {
    const bad = recordFailure('modulepreload', '/assets/a.js');
    const good = recordFailure('modulepreload', '/assets/b.js');
    let back = false;
    const fetchImpl = page(async (url) => (url === bad && !back ? missing() : ok()));
    const reload = vi.fn();
    const pending = refreshThenReload({ ...auto, fetchImpl, reload, versionChanged: same });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reload).not.toHaveBeenCalled();
    back = true;
    await vi.advanceTimersByTimeAsync(5_200);
    await pending;
    expect(reload).toHaveBeenCalledTimes(1);
    const calls = fetchImpl.mock.calls.map((call) => String(call[0]));
    expect(calls.filter((url) => url === good)).toHaveLength(1);
    // 約在 0、1、3、6、10、15、20 秒與恢復後那次。
    expect(calls.filter((url) => url === bad).length).toBeLessThanOrEqual(8);
  });

  it('一直缺：等滿 90 秒不重載，交給 onBlocked 一次', async () => {
    expect(AUTO_REFRESH_TIMEOUT_MS).toBe(180_000); // 總上限；還缺檔時 90 秒就停
    recordFailure('modulepreload', '/assets/gone.js');
    const reload = vi.fn();
    const onBlocked = vi.fn();
    const pending = refreshThenReload({ ...auto, fetchImpl: page(async () => missing()), reload, onBlocked, versionChanged: same });
    await vi.advanceTimersByTimeAsync(89_800);
    expect(onBlocked).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await pending;
    expect(onBlocked).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onBlocked).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('全部卡住沒回應：同樣 90 秒放棄，不重載', async () => {
    recordFailure('modulepreload', '/assets/hang.js');
    const reload = vi.fn();
    const onBlocked = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl: () => new Promise<Response>(() => undefined), reload, onBlocked, versionChanged: () => new Promise(() => undefined) });
    await vi.advanceTimersByTimeAsync(89_800);
    expect(onBlocked).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(onBlocked).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  describe('重載前確認線上這一版的檔案都在', () => {
    const PAGE = '<script type="module" crossorigin src="/assets/index-AAAAAAAA.js"></script><link rel="modulepreload" href="/assets/boot-BBBBBBBB.js">';
    const ENTRY = 'const d=["assets/TeamsPage-CCCCCCCC.js","assets/shared-DDDDDDDD.css"];import("./i18n-ja-EEEEEEEE.js")';
    /** gone：還沒到齊的檔名。回傳每次請求的「方法 網址」。 */
    const site = (gone: Set<string>, entryStatus = 200) => {
      const seen: string[] = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        const url = String(input);
        seen.push(`${init?.method ?? 'GET'} ${url}`);
        if (url === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
        if (url.endsWith('index-AAAAAAAA.js') && init?.method !== 'HEAD') return new Response(ENTRY, { status: entryStatus });
        return [...gone].some((name) => url.includes(name)) ? missing() : ok();
      };
      return { seen, fetchImpl };
    };

    it('已知缺的檔回來了、但下一頁要用的還沒到：等到都在才重載一次', async () => {
      const bad = recordFailure('modulepreload', '/assets/viewer-FFFFFFFF.js');
      const gone = new Set(['viewer-FFFFFFFF', 'TeamsPage-CCCCCCCC', 'i18n-ja-EEEEEEEE']);
      const { seen, fetchImpl } = site(gone);
      const reload = vi.fn();
      void refreshThenReload({ ...auto, fetchImpl, reload, versionChanged: same });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(seen).not.toContain('GET /'); // 已知的還沒到，不必問清單
      gone.delete('viewer-FFFFFFFF');
      await vi.advanceTimersByTimeAsync(5_000);
      expect(seen).toContain('HEAD /assets/TeamsPage-CCCCCCCC.js');
      expect(reload).not.toHaveBeenCalled();
      gone.delete('TeamsPage-CCCCCCCC');
      await vi.advanceTimersByTimeAsync(5_500);
      expect(reload).not.toHaveBeenCalled();
      gone.clear();
      await vi.advanceTimersByTimeAsync(5_500);
      expect(reload).toHaveBeenCalledTimes(1);
      // 確認過的不再問；只問在不在，不下載內容。
      for (const name of ['boot-BBBBBBBB.js', 'shared-DDDDDDDD.css']) expect(seen.filter((x) => x === `HEAD /assets/${name}`)).toHaveLength(1);
      expect(seen.filter((x) => x === `GET ${bad}`).length).toBeGreaterThan(1);
    });

    it('線上版本較新：新版檔案還沒到齊就先等，不立刻重載', async () => {
      recordFailure('modulepreload', '/assets/old-GGGGGGGG.js');
      const gone = new Set(['old-GGGGGGGG', 'TeamsPage-CCCCCCCC']);
      const reload = vi.fn();
      void refreshThenReload({ ...auto, fetchImpl: site(gone).fetchImpl, reload, versionChanged: async () => true });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(reload).not.toHaveBeenCalled();
      gone.delete('TeamsPage-CCCCCCCC');
      await vi.advanceTimersByTimeAsync(5_500);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it.each([['別的檔一直沒到', new Set(['shared-DDDDDDDD']), 200], ['讀不到清單', new Set<string>(), 500]])('%s：已知缺的都回來了，等滿 90 秒仍不重載', async (_name, gone, status) => {
      recordFailure('modulepreload', '/assets/viewer-FFFFFFFF.js');
      const reload = vi.fn();
      const onBlocked = vi.fn();
      void refreshThenReload({ ...auto, fetchImpl: site(gone, status).fetchImpl, reload, onBlocked, versionChanged: same });
      await vi.advanceTimersByTimeAsync(AUTO_REFRESH_TIMEOUT_MS + 500);
      expect(onBlocked).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();
    });

    it('清單查到一半卡住：不當成到齊；下一輪接著問沒確認的', async () => {
      recordFailure('modulepreload', '/assets/viewer-FFFFFFFF.js');
      const { seen, fetchImpl } = site(new Set());
      let stuck = true;
      const reload = vi.fn();
      void refreshThenReload({
        ...auto, reload, versionChanged: same,
        fetchImpl: (input, init) => (stuck && String(input).includes('shared-DDDDDDDD') ? new Promise<Response>(() => undefined) : fetchImpl(input, init)),
      });
      await vi.advanceTimersByTimeAsync(10_500);
      expect(reload).not.toHaveBeenCalled();
      stuck = false;
      // 有新確認、又沒缺檔：不休息就接著查，所以第二輪也是卡住時開始的，要再等一次單次上限與一次休息。
      await vi.advanceTimersByTimeAsync(11_000);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(seen.filter((x) => x === 'HEAD /assets/TeamsPage-CCCCCCCC.js')).toHaveLength(1);
    });

    it.each([[false, 2], [true, 1]])('確認清單期間才新失敗的檔也重新抓過才重載（已換版：%s）', async (changed, gets) => {
      recordFailure('modulepreload', '/assets/viewer-FFFFFFFF.js');
      const { seen, fetchImpl } = site(new Set());
      let late = '';
      const reload = vi.fn();
      let misses = 1;
      void refreshThenReload({
        ...auto, reload, versionChanged: async () => changed,
        fetchImpl: async (input, init) => {
          if (String(input) === '/' && !late) late = recordFailure('modulepreload', '/assets/shared-DDDDDDDD.css');
          const res = await fetchImpl(input, init);
          return init?.method !== 'HEAD' && String(input) === late && misses-- > 0 ? missing() : res;
        },
      });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(seen.filter((x) => x === `GET ${late}`)).toHaveLength(gets);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('確認期間又有 85 檔失敗：遇到缺檔就停，不每輪全部重問；期間換版就不等舊檔', async () => {
      recordFailure('modulepreload', '/assets/viewer-FFFFFFFF.js');
      const { seen, fetchImpl } = site(new Set(['lost']));
      let late = false;
      let changed = false;
      const reload = vi.fn();
      void refreshThenReload({
        ...auto, reload, versionChanged: async () => changed,
        fetchImpl: (input, init) => {
          if (String(input) === '/' && !late) {
            late = true;
            for (let i = 0; i < 85; i += 1) recordFailure('modulepreload', `/assets/lost${i}.js`);
          }
          return fetchImpl(input, init);
        },
      });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(reload).not.toHaveBeenCalled();
      expect(seen.length).toBeLessThanOrEqual(20 * 8 + 10);
      changed = true;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('最壞請求數：缺 85 檔一直沒到，90 秒內每輪最多 6 個缺檔', async () => {
      for (let i = 0; i < 85; i += 1) recordFailure('modulepreload', `/assets/lost${i}.js`);
      const { seen, fetchImpl } = site(new Set(['lost']));
      const versions = vi.fn(same);
      void refreshThenReload({ ...auto, fetchImpl, reload: vi.fn(), versionChanged: versions });
      await vi.advanceTimersByTimeAsync(AUTO_REFRESH_TIMEOUT_MS + 500);
      expect(versions.mock.calls.length).toBeLessThanOrEqual(21);
      expect(seen.length).toBeLessThanOrEqual(85 + 20 * 6);
    });

    it('登入回跳還在處理：等網址上的參數清掉或滿 10 秒才重載；轉交頁不等', async () => {
      for (const [search, wait] of [['?code=c1&state=s1&liffClientId=1', true], ['?code=c1&fcbHandoff=1', false]] as const) {
        _resetRefreshReloadForTest();
        history.replaceState(null, '', `/${search}`);
        recordFailure('modulepreload', '/assets/viewer-FFFFFFFF.js');
        const reload = vi.fn();
        void refreshThenReload({ ...auto, fetchImpl: site(new Set()).fetchImpl, reload, versionChanged: same });
        await vi.advanceTimersByTimeAsync(4_000);
        expect(reload).toHaveBeenCalledTimes(wait ? 0 : 1);
        history.replaceState(null, '', '/');
        await vi.advanceTimersByTimeAsync(1_500);
        expect(reload).toHaveBeenCalledTimes(1);
      }
      // 登入檔也缺、一直沒人接手：不空等到底。
      _resetRefreshReloadForTest();
      history.replaceState(null, '', '/?code=c1&state=s1&liffClientId=1');
      recordFailure('modulepreload', '/assets/viewer-FFFFFFFF.js');
      let at = '';
      void refreshThenReload({ ...auto, fetchImpl: site(new Set()).fetchImpl, reload: () => { at = location.search; }, versionChanged: same });
      await vi.advanceTimersByTimeAsync(9_000);
      expect(at).toBe('');
      expect(location.search).toContain('code=c1');
      await vi.advanceTimersByTimeAsync(1_500);
      expect(at).not.toContain('code=');
      expect(location.search).not.toContain('code=');
      history.replaceState(null, '', '/');
    });
  });

  it('線上版本較新（舊檔已刪）：第一輪刷新完、新版檔案都在就重載，不等舊檔恢復', async () => {
    recordFailure('modulepreload', '/assets/old.js');
    const fetchImpl = page(async () => missing());
    const reload = vi.fn();
    const pending = refreshThenReload({ ...auto, fetchImpl, reload, versionChanged: async () => true });
    await vi.advanceTimersByTimeAsync(500);
    await pending;
    expect(assets(fetchImpl)).toHaveLength(2); // 第一輪一次、重載前一次
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('等待途中才變成較新版本：確認後就重載', async () => {
    recordFailure('modulepreload', '/assets/old2.js');
    let changed = false;
    const reload = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl: page(async () => missing()), reload, versionChanged: async () => changed });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(reload).not.toHaveBeenCalled();
    changed = true;
    await vi.advanceTimersByTimeAsync(3_200);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // 真的讀 version.json：換版那幾秒各節點新舊交錯，新頁面會讀到舊版本號，那時檔案還沒到齊（2026-12-28 首頁太早重載）。
  it.each([
    ['較新：第一輪刷新完就重載', ['202612282309'], 500],
    ['相同：一直等、不重載', ['202612282154'], 0],
    ['較舊：一直等、不重載', ['202612282040'], 0],
    ['先讀到舊、後來讀到新：讀到新的那輪就重載', ['202612282040', '202612282040', '202612282309'], 4_000],
  ])('線上版本比本頁%s', async (_name, builds, reloadBy) => {
    setAppMetaForTest({ build: '202612282154' });
    let reads = 0;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ build: builds[Math.min(reads++, builds.length - 1)] })));
    recordFailure('modulepreload', '/assets/mixed.js');
    const reload = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl: page(async () => missing()), reload });
    if (!reloadBy) {
      await vi.advanceTimersByTimeAsync(AUTO_REFRESH_TIMEOUT_MS + 1_000);
      expect(reload).not.toHaveBeenCalled();
      return;
    }
    if (reloadBy > 500) {
      await vi.advanceTimersByTimeAsync(reloadBy - 1_200);
      expect(reload).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_200);
    } else await vi.advanceTimersByTimeAsync(reloadBy);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('版本讀取丟錯：當作相同，仍等檔案恢復', async () => {
    recordFailure('modulepreload', '/assets/v.js');
    let back = false;
    const reload = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl: page(async () => (back ? ok() : missing())), reload, versionChanged: async () => { throw new Error('x'); } });
    await vi.advanceTimersByTimeAsync(9_800);
    expect(reload).not.toHaveBeenCalled();
    back = true;
    await vi.advanceTimersByTimeAsync(5_200);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('預設讀 /version.json：build 不同就不等；讀不到、格式不對、相同都等', async () => {
    const cases: Array<[() => Response, boolean]> = [
      [() => new Response(JSON.stringify({ build: '202612281906' })), true],
      [() => new Response(JSON.stringify({ build: '202612280000' })), false],
      [() => new Response(JSON.stringify({ build: 'x' })), false],
      [html, false],
      [missing, false],
    ];
    setAppMetaForTest({ build: '202612280000' });
    try {
      for (const [version, quick] of cases) {
        _resetRefreshReloadForTest();
        _resetFailedPreloadsForTest();
        recordFailure('modulepreload', '/assets/d.js');
        const fetchMock = vi.fn<typeof fetch>(async (input) => (String(input) === '/version.json' ? version() : String(input) === '/' ? html() : String(input).includes('index-AAAAAAAA') ? ok() : missing()));
        vi.stubGlobal('fetch', fetchMock);
        const reload = vi.fn();
        void refreshThenReload({ ...auto, reload });
        await vi.advanceTimersByTimeAsync(500);
        expect(reload).toHaveBeenCalledTimes(quick ? 1 : 0);
        expect(fetchMock).toHaveBeenCalledWith('/version.json', expect.objectContaining({ cache: 'no-store' }));
      }
    } finally {
      setAppMetaForTest(null);
      vi.unstubAllGlobals();
    }
  });

  it('回 200 但內容是網頁（找不到檔的替代頁）：不算恢復', async () => {
    recordFailure('modulepreload', '/assets/h.js');
    let back = false;
    const reload = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl: page(async () => (back ? ok() : html())), reload, versionChanged: same });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(reload).not.toHaveBeenCalled();
    back = true;
    await vi.advanceTimersByTimeAsync(5_200);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('內容下載到一半斷掉：不算恢復', async () => {
    recordFailure('modulepreload', '/assets/half.js');
    const half = (): Response => {
      const res = ok();
      vi.spyOn(res, 'arrayBuffer').mockRejectedValue(new Error('cut'));
      return res;
    };
    const reload = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl: async () => half(), reload, versionChanged: same });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('等待中使用者自己按：馬上改走手動，只重載一次，自動那一輪不再動作', async () => {
    recordFailure('modulepreload', '/assets/m.js');
    const autoReload = vi.fn();
    const onBlocked = vi.fn();
    const first = refreshThenReload({ ...auto, fetchImpl: async () => missing(), reload: autoReload, onBlocked, versionChanged: same });
    await vi.advanceTimersByTimeAsync(2_000);
    const manualReload = vi.fn();
    const manualFetch = vi.fn<typeof fetch>(async () => missing());
    await refreshThenReload({ fetchImpl: manualFetch, reload: manualReload, online: () => true });
    expect(manualReload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    await first;
    expect(manualFetch).toHaveBeenCalledTimes(1);
    expect(manualReload).toHaveBeenCalledTimes(1);
    expect(autoReload).not.toHaveBeenCalled();
    expect(onBlocked).not.toHaveBeenCalled();
  });

  it('手動進行中自動又來：併進手動，不另開一輪', async () => {
    recordFailure('modulepreload', '/assets/n.js');
    const reload = vi.fn();
    const autoReload = vi.fn();
    const manual = refreshThenReload({ fetchImpl: () => new Promise<Response>(() => undefined), reload, online: () => true });
    expect(refreshThenReload({ ...auto, reload: autoReload, versionChanged: same })).toBe(manual);
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(autoReload).not.toHaveBeenCalled();
  });

  it('等待中開始輸入、離線或離站：取消並通知，之後不重載', async () => {
    for (const kind of ['input', 'offline', 'leaving'] as const) {
      _resetRefreshReloadForTest();
      _resetFailedPreloadsForTest();
      recordFailure('modulepreload', '/assets/w.js');
      let hit = false;
      const reload = vi.fn();
      const onBlocked = vi.fn();
      void refreshThenReload({
        auto: true, fetchImpl: async () => missing(), reload, onBlocked, versionChanged: same,
        online: () => !(kind === 'offline' && hit), canReload: () => !(kind === 'input' && hit),
      });
      await vi.advanceTimersByTimeAsync(1_500);
      hit = true;
      if (kind === 'leaving') markLeaving();
      await vi.advanceTimersByTimeAsync(LEAVING_MS + 1_500);
      expect(onBlocked, kind).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(reload, kind).not.toHaveBeenCalled();
    }
  });

  it('失敗超過 30 個也全部確認；等待中新失敗的也要等', async () => {
    const urls = Array.from({ length: 40 }, (_, i) => recordFailure('modulepreload', `/assets/q${i}.js`));
    let extra = '';
    const fetchImpl = page(async (url) => {
      // 最後一個確認時又有新的檔載入失敗。
      if (url === urls[39] && !extra) {
        const link = addLink('modulepreload', '/assets/new.js');
        link.dispatchEvent(new Event('error'));
        extra = link.href;
      }
      return ok();
    });
    const reload = vi.fn();
    const pending = refreshThenReload({ ...auto, fetchImpl, reload, versionChanged: same });
    await vi.advanceTimersByTimeAsync(500);
    await pending;
    expect(assets(fetchImpl)).toEqual([...urls, extra]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('前面幾個一直卡住：後面已恢復的檔也輪得到', async () => {
    const urls = Array.from({ length: 20 }, (_, i) => recordFailure('modulepreload', `/assets/s${i}.js`));
    const stuck = new Set(urls.slice(0, 6));
    const done: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>((input) => {
      if (stuck.has(String(input))) return new Promise<Response>(() => undefined);
      if (String(input) === '/') return Promise.resolve(html());
      if (String(input).includes('index-AAAAAAAA')) return Promise.resolve(ok());
      done.push(String(input));
      return Promise.resolve(ok());
    });
    const reload = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl, reload, versionChanged: same });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(done).toEqual(urls.slice(6));
    expect(reload).not.toHaveBeenCalled();
    stuck.clear();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('先前記到的檔馬上抓好，這次失敗的晚 20 毫秒才記到：也要抓到才重載', async () => {
    recordFailure('modulepreload', '/assets/before.js');
    const late = addLink('modulepreload', '/assets/this-time.js');
    const fetchImpl = page(async () => ok());
    const reload = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl, reload, versionChanged: same });
    await vi.advanceTimersByTimeAsync(20);
    expect(reload).not.toHaveBeenCalled();
    late.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(FAILED_WAIT_MS);
    expect(fetchImpl.mock.calls.map((call) => String(call[0]))).toContain(late.href);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('自動被手動取代、手動又不能重載：通知守門取消排程', async () => {
    recordFailure('modulepreload', '/assets/t.js');
    const onCancelled = vi.fn();
    const autoBlocked = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl: async () => missing(), reload: vi.fn(), versionChanged: same, onCancelled, onBlocked: autoBlocked });
    await vi.advanceTimersByTimeAsync(2_000);
    const reload = vi.fn();
    const onBlocked = vi.fn();
    await refreshThenReload({ fetchImpl: async () => missing(), reload, online: () => true, canReload: () => false, onBlocked });
    expect(onCancelled).toHaveBeenCalledTimes(1);
    expect(onBlocked).toHaveBeenCalledTimes(1);
    expect(autoBlocked).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('換版但舊檔全卡住：兩次各等 3 秒就不再等舊檔', async () => {
    recordFailure('modulepreload', '/assets/z.js');
    const reload = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl: page(() => new Promise<Response>(() => undefined)), reload, versionChanged: async () => true });
    await vi.advanceTimersByTimeAsync(5_900);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('同時最多抓 6 個檔', async () => {
    for (let i = 0; i < 20; i += 1) recordFailure('modulepreload', `/assets/p${i}.js`);
    let now = 0;
    let peak = 0;
    const fetchImpl = page(async () => {
      now += 1;
      peak = Math.max(peak, now);
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      now -= 1;
      return ok();
    });
    const reload = vi.fn();
    void refreshThenReload({ ...auto, fetchImpl, reload, versionChanged: same });
    await vi.advanceTimersByTimeAsync(500);
    expect(peak).toBe(6);
    expect(assets(fetchImpl)).toHaveLength(20);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

it('重載前一刻把開團專用網址換回來；自動與手動都一樣', async () => {
  const { createLanding } = await import('./create-landing');
  vi.useRealTimers();
  for (const auto of [true, false]) {
    history.replaceState(null, '', '/?utm_source=x');
    createLanding.url = '/create-event?utm_source=x';
    createLanding.at = Date.now();
    let seen = '';
    if (auto) recordFailure('modulepreload', '/assets/u.js');
    const fetchImpl = onlineSite();
    const deps = { auto, fetchImpl, versionChanged: async () => false, online: () => auto, reload: () => { seen = location.pathname + location.search; } };
    await refreshThenReload(deps);
    expect(seen).toBe('/create-event?utm_source=x');
  }
  createLanding.url = '';
  history.replaceState(null, '', '/');
});
