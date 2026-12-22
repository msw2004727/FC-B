import { afterEach, describe, expect, it, vi } from 'vitest';
import { _resetLeavingForTest, holdForSignIn, markLeaving } from './leaving';
import { reportClientError } from './error-report';
import {
  SW_ACTIVATE_WAIT_MS,
  SW_PROMPT_SEEN_KEY,
  SW_RELOAD_STALL_MS,
  _resetRuntimeConfigReportForTest,
  _resetSwPromptForTest,
  activateWaitingAndReload,
  bootSwAndForceUpdate,
  fetchOnlineBuild,
  fetchRuntimeConfig,
  handleSwWaiting,
  parseRuntimeConfig,
  parseVersionBuild,
  runSwControl,
  swReloadGate,
  type SwControlDeps,
  type SwWaitingDeps,
} from './sw-control';
import { ASSET_CACHE_NAME } from '../../scripts/sw-shell.ts';
import { toast } from '@/ui/Toast';

vi.mock('./error-report', () => ({
  reportClientError: vi.fn(),
}));

function deps(overrides: Partial<SwControlDeps> = {}): SwControlDeps & {
  unregister: ReturnType<typeof vi.fn>;
} {
  const unregister = vi.fn(async () => true);
  return {
    serviceWorker: {
      getRegistrations: async () => [{ unregister } as unknown as ServiceWorkerRegistration],
    },
    cacheStorage: {
      keys: async () => ['workbox-precache-v2', 'other'],
      delete: vi.fn(async () => true),
    },
    register: vi.fn(async () => {}),
    unregister,
    ...overrides,
  };
}

describe('parseRuntimeConfig', () => {
  afterEach(() => {
    _resetRuntimeConfigReportForTest();
    vi.mocked(reportClientError).mockClear();
  });

  it('欄位缺少時：SW 開啟、不強制重載、不回報', () => {
    expect(parseRuntimeConfig(null)).toEqual({ swEnabled: true, minBuild: 0 });
    expect(parseRuntimeConfig({})).toEqual({ swEnabled: true, minBuild: 0 });
    expect(parseRuntimeConfig({ minBuild: 0 })).toEqual({ swEnabled: true, minBuild: 0 });
    expect(reportClientError).not.toHaveBeenCalled();
  });

  it('只有明確 false 才關閉，12 位整數 minBuild 保留', () => {
    expect(parseRuntimeConfig({ swEnabled: false, minBuild: 202611111200 })).toEqual({
      swEnabled: false,
      minBuild: 202611111200,
    });
    expect(parseRuntimeConfig({ swEnabled: 'false', minBuild: 202611111200 }).swEnabled).toBe(true);
    expect(parseRuntimeConfig({ swEnabled: 'no', minBuild: 0 }).swEnabled).toBe(true);
  });

  it('上下界 12 位接受，11 位、13 位、小數、負數、字串、null 當 0 且每分頁只回報一次', () => {
    expect(parseRuntimeConfig({ minBuild: 100_000_000_000 }).minBuild).toBe(100_000_000_000);
    expect(parseRuntimeConfig({ minBuild: 999_999_999_999 }).minBuild).toBe(999_999_999_999);
    _resetRuntimeConfigReportForTest();
    vi.mocked(reportClientError).mockClear();
    const bad = [
      '202611111200',
      2026111112000,
      202611111200.5,
      -1,
      5,
      null,
      true,
    ];
    for (const minBuild of bad) {
      expect(parseRuntimeConfig({ swEnabled: true, minBuild }).minBuild).toBe(0);
    }
    expect(reportClientError).toHaveBeenCalledTimes(1);
    expect(vi.mocked(reportClientError).mock.calls[0]?.[0]).toBe('runtime-config');
  });
});

describe('fetchRuntimeConfig', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    _resetRuntimeConfigReportForTest();
    vi.mocked(reportClientError).mockClear();
  });

  it('200 且格式正確就回設定，並用 no-store', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.cache).toBe('no-store');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return {
        ok: true,
        json: async () => ({ swEnabled: false, minBuild: 202611111200 }),
      };
    }));
    await expect(fetchRuntimeConfig()).resolves.toEqual({ swEnabled: false, minBuild: 202611111200 });
  });

  it('非 200 或 JSON 壞回 null', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
    await expect(fetchRuntimeConfig()).resolves.toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => { throw new SyntaxError('bad'); },
    })));
    await expect(fetchRuntimeConfig()).resolves.toBeNull();
  });

  it('8 秒逾時回 null', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'));
      });
    })));
    const pending = fetchRuntimeConfig();
    await vi.advanceTimersByTimeAsync(7_999);
    let settled = false;
    void pending.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBeNull();
  });

  it('minBuild 是字串時回 minBuild 0 並回報，不是 null', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ swEnabled: true, minBuild: '202611111200' }),
    })));
    await expect(fetchRuntimeConfig()).resolves.toEqual({ swEnabled: true, minBuild: 0 });
    expect(reportClientError).toHaveBeenCalledTimes(1);
  });
});

describe('runSwControl', () => {
  it('正常：註冊 SW', async () => {
    const d = deps();
    expect(await runSwControl({ swEnabled: true, minBuild: 0 }, d)).toBe('registered');
    expect(d.register).toHaveBeenCalledTimes(1);
  });

  it('swEnabled=false：先解除註冊再清快取，不註冊', async () => {
    const order: string[] = [];
    const unregister = vi.fn(async () => {
      order.push('unregister');
      return true;
    });
    const d = deps({
      serviceWorker: {
        getRegistrations: async () => [{ unregister } as unknown as ServiceWorkerRegistration],
      },
      cacheStorage: {
        keys: async () => ['workbox-precache-v2', 'other'],
        delete: vi.fn(async () => {
          order.push('cache');
          return true;
        }),
      },
    });
    expect(await runSwControl({ swEnabled: false, minBuild: 202611111200 }, d)).toBe('disabled');
    expect(order).toEqual(['unregister', 'cache', 'cache']);
    expect(d.register).not.toHaveBeenCalled();
  });

  it('swEnabled=false：執行期快取 fcb-assets、fcb-pages 與預存一起清掉（全部清，不靠名單）', async () => {
    const del = vi.fn(async () => true);
    const d = deps({
      cacheStorage: {
        keys: async () => ['workbox-precache-v2-https://toosterx.com/', 'fcb-pages', ASSET_CACHE_NAME],
        delete: del,
      },
    });
    expect(await runSwControl({ swEnabled: false, minBuild: 0 }, d)).toBe('disabled');
    expect(del.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      'workbox-precache-v2-https://toosterx.com/',
      'fcb-pages',
      'fcb-assets',
    ]);
  });

  it('讀不到設定（用空設定）：照常註冊', async () => {
    const d = deps();
    expect(await runSwControl(parseRuntimeConfig(null), d)).toBe('registered');
    expect(d.register).toHaveBeenCalledTimes(1);
  });

  it('註冊失敗只記錄不丟錯', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const d = deps({ register: async () => { throw new Error('denied'); } });
    expect(await runSwControl({ swEnabled: true, minBuild: 0 }, d)).toBe('register-failed');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('沒有 serviceWorker 回 unsupported，不註冊也不清快取', async () => {
    const d = deps({ serviceWorker: null });
    expect(await runSwControl({ swEnabled: false, minBuild: 202611111200 }, d)).toBe('unsupported');
    expect(d.register).not.toHaveBeenCalled();
    expect(d.cacheStorage!.delete).not.toHaveBeenCalled();
  });

  it('高 minBuild 不再由 runSwControl 重載，仍註冊', async () => {
    const d = deps();
    expect(await runSwControl({ swEnabled: true, minBuild: 202611111200 }, d)).toBe('registered');
    expect(d.register).toHaveBeenCalledTimes(1);
  });
});

describe('bootSwAndForceUpdate', () => {
  it('沒有 SW 仍呼叫強制更新；chunk 丟錯不往外拋', async () => {
    const startForce = vi.fn(async () => {});
    await bootSwAndForceUpdate({
      config: { swEnabled: true, minBuild: 202611111200 },
      swSupported: false,
      swDeps: deps({ serviceWorker: null }),
      startForce,
    });
    expect(startForce).toHaveBeenCalledWith({ swEnabled: true, minBuild: 202611111200 });

    await expect(bootSwAndForceUpdate({
      config: null,
      swSupported: true,
      swDeps: deps(),
      startForce: async () => { throw new Error('chunk 404'); },
    })).resolves.toBeUndefined();
  });

  it('離線快取流程丟錯或一直沒結束，minBuild 檢查照樣啟動', async () => {
    const startForce = vi.fn(async () => {});
    const throwing = deps({
      serviceWorker: {
        getRegistrations: async () => { throw new Error('boom'); },
      },
    });
    await bootSwAndForceUpdate({
      config: { swEnabled: false, minBuild: 202611111200 },
      swSupported: true,
      swDeps: throwing,
      startForce,
    });
    expect(startForce).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    try {
      const hanging = vi.fn(async () => {});
      const stuck = deps({
        serviceWorker: { getRegistrations: () => new Promise<ServiceWorkerRegistration[]>(() => {}) },
      });
      const p = bootSwAndForceUpdate({
        config: { swEnabled: false, minBuild: 202611111200 },
        swSupported: true,
        swDeps: stuck,
        startForce: hanging,
      });
      await vi.advanceTimersByTimeAsync(8_001);
      await p;
      expect(hanging).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('swEnabled false 時先停用，然後才把同一份設定交給強制更新', async () => {
    const order: string[] = [];
    const unregister = vi.fn(async () => {
      order.push('unregister');
      return true;
    });
    const d = deps({
      serviceWorker: {
        getRegistrations: async () => [{ unregister } as unknown as ServiceWorkerRegistration],
      },
      cacheStorage: {
        keys: async () => ['only'],
        delete: vi.fn(async () => {
          order.push('cache');
          return true;
        }),
      },
    });
    await bootSwAndForceUpdate({
      config: { swEnabled: false, minBuild: 202611111200 },
      swSupported: true,
      swDeps: d,
      startForce: () => { order.push('force'); },
    });
    expect(order).toEqual(['unregister', 'cache', 'force']);
    expect(d.register).not.toHaveBeenCalled();
  });

  it('設定為 null 時有 SW 仍註冊，並把 null 交給強制更新', async () => {
    const d = deps();
    const startForce = vi.fn();
    await bootSwAndForceUpdate({
      config: null,
      swSupported: true,
      swDeps: d,
      startForce,
    });
    expect(d.register).toHaveBeenCalledTimes(1);
    expect(startForce).toHaveBeenCalledWith(null);
  });
});

describe('parseVersionBuild／fetchOnlineBuild', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('只接受 12 位數字（字串或整數）', () => {
    expect(parseVersionBuild({ build: '202612141200' })).toBe(202612141200);
    expect(parseVersionBuild({ build: 202612141200 })).toBe(202612141200);
    for (const build of ['20261214120', '2026121412000', '', 'abc', null, undefined, 202612141200.5, -1, true]) {
      expect(parseVersionBuild({ build })).toBeNull();
    }
    expect(parseVersionBuild(null)).toBeNull();
    expect(parseVersionBuild('202612141200')).toBeNull();
  });

  it('用 no-store 讀 /version.json；非 200、JSON 壞、網路錯都回 null', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('/version.json');
      expect(init?.cache).toBe('no-store');
      return { ok: true, json: async () => ({ version: 'x', build: '202612141200', sha: 'abc' }) };
    }));
    await expect(fetchOnlineBuild()).resolves.toBe(202612141200);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ build: '202612141200' }) })));
    await expect(fetchOnlineBuild()).resolves.toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => { throw new SyntaxError('bad'); } })));
    await expect(fetchOnlineBuild()).resolves.toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await expect(fetchOnlineBuild()).resolves.toBeNull();
  });
});

describe('handleSwWaiting', () => {
  const OWN = 202612141200;
  const OLD_SW = { id: 'old' };
  const NEW_SW = { id: 'new' };

  function memorySession(): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => { data.set(k, v); },
    };
  }

  function waitingDeps(overrides: Partial<SwWaitingDeps> = {}) {
    let prompt: { onReload: () => void; onLater: () => void } | null = null;
    let current: unknown = OLD_SW;
    const base = {
      controller: () => current,
      ownBuild: () => OWN,
      fetchOnlineBuild: vi.fn(async () => OWN + 1),
      session: memorySession(),
      showPrompt: vi.fn((onReload: () => void, onLater: () => void) => { prompt = { onReload, onLater }; }),
      skipWaiting: vi.fn(),
      onControllerChange: vi.fn((_cb: () => void) => () => {}),
      isBusy: () => false,
      onIdle: (_cb: () => void) => () => {},
      canReload: () => true,
      onBlocked: vi.fn(),
      reload: vi.fn(),
      ...overrides,
    };
    return { d: base, prompt: () => prompt, switchController: (sw: unknown) => { current = sw; } };
  }

  afterEach(() => {
    _resetSwPromptForTest();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('線上 build 較大：提示', async () => {
    const { d } = waitingDeps();
    await expect(handleSwWaiting(d)).resolves.toBe('prompted');
    expect(d.showPrompt).toHaveBeenCalledTimes(1);
  });

  it('線上 build 相等或較小：不提示', async () => {
    for (const online of [OWN, OWN - 1]) {
      const { d } = waitingDeps({ fetchOnlineBuild: vi.fn(async () => online) });
      await expect(handleSwWaiting(d)).resolves.toBe('not-newer');
      expect(d.showPrompt).not.toHaveBeenCalled();
    }
  });

  it('讀取失敗：不提示並 console.warn；自己的 build 讀不到（0）：不提示', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failed = waitingDeps({ fetchOnlineBuild: vi.fn(async () => null) });
    await expect(handleSwWaiting(failed.d)).resolves.toBe('not-newer');
    expect(failed.d.showPrompt).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    const noMeta = waitingDeps({ ownBuild: () => 0 });
    await expect(handleSwWaiting(noMeta.d)).resolves.toBe('not-newer');
    expect(noMeta.d.showPrompt).not.toHaveBeenCalled();
  });

  it('沒有舊 controller：不讀 version.json、不提示', async () => {
    const { d } = waitingDeps({ controller: () => null });
    await expect(handleSwWaiting(d)).resolves.toBe('no-controller');
    expect(d.fetchOnlineBuild).not.toHaveBeenCalled();
    expect(d.showPrompt).not.toHaveBeenCalled();
  });

  it('按「稍後」後同一 build 與較舊 build 同一分頁不再提示；更新的 build 仍提示', async () => {
    const session = memorySession();
    const first = waitingDeps({ session });
    await handleSwWaiting(first.d);
    first.prompt()!.onLater();
    expect(session.data.get(SW_PROMPT_SEEN_KEY)).toBe(String(OWN + 1));

    const again = waitingDeps({ session });
    await expect(handleSwWaiting(again.d)).resolves.toBe('seen');
    expect(again.d.showPrompt).not.toHaveBeenCalled();

    session.data.set(SW_PROMPT_SEEN_KEY, String(OWN + 5));
    const older = waitingDeps({ session, fetchOnlineBuild: vi.fn(async () => OWN + 3) });
    await expect(handleSwWaiting(older.d)).resolves.toBe('seen');

    const newer = waitingDeps({ session, fetchOnlineBuild: vi.fn(async () => OWN + 6) });
    await expect(handleSwWaiting(newer.d)).resolves.toBe('prompted');
  });

  it('記錄值壞掉（非數字）時照常提示', async () => {
    const session = memorySession();
    session.data.set(SW_PROMPT_SEEN_KEY, 'garbage');
    const { d } = waitingDeps({ session });
    await expect(handleSwWaiting(d)).resolves.toBe('prompted');
  });

  it('按「現在更新」也記下該 build；只顯示不按則不記', async () => {
    const session = memorySession();
    const shown = waitingDeps({ session });
    await handleSwWaiting(shown.d);
    expect(session.data.has(SW_PROMPT_SEEN_KEY)).toBe(false);
    vi.useFakeTimers();
    shown.prompt()!.onReload();
    expect(session.data.get(SW_PROMPT_SEEN_KEY)).toBe(String(OWN + 1));
    const again = waitingDeps({ session });
    await expect(handleSwWaiting(again.d)).resolves.toBe('seen');
  });

  it('新 SW 在按下前已接管：按「現在更新」立刻 reload，不等 3 秒', async () => {
    const w = waitingDeps();
    await handleSwWaiting(w.d);
    w.switchController(NEW_SW);
    vi.useFakeTimers();
    w.prompt()!.onReload();
    expect(w.d.reload).toHaveBeenCalledTimes(1);
    expect(w.d.onControllerChange).not.toHaveBeenCalled();
  });

  it('reload 後頁面還在（beforeunload 被取消）：10 秒後重新顯示提示，再按可再 reload', async () => {
    const w = waitingDeps();
    await handleSwWaiting(w.d);
    vi.useFakeTimers();
    w.prompt()!.onReload();
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS);
    expect(w.d.reload).toHaveBeenCalledTimes(1);
    expect(w.d.showPrompt).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SW_RELOAD_STALL_MS);
    expect(w.d.showPrompt).toHaveBeenCalledTimes(2);
    w.prompt()!.onReload();
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS);
    expect(w.d.reload).toHaveBeenCalledTimes(2);
  });

  it('按「現在更新」先收掉輸入框焦點：正式閘門因此放行並 reload', async () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    expect(swReloadGate.canReload()).toBe(false);
    try {
      const w = waitingDeps({ ...swReloadGate });
      await handleSwWaiting(w.d);
      w.switchController(NEW_SW);
      vi.useFakeTimers();
      w.prompt()!.onReload();
      expect(document.activeElement).not.toBe(input);
      expect(w.d.reload).toHaveBeenCalledTimes(1);
    } finally {
      input.remove();
    }
  });

  it('sessionStorage 讀寫丟錯：照樣提示、按鈕不丟錯', async () => {
    const broken = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
    };
    const { d, prompt } = waitingDeps({ session: broken });
    await expect(handleSwWaiting(d)).resolves.toBe('prompted');
    expect(() => prompt()!.onLater()).not.toThrow();
  });
});

describe('swReloadGate（正式環境閘門）', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('沒有彈窗與表單編輯時放行；提示框本身（role=status）不擋', () => {
    expect(swReloadGate.canReload()).toBe(true);
    const prompt = document.createElement('div');
    prompt.id = 'sw-reload-deferred-prompt';
    prompt.setAttribute('role', 'status');
    prompt.className = 'sw-reload-fx';
    document.body.appendChild(prompt);
    expect(swReloadGate.canReload()).toBe(true);
  });

  it('表單 sheet 開著時擋', () => {
    for (const html of [
      '<div class="edu-session-form-overlay"></div>',
      '<div class="edu-cp-form-v2"></div>',
      '<div id="create-event-type-sheet"></div>',
      '<div role="dialog" aria-modal="true"></div>',
    ]) {
      document.body.innerHTML = html;
      expect(swReloadGate.canReload()).toBe(false);
    }
  });

  it('data-form-dirty 時擋；輸入框聚焦時擋、blur 後放行', () => {
    document.body.innerHTML = '<form data-form-dirty="true"></form>';
    expect(swReloadGate.canReload()).toBe(false);
    document.body.innerHTML = '<input id="x" />';
    const input = document.getElementById('x') as HTMLInputElement;
    input.focus();
    expect(swReloadGate.canReload()).toBe(false);
    input.blur();
    expect(swReloadGate.canReload()).toBe(true);
  });

  it('被擋時出既有的忙碌吐司', () => {
    const show = vi.spyOn(toast, 'show');
    swReloadGate.onBlocked();
    expect(show).toHaveBeenCalledTimes(1);
  });
});

describe('activateWaitingAndReload', () => {
  afterEach(() => {
    _resetSwPromptForTest();
    vi.useRealTimers();
  });

  /** listener 在取消訂閱後仍留著，才測得到 finish 的防重入。 */
  function activateDeps(opts: { busy?: boolean; dirty?: boolean } = {}) {
    const listeners: Array<() => void> = [];
    const idle: Array<() => void> = [];
    const unsubscribe = vi.fn();
    const order: string[] = [];
    const state = { busy: opts.busy ?? false, dirty: opts.dirty ?? false };
    return {
      order,
      unsubscribe,
      state,
      fire: () => { listeners.forEach((cb) => cb()); },
      fireIdle: () => { idle.forEach((cb) => cb()); },
      d: {
        skipWaiting: vi.fn(() => { order.push('skip'); }),
        onControllerChange: vi.fn((cb: () => void) => { order.push('subscribe'); listeners.push(cb); return unsubscribe; }),
        isBusy: () => state.busy,
        onIdle: vi.fn((cb: () => void) => { idle.push(cb); return () => {}; }),
        canReload: () => !state.dirty,
        onBlocked: vi.fn(),
        reload: vi.fn(() => { order.push('reload'); }),
      },
    };
  }

  it('先訂閱再送 skipWaiting；controllerchange 先到就 reload 一次，重複事件與逾時都不再 reload', async () => {
    vi.useFakeTimers();
    const a = activateDeps();
    activateWaitingAndReload(a.d);
    expect(a.order).toEqual(['subscribe', 'skip']);
    expect(a.d.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    a.fire();
    expect(a.d.reload).toHaveBeenCalledTimes(1);
    expect(a.unsubscribe).toHaveBeenCalledTimes(1);
    a.fire();
    a.fire();
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS * 2);
    expect(a.d.reload).toHaveBeenCalledTimes(1);
  });

  it('沒有 controllerchange：3 秒逾時才 reload 一次，之後的 controllerchange 不再 reload', async () => {
    vi.useFakeTimers();
    const a = activateDeps();
    activateWaitingAndReload(a.d);
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS - 1);
    expect(a.d.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(a.d.reload).toHaveBeenCalledTimes(1);
    expect(a.unsubscribe).toHaveBeenCalledTimes(1);
    a.fire();
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS);
    expect(a.d.reload).toHaveBeenCalledTimes(1);
  });

  it('同一分頁重複呼叫（連按、第二次 waiting）只 reload 一次', async () => {
    vi.useFakeTimers();
    const a = activateDeps();
    const b = activateDeps();
    activateWaitingAndReload(a.d);
    activateWaitingAndReload(b.d);
    expect(b.d.skipWaiting).not.toHaveBeenCalled();
    expect(b.d.onControllerChange).not.toHaveBeenCalled();
    a.fire();
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS * 2);
    expect(a.d.reload).toHaveBeenCalledTimes(1);
    expect(b.d.reload).not.toHaveBeenCalled();
  });

  it('skipWaiting 丟錯：仍在逾時後 reload', async () => {
    vi.useFakeTimers();
    const a = activateDeps();
    a.d.skipWaiting.mockImplementation(() => { throw new Error('no waiting'); });
    expect(() => activateWaitingAndReload(a.d)).not.toThrow();
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS);
    expect(a.d.reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['離站', markLeaving],
    ['登入', () => { holdForSignIn(); }],
  ])('等接管期間開始%s：先不 reload，結束後 1 秒內 reload 一次', async (_name, begin) => {
    vi.useFakeTimers();
    const a = activateDeps();
    activateWaitingAndReload(a.d);
    begin();
    a.fire();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(a.d.reload).not.toHaveBeenCalled();
    _resetLeavingForTest();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.d.reload).toHaveBeenCalledTimes(1);
  });

  it('接管時正在送出：不 reload，送出結束（onIdle）才 reload 一次', async () => {
    vi.useFakeTimers();
    const a = activateDeps({ busy: true });
    activateWaitingAndReload(a.d);
    a.fire();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(a.d.reload).not.toHaveBeenCalled();
    expect(a.d.onIdle).toHaveBeenCalledTimes(1);
    a.state.busy = false;
    a.fireIdle();
    expect(a.d.reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    a.fireIdle();
    expect(a.d.reload).toHaveBeenCalledTimes(1);
  });

  it('只有 DOM 標記送出中（不經計數器）：每秒重查，解除後 reload', async () => {
    vi.useFakeTimers();
    const a = activateDeps({ busy: true });
    activateWaitingAndReload(a.d);
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS + 2_000);
    expect(a.d.reload).not.toHaveBeenCalled();
    a.state.busy = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.d.reload).toHaveBeenCalledTimes(1);
  });

  it('reload 後頁面還在：SW_RELOAD_STALL_MS 後呼叫 reshow 並重新開放', async () => {
    vi.useFakeTimers();
    const reshow = vi.fn();
    const a = activateDeps();
    activateWaitingAndReload({ ...a.d, reshow });
    a.fire();
    expect(a.d.reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SW_RELOAD_STALL_MS - 1);
    expect(reshow).not.toHaveBeenCalled();
    const blocked = activateDeps();
    activateWaitingAndReload(blocked.d);
    expect(blocked.d.skipWaiting).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reshow).toHaveBeenCalledTimes(1);
    const again = activateDeps();
    activateWaitingAndReload(again.d);
    expect(again.d.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('reload 後頁面已卸載（pagehide）：取消停滯計時，不再 reshow', async () => {
    vi.useFakeTimers();
    const reshow = vi.fn();
    const a = activateDeps();
    activateWaitingAndReload({ ...a.d, reshow });
    a.fire();
    expect(a.d.reload).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(SW_RELOAD_STALL_MS * 2);
    expect(reshow).not.toHaveBeenCalled();
  });

  it('進 bfcache（pagehide persisted）：不取消停滯計時，還原後照樣 reshow 並重新開放', async () => {
    vi.useFakeTimers();
    const reshow = vi.fn();
    const a = activateDeps();
    activateWaitingAndReload({ ...a.d, reshow });
    a.fire();
    window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    await vi.advanceTimersByTimeAsync(SW_RELOAD_STALL_MS);
    expect(reshow).toHaveBeenCalledTimes(1);
    const again = activateDeps();
    activateWaitingAndReload(again.d);
    expect(again.d.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('表單編輯中（canReload 為假）：不 reload，出吐司、reshow 並重新開放，之後可再按', async () => {
    vi.useFakeTimers();
    const reshow = vi.fn();
    const a = activateDeps({ dirty: true });
    activateWaitingAndReload({ ...a.d, reshow });
    a.fire();
    expect(a.d.reload).not.toHaveBeenCalled();
    expect(a.d.onBlocked).toHaveBeenCalledTimes(1);
    expect(reshow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SW_RELOAD_STALL_MS * 2);
    expect(a.d.reload).not.toHaveBeenCalled();
    expect(reshow).toHaveBeenCalledTimes(1);
    a.state.dirty = false;
    activateWaitingAndReload({ ...a.d, reshow });
    expect(a.d.skipWaiting).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS);
    expect(a.d.reload).toHaveBeenCalledTimes(1);
  });

  it('送出結束後才發現表單編輯中：同樣不 reload、出吐司', async () => {
    vi.useFakeTimers();
    const a = activateDeps({ busy: true, dirty: true });
    activateWaitingAndReload(a.d);
    a.fire();
    a.state.busy = false;
    a.fireIdle();
    expect(a.d.reload).not.toHaveBeenCalled();
    expect(a.d.onBlocked).toHaveBeenCalledTimes(1);
  });

  it('訂閱 controllerchange 丟錯：不往外拋，3 秒逾時照樣 reload', async () => {
    vi.useFakeTimers();
    const a = activateDeps();
    a.d.onControllerChange.mockImplementation(() => { throw new Error('no sw'); });
    expect(() => activateWaitingAndReload(a.d)).not.toThrow();
    expect(a.d.skipWaiting).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SW_ACTIVATE_WAIT_MS);
    expect(a.d.reload).toHaveBeenCalledTimes(1);
  });

  it('alreadySwitched 為真：不訂閱、不送 skipWaiting，立刻 reload', () => {
    const a = activateDeps();
    activateWaitingAndReload({ ...a.d, alreadySwitched: () => true });
    expect(a.d.reload).toHaveBeenCalledTimes(1);
    expect(a.d.onControllerChange).not.toHaveBeenCalled();
    expect(a.d.skipWaiting).not.toHaveBeenCalled();
  });
});
