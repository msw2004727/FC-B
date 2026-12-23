// Service Worker 註冊與遠端開關，以及強制更新的啟動點（UPD-1b）。
//
// 開機後（首屏 render 之後，不擋畫面）讀 /runtime-config.json（Cloudflare 以 no-store 回應）：
// - swEnabled === false：解除所有 SW 註冊並清掉快取。這不再讓 minBuild 失效。
// - 沒有 serviceWorker 的瀏覽器仍讀設定、仍啟動強制更新。
// - minBuild 的判斷在 force-update（load 後動態載入），不在這裡重載。
// - 讀不到設定：不改變現狀，有 SW 就照常註冊；強制更新這次不做。
// 只在正式打包執行；開發與測試環境不註冊。

import { mustDeferReload } from './leaving';
import { readAppBuildId } from './app-meta';
import { reportClientError } from './error-report';
import { dismissForcedUpdatePrompt, evaluateReloadSafety, showReloadBusyToast, showSwReloadPrompt } from './reload-safety';
import { isSubmitting, onSubmittingIdle } from './submit-guard';

const RUNTIME_CONFIG_URL = '/runtime-config.json';
const SW_URL = '/sw.js';
const FETCH_TIMEOUT_MS = 8_000;
const MIN_BUILD_FLOOR = 100_000_000_000;
const MIN_BUILD_CEILING = 999_999_999_999;

export interface RuntimeConfig {
  swEnabled: boolean;
  minBuild: number;
}

export interface SwControlDeps {
  serviceWorker: Pick<ServiceWorkerContainer, 'getRegistrations'> | null;
  cacheStorage: Pick<CacheStorage, 'keys' | 'delete'> | null;
  register: () => Promise<void>;
}

let runtimeConfigReported = false;

/** 測試清掉「每個分頁只回報一次」的旗標。 */
export function _resetRuntimeConfigReportForTest(): void {
  runtimeConfigReported = false;
}

function reportBadMinBuild(raw: unknown): void {
  if (runtimeConfigReported) return;
  runtimeConfigReported = true;
  reportClientError('runtime-config', new Error(`minBuild 格式無效：${String(raw)}`));
}

function readMinBuild(raw: unknown): number {
  if (raw === undefined) return 0;
  if (
    typeof raw === 'number'
    && Number.isInteger(raw)
    && (raw === 0 || (raw >= MIN_BUILD_FLOOR && raw <= MIN_BUILD_CEILING))
  ) {
    return raw;
  }
  reportBadMinBuild(raw);
  return 0;
}

/** 設定檔欄位缺少或型別不對時取安全預設：SW 開啟、不強制重載。壞的 minBuild 當 0 並每分頁回報一次。 */
export function parseRuntimeConfig(raw: unknown): RuntimeConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    swEnabled: obj['swEnabled'] !== false,
    minBuild: readMinBuild(obj['minBuild']),
  };
}

/** 失敗（離線、逾時、非 200、JSON 壞）回 null。成功回 parse 後的設定。 */
export async function fetchRuntimeConfig(timeoutMs = FETCH_TIMEOUT_MS): Promise<RuntimeConfig | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(RUNTIME_CONFIG_URL, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) return null;
    try {
      return parseRuntimeConfig(await res.json());
    } catch {
      return null;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 先取消全部註冊，再刪全部 caches。沒有 SW 時只清快取（有的話）。 */
export async function disableServiceWorker(deps: SwControlDeps): Promise<void> {
  const registrations = deps.serviceWorker ? await deps.serviceWorker.getRegistrations() : [];
  await Promise.all(registrations.map((registration) => registration.unregister()));
  if (deps.cacheStorage) {
    const keys = await deps.cacheStorage.keys();
    await Promise.all(keys.map((key) => deps.cacheStorage!.delete(key)));
  }
}

/** 回傳採取的動作。minBuild 不在這裡處理。serviceWorker 為 null 回 unsupported。 */
export async function runSwControl(
  config: RuntimeConfig,
  deps: SwControlDeps,
): Promise<'disabled' | 'registered' | 'register-failed' | 'unsupported'> {
  if (!deps.serviceWorker) return 'unsupported';
  if (!config.swEnabled) {
    await disableServiceWorker(deps);
    return 'disabled';
  }
  try {
    await deps.register();
    return 'registered';
  } catch (err) {
    console.warn('[sw] 註冊失敗', err);
    return 'register-failed';
  }
}

/** 離線快取流程最多等這麼久，之後不論結果都啟動 minBuild 檢查。 */
const SW_BOOT_WAIT_MS = 8_000;

export interface SwForceBootInput {
  config: RuntimeConfig | null;
  swSupported: boolean;
  swDeps: SwControlDeps;
  /** 動態載入 force-update 並啟動。失敗由呼叫端的 try 吃掉。 */
  startForce: (config: RuntimeConfig | null) => Promise<void> | void;
}

/**
 * load 之後的順序：先處理 swEnabled（停用要等完），再啟動強制更新。
 * 沒有 SW 仍啟動強制更新。startForce 丟錯（chunk 404）不得往外拋。
 */
export async function bootSwAndForceUpdate(input: SwForceBootInput): Promise<void> {
  if (input.swSupported) {
    try {
      // 停用／註冊卡住或丟錯時，minBuild 檢查照樣要啟動（不得被離線快取流程擋住）
      await Promise.race([
        runSwControl(input.config ?? parseRuntimeConfig(null), input.swDeps),
        new Promise<void>((resolve) => setTimeout(resolve, SW_BOOT_WAIT_MS)),
      ]);
    } catch (err) {
      console.warn('[sw] 啟動流程失敗，仍檢查 minBuild', err);
    }
  }
  try {
    await input.startForce(input.config);
  } catch {
    // chunk 失敗由 chunk-reload 接手；不得丟錯
  }
}

function liveSwDeps(register: () => Promise<void>): SwControlDeps {
  return {
    serviceWorker: typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? navigator.serviceWorker
      : null,
    cacheStorage: typeof caches === 'undefined' ? null : caches,
    register,
  };
}

// ---- SW 等待中的「有新版本」提示 ----
// 取代：原本收到 waiting 就提示、「現在更新」送出 skipWaiting 後立刻 reload。開頁拿到的已是最新 HTML 也會跳、
// 按了更新又被同一個等待中的 SW 再觸發一次。改成只在線上 build 比自己新才提示，並等新 SW 接管後才 reload。

const VERSION_URL = '/version.json';
/** sessionStorage：本分頁已按過「稍後」或「現在更新」的線上 build（R-UPD-043）。 */
export const SW_PROMPT_SEEN_KEY = 'fcb:sw-prompt-seen';
/** 「現在更新」最多等新 SW 接管這麼久，之後不論結果都 reload。 */
export const SW_ACTIVATE_WAIT_MS = 3_000;

/** version.json 的 build：只接受 12 位數字（字串或整數），其餘回 null。 */
export function parseVersionBuild(raw: unknown): number | null {
  const build = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['build'] : undefined;
  const text = typeof build === 'number' && Number.isInteger(build) ? String(build) : build;
  if (typeof text !== 'string' || !/^\d{12}$/.test(text)) return null;
  return Number(text);
}

/** 以 no-store 讀線上 /version.json 的 build。失敗、逾時、格式不對都回 null。 */
export async function fetchOnlineBuild(timeoutMs = FETCH_TIMEOUT_MS): Promise<number | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(VERSION_URL, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) return null;
    return parseVersionBuild(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** reload 之後頁面還在（beforeunload 被使用者取消等）就重新開放「現在更新」並再顯示提示。 */
export const SW_RELOAD_STALL_MS = 10_000;
/** 送出中延後 reload 時，除了 onSubmittingIdle 之外每隔這麼久再查一次（DOM 上的 data-submitting 不經計數器）。 */
const SW_BUSY_RECHECK_MS = 1_000;

export interface SwWaitingDeps {
  /** 目前控制本頁的 SW（navigator.serviceWorker.controller），沒有回 null。 */
  controller: () => unknown;
  /** 本頁自己的 build，只讀 index.html 的 meta（R-UPD-033）。 */
  ownBuild: () => number;
  fetchOnlineBuild: () => Promise<number | null>;
  session: Pick<Storage, 'getItem' | 'setItem'> | null;
  showPrompt: (onReload: () => void, onLater: () => void) => void;
  skipWaiting: () => void;
  /** 訂閱 controllerchange，回傳取消訂閱。 */
  onControllerChange: (cb: () => void) => () => void;
  /** 送出中（isSubmitting 或 [data-submitting="true"]）：不得 reload（R-UPD-032／048）。 */
  isBusy: () => boolean;
  /** 送出計數回到 0 時呼叫，回傳取消函式（submit-guard 的 onSubmittingIdle）。 */
  onIdle: (cb: () => void) => () => void;
  /** 不忙之後還能不能 reload（表單編輯中等，同 evaluateReloadSafety）。 */
  canReload: () => boolean;
  /** 表單編輯中不 reload 時的提示（showReloadBusyToast）。 */
  onBlocked: () => void;
  reload: () => void;
}

export type SwActivateDeps = Pick<SwWaitingDeps, 'skipWaiting' | 'onControllerChange' | 'isBusy' | 'onIdle' | 'canReload' | 'onBlocked' | 'reload'> & {
  /** 新 SW 已經接管（控制本頁的 SW 已不是提示當時那支）：不必再等 controllerchange。 */
  alreadySwitched?: () => boolean;
  /** 這一輪沒換成頁面（表單編輯中被擋、或 reload 後頁面還在）時重新顯示提示，讓使用者能再按。 */
  reshow?: () => void;
};

/**
 * 正式環境「現在更新」的重載閘門。彈窗與表單 sheet、表單編輯（data-form-dirty、聚焦輸入框等）照
 * evaluateReloadSafety 擋（提示框本身是 role=status，不算彈窗）；不看所在頁：離線時導覽走 NetworkFirst
 * 退回快取，不會掉到離線頁。
 */
export const swReloadGate: Pick<SwWaitingDeps, 'canReload' | 'onBlocked'> = {
  canReload: () => evaluateReloadSafety({ ignorePageSafety: true }).safe,
  onBlocked: showReloadBusyToast,
};

export type SwWaitingResult = 'no-controller' | 'not-newer' | 'seen' | 'prompted';

let swReloadStarted = false;

/** 測試清掉「本分頁已開始換版重載」的旗標。 */
export function _resetSwPromptForTest(): void {
  swReloadStarted = false;
}

function readSeen(session: SwWaitingDeps['session']): string | null {
  try {
    return session?.getItem(SW_PROMPT_SEEN_KEY) ?? null;
  } catch {
    return null;
  }
}

function markSeen(session: SwWaitingDeps['session'], build: number): void {
  try {
    session?.setItem(SW_PROMPT_SEEN_KEY, String(build));
  } catch {
    // 寫不進去就只是可能再提示一次
  }
}

/**
 * 送出中就延後到閒置（onIdle 或每秒重查）；表單編輯中不 reload，出吐司並重新開放；
 * 其餘 reload，之後頁面還在就重新開放。
 */
function reloadWhenIdle(deps: SwActivateDeps): void {
  let unsubscribeIdle: () => void = () => {};
  let recheck: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  const reopen = (): void => {
    swReloadStarted = false;
    deps.reshow?.();
  };
  const attempt = (): void => {
    if (settled) return;
    // 登入中或離站中也先等：重整會蓋掉要去的 LINE 登入頁（顧問 §3.2080 第七點）。
    if (deps.isBusy() || mustDeferReload()) {
      clearTimeout(recheck);
      recheck = setTimeout(attempt, SW_BUSY_RECHECK_MS);
      return;
    }
    settled = true;
    unsubscribeIdle();
    clearTimeout(recheck);
    if (!deps.canReload()) {
      deps.onBlocked();
      reopen();
      return;
    }
    deps.reload();
    // reload 被呼叫不代表頁面已換掉（beforeunload 被取消）；過一段時間還在就重新開放（同 chunk-reload 的停滯計時）。
    // 頁面已在卸載（pagehide）就取消，慢網路導覽途中不再跳提示；進 bfcache（persisted）則保留，還原後照樣重新開放。
    const stall = setTimeout(() => {
      removeEventListener('pagehide', cancel);
      reopen();
    }, SW_RELOAD_STALL_MS);
    const cancel = (e: PageTransitionEvent): void => {
      if (!e.persisted) clearTimeout(stall);
    };
    addEventListener('pagehide', cancel);
  };
  if (deps.isBusy()) unsubscribeIdle = deps.onIdle(attempt);
  attempt();
}

/**
 * 「現在更新」：等新 SW 接管（controllerchange，最多 SW_ACTIVATE_WAIT_MS）後 reload；新 SW 已接管就不等。
 * 新 SW 真正生效靠 sw.js 頂層的 self.skipWaiting()（vite.config skipWaiting: true）；正式 sw.js 沒有
 * SKIP_WAITING 訊息監聽，messageSkipWaiting 只是保險。本分頁同時只會有一輪 reload。
 * 逾時 reload 有效的前提是導覽走 NetworkFirst（vite.config.ts runtimeCaching）：新 SW 還沒接管時，
 * 舊 SW 仍會向網路拿新版 HTML。
 */
export function activateWaitingAndReload(deps: SwActivateDeps): void {
  if (swReloadStarted) return;
  swReloadStarted = true;
  let done = false;
  let unsubscribe: () => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = (): void => {
    if (done) return;
    done = true;
    unsubscribe();
    clearTimeout(timer);
    reloadWhenIdle(deps);
  };
  if (deps.alreadySwitched?.()) {
    finish();
    return;
  }
  try {
    unsubscribe = deps.onControllerChange(finish);
  } catch {
    // 訂閱失敗就只靠逾時
  }
  if (done) return;
  timer = setTimeout(finish, SW_ACTIVATE_WAIT_MS);
  try {
    deps.skipWaiting();
  } catch {
    // 送不出去就等逾時後 reload
  }
}

/** SW waiting 事件：只有舊 SW 控制中、線上 build 大於自己、本分頁沒按過這一版時才提示。其餘一律不打擾。 */
export async function handleSwWaiting(deps: SwWaitingDeps): Promise<SwWaitingResult> {
  const waitingFor = deps.controller();
  if (!waitingFor) return 'no-controller';
  const own = deps.ownBuild();
  const online = await deps.fetchOnlineBuild();
  if (online === null) {
    console.warn('[sw] 讀不到 /version.json，這次不提示新版');
    return 'not-newer';
  }
  if (!(own >= MIN_BUILD_FLOOR) || !(online > own)) return 'not-newer';
  const seen = readSeen(deps.session);
  if (seen !== null && online <= Number(seen)) return 'seen';
  const onLater = (): void => {
    markSeen(deps.session, online);
  };
  const onReload = (): void => {
    // 「現在更新」也記下：重新載入若仍拿到舊 HTML（慢網路 3 秒退回快取），同一版不再於本分頁反覆提示；
    // 下一個更新的 build 照樣會提示，重新開啟時也會是新版。
    markSeen(deps.session, online);
    // iOS 點按鈕不會移走輸入框焦點；先收掉，免得「聚焦中」一直擋住。表單編輯中、送出中等照擋。
    (document.activeElement as HTMLElement | null)?.blur?.();
    activateWaitingAndReload({
      ...deps,
      alreadySwitched: () => deps.controller() !== waitingFor,
      reshow: show,
    });
  };
  const show = (): void => {
    deps.showPrompt(onReload, onLater);
  };
  show();
  return 'prompted';
}

/** main.tsx 在首屏 render 後呼叫。 */
export function initServiceWorker(): void {
  if (!import.meta.env.PROD || typeof window === 'undefined') return;
  const start = (): void => {
    void (async () => {
      const config = await fetchRuntimeConfig();
      const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
      await bootSwAndForceUpdate({
        config,
        swSupported,
        swDeps: liveSwDeps(async () => {
          const { Workbox } = await import('workbox-window');
          const wb = new Workbox(SW_URL, { scope: '/' });
          wb.addEventListener('waiting', () => {
            void handleSwWaiting({
              controller: () => navigator.serviceWorker.controller,
              ownBuild: () => readAppBuildId(),
              fetchOnlineBuild: () => fetchOnlineBuild(),
              session: (() => {
                try { return sessionStorage; } catch { return null; }
              })(),
              showPrompt: (onReload, onLater) => {
                showSwReloadPrompt(onReload, 'sw-waiting', { onLater });
              },
              skipWaiting: () => {
                wb.messageSkipWaiting();
              },
              onControllerChange: (cb) => {
                navigator.serviceWorker.addEventListener('controllerchange', cb);
                return () => navigator.serviceWorker.removeEventListener('controllerchange', cb);
              },
              isBusy: () => isSubmitting() || !!document.querySelector('[data-submitting="true"]'),
              onIdle: (cb) => onSubmittingIdle(cb),
              ...swReloadGate,
              reload: () => {
                location.reload();
              },
            }).catch((err: unknown) => {
              console.warn('[sw] 更新提示處理失敗', err);
            });
          });
          await wb.register();
        }),
        startForce: async (initialConfig) => {
          const m = await import('./force-update');
          const session = (() => {
            try { return sessionStorage; } catch { return null; }
          })();
          const local = (() => {
            try { return localStorage; } catch { return null; }
          })();
          m.startForceUpdate({
            initialConfig,
            fetchConfig: () => fetchRuntimeConfig(),
            buildId: () => readAppBuildId(),
            now: () => Date.now(),
            online: () => navigator.onLine,
            session,
            local,
            evaluateSafety: () => evaluateReloadSafety(),
            isSubmitting: () => isSubmitting(),
            onSubmittingIdle: (cb) => onSubmittingIdle(cb),
            showForcedPrompt: (onReload) => {
              showSwReloadPrompt(onReload, 'min-build', { forced: true });
            },
            dismissForcedPrompt: () => {
              dismissForcedUpdatePrompt();
            },
            disableSw: () => disableServiceWorker(liveSwDeps(async () => {})),
            applySwEnabled: async (enabled) => {
              if (enabled) return;
              await disableServiceWorker(liveSwDeps(async () => {}));
            },
            reload: () => {
              location.reload();
            },
            report: (what) => {
              reportClientError('force-update', new Error(what));
            },
            target: { doc: document, win: window },
          });
        },
      });
    })();
  };
  // 等頁面載入完再做，不和首屏搶網路。
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
