// 跨版防護（2026-10-20 Fable 定案的三道保險之一）＋ M-052 安全重載檢查：
// 新版部署後，舊頁面再載入已被刪除的舊 chunk 會失敗（Vite 觸發 vite:preloadError）。
// 失敗後等檔案到齊才重新載入（refresh-reload.ts），同一分頁 10 分鐘內最多自動 3 次；等不到或次數用完就只留手動，避免重載迴圈。
// 取代：第一次失敗就重載、60 秒內只有一次。2026-12-29 換版時檔案分批到齊，唯一一次用掉後又缺另一批（顧問同日裁定）。
// 顧問 §3.255 C′（2026-11-18）：活動詳情 `/events/<id>` 也可自動重載（只限這條路，SW 更新路徑不動）。
// 不能自動重載（彈窗、輸入中、送出中、其他頁）時改顯示中性「載入失敗｜重新載入」，
// 而且不 preventDefault：讓原錯誤照常丟給呼叫端，避免 Vite 回 undefined 讓呼叫端解構再出另一種錯。
// 取代：原本不能重載時顯示「有新版本可用」並 preventDefault，文案誤導且呼叫端拿到 undefined。

import { isLeaving, leavingEnded, watchLeaving } from './leaving';
import { AUTO_REFRESH_TIMEOUT_MS, REFRESH_TIMEOUT_MS, refreshThenReload } from './refresh-reload';
import { isRouteLoadPending } from './route-load-pending';
import { isTallyLoading } from './tally';
import { canReloadAfterChunkFailure, evaluateReloadSafety, dismissChunkFailurePrompt, showChunkFailurePrompt, showReloadBusyToast } from './reload-safety';

export const RELOAD_AT_KEY = 'fcb:chunk-reload-at';
/** 這個分頁最近自動重載的時間（逗號分隔）。使用者自己按的不算，也不清掉。 */
export const RELOADS_KEY = 'fcb:chunk-reloads';
const MAX_RELOADS = 3;
const RELOADS_MS = 600_000;
/** 等超過這麼久就先出「重新載入」，背後繼續等。 */
export const PROMPT_AFTER_MS = 5_000;
/** 真的呼叫 reload 之後，留給頁面換掉的時間（新頁面接手前計時器仍在）。 */
export const RELOAD_STALL_MS = 10_000;

export interface ChunkReloadDeps {
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  now: () => number;
  reload: () => void;
  /** 此刻能否自動重載；未提供視為可以（保持純單元測試相容）。 */
  canReload?: () => boolean;
  /** 不能自動重載時呼叫（顯示中性提示）；此時不寫時間戳、回傳 false。 */
  onBlocked?: (reload: () => void) => void;
}

/** 記 add 次自動重載；讀不到、寫不進去或 10 分鐘內滿 3 次回 false。add＝0 只檢查。真的要重載前一刻才記：等不到、離線、換頁、使用者自己按都不占次數。 */
function claimReload(storage: Pick<Storage, 'getItem' | 'setItem'>, now: number, add = 1): boolean {
  try {
    const times = (storage.getItem(RELOADS_KEY) || '').split(',').filter((at) => now - +at < RELOADS_MS);
    if (times.length >= MAX_RELOADS) return false;
    storage.setItem(RELOADS_KEY, [...times, ...Array<number>(add).fill(now)].join());
    return true;
  } catch {
    // 讀不到卻寫得進去的異常 storage 也不自動重載（fail-closed，Flash 差異審 P2）。
    return false;
  }
}

/** 回傳 true 表示已安排重載（呼叫端要阻止錯誤繼續往外丟）；false 表示讓錯誤照常丟出。 */
export function handleChunkLoadFailure(deps: ChunkReloadDeps): boolean {
  const storage = deps.storage;
  if (!storage) return false;
  let now: number;
  try {
    now = deps.now();
  } catch {
    return false;
  }
  // 顧問 §3.268 乙：次數用完和「不能重載」一樣出中性提示讓使用者自己按「重新載入」；不記次數、不 preventDefault。
  if ((deps.canReload && !deps.canReload()) || !claimReload(storage, now, 0)) {
    deps.onBlocked?.(deps.reload);
    return false;
  }
  try {
    storage.setItem(RELOAD_AT_KEY, String(now));
  } catch {
    return false;
  }
  deps.reload();
  return true;
}

/** 本頁排重載的時間（頁面真的重載後模組重新載入，自然歸零）。 */
let scheduledAt = 0;
/** 是哪一頁排的。 */
let scheduledPath = '';
/** 等「已排的重整被取消」的 resolve。取消或測試重置時清空。 */
let cancelWaiters: Array<() => void> = [];
/** 已排重整但頁面可能沒換掉時的停滯計時器。測試重置要清掉。 */
let stallTimer: ReturnType<typeof setTimeout> | undefined;
/** 這次排程已經出過提示。到點只取消，不再出第二次。 */
let prompted = false;

/** 測試重置：清掉停滯計時器，先叫醒還沒結束的等待再清空，避免 promise 留到下一個測試（Flash P3）。 */
export function _resetChunkReloadGuardForTest(): void {
  if (stallTimer !== undefined) {
    clearTimeout(stallTimer);
    stallTimer = undefined;
  }
  scheduledAt = 0;
  prompted = false;
  for (const resolve of cancelWaiters) resolve();
  cancelWaiters = [];
}

/** 排程最久維持多久：等檔案＋被手動取代後的刷新＋重載後留給頁面換掉的時間。 */
const SCHEDULE_MS = AUTO_REFRESH_TIMEOUT_MS + REFRESH_TIMEOUT_MS + RELOAD_STALL_MS;

/** 守門已排重整、而且還沒被取消。多留 5 秒，讓停滯計時器先到。 */
export function isChunkReloadScheduled(): boolean {
  return Date.now() - scheduledAt < SCHEDULE_MS + 5_000;
}

/** 等「已排的重整被取消」（等待後不能重整）；已經沒有排程時立刻 resolve。頁面真的重整就永遠不會 resolve（沒關係）。 */
export function waitForChunkReloadCancelled(): Promise<void> {
  if (!isChunkReloadScheduled()) return Promise.resolve();
  return new Promise((resolve) => {
    cancelWaiters.push(resolve);
  });
}

/**
 * 取消本頁排程並叫醒等待中的路由。
 * 使用者仍可按提示框或錯誤畫面「重新嘗試」自己重整。
 */
function cancelScheduledReload(): void {
  scheduledAt = 0;
  const waiters = cancelWaiters;
  cancelWaiters = [];
  for (const resolve of waiters) resolve();
}

/**
 * 已排重整後若頁面沒換掉，到點取消排程；這次已出過提示就不再出，否則出手動提示。
 * 被擋且已 cancelScheduledReload 時，scheduledAt 不是這次的 now，到點什麼都不做。
 * 延遲是自動上限＋手動上限＋停滯：reload 最晚在自動等到最後、使用者又自己按的時候才被呼叫
 *（自動最多 180 秒，被手動取代再加最多 3 秒；合併到手動那一輪時那一輪開始得更早），
 * 所以從 reload 起至少再等 RELOAD_STALL_MS。
 * 也涵蓋合併後守門自己的 reload 沒被呼叫；若改成那時才起算，計時器不會啟動，路由會卡住。
 */
function armReloadStallTimer(now: number, manualReload: () => void): void {
  prompted = false;
  if (stallTimer !== undefined) clearTimeout(stallTimer);
  const onStall = (): void => {
    stallTimer = undefined;
    if (scheduledAt !== now) return;
    // 還在離站（標記被重新計時）：等離站結束再判斷，不在離開途中出提示、也不漏報路由錯誤。
    if (isLeaving()) {
      void afterLeaving(onStall);
      return;
    }
    cancelScheduledReload();
    if (prompted && !document.getElementById('sw-reload-deferred-prompt')) return;
    showChunkFailurePrompt(manualReload, 'chunk-load');
  };
  stallTimer = setTimeout(onStall, SCHEDULE_MS);
}

/**
 * 使用次數統計的延後檔載入失敗：不重整、不提示，讓錯誤回到統計自己吞掉（顧問 §3.2069）。
 * 三個條件都要成立：統計檔正在下載、沒有路由在載入、錯誤訊息有檔名時必須是統計檔（Safari 沒有檔名）。
 */
function isTallyFailure(event: Event): boolean {
  if (!isTallyLoading() || isRouteLoadPending()) return false;
  const message = String((event as Event & { payload?: unknown }).payload);
  return !/\.(js|css)\b/.test(message) || message.includes('/tally-rt-');
}

async function afterLeaving(run: () => void): Promise<void> {
  await leavingEnded();
  run();
}

function tabStorage(): Storage | null {
  try { return sessionStorage; } catch { return null; }
}

export function installChunkReloadGuard(): void {
  if (typeof window === 'undefined') return;
  watchLeaving();
  // 開頁階段（scripts/boot-guard.js）自動重載過的也算進同一個上限；第一次 render 後 main.tsx 會清掉那邊的次數。
  const store = tabStorage();
  try {
    const booted = parseInt(store?.getItem('fcb:boot-reload') || '0', 10);
    if (booted) claimReload(store!, Date.now(), booted);
  } catch { /* 讀不到：下面本來就不會自動重載 */ }
  window.addEventListener('vite:preloadError', (event) => {
    const path = location.pathname;
    // Opus 終審 P3-1：同一次載入會連發多個事件（Vite 對每個失敗的 CSS 依賴各發一次，模組本身再一次）。
    // 本頁已排重載時，後續事件一律攔下，不再出錯誤畫面、提示與上報。
    if (isChunkReloadScheduled()) {
      if (scheduledPath === path) {
        event.preventDefault();
        return;
      }
      // 已換到別頁、新頁又缺檔：舊的那一輪作廢，照新頁重新處理。
      cancelScheduledReload();
      dismissChunkFailurePrompt();
    }
    if (isTallyFailure(event)) return;
    // 提示框一律手動重整：預設 canReload 只擋送出中。被擋時出吐司，並把剛才按掉的提示框放回。
    const manualReload = (): void => {
      void refreshThenReload({
        onBlocked: () => {
          showReloadBusyToast();
          promptManual();
        },
      });
    };
    const promptManual = (titleKey?: string): void => {
      prompted = true;
      showChunkFailurePrompt(manualReload, 'chunk-load', titleKey);
    };
    // 同一頁、而且沒有彈窗／輸入中／送出中等（頁面與路由條件失敗當下已查過，路由計數之後會落定，不能再查）。
    const stillSafe = (): boolean => location.pathname === path && evaluateReloadSafety({ ignorePageSafety: true }).safe;
    // 離線不重載，恢復連線再試一次；分頁在背景時等滿也一樣，回到前景再試一次。
    const isOffline = (): boolean => navigator.onLine === false;
    const retryLater = (hid = false): void => {
      const retry = (): void => {
        // 已換到別頁：這一頁的提示不該留在好的頁面上。
        if (location.pathname !== path) dismissChunkFailurePrompt();
        else if (isOffline()) retryLater();
        else if (!isChunkReloadScheduled()) attempt(stillSafe);
      };
      if (isOffline()) addEventListener('online', retry, { once: true });
      else if (document.hidden) document.addEventListener('visibilitychange', retry, { once: true });
      // 手機在背景會暫停計時：回到前景才發現已經超過時限，直接再等一次。
      else if (hid && stillSafe()) retry();
    };
    const attempt = (canReload: () => boolean): boolean => {
      const now = Date.now();
      let hid = document.hidden;
      const noteHidden = (): void => { hid ||= document.hidden; };
      document.addEventListener('visibilitychange', noteHidden);
      // 先排好再呼叫：離線時會當場被擋、馬上取消排程。
      scheduledAt = now;
      scheduledPath = path;
      // 重整函式被呼叫不代表頁面已換掉（beforeunload 取消、瀏覽器異常，或手動那一輪被擋卻沒取消排程）。
      armReloadStallTimer(now, manualReload);
      const handled = handleChunkLoadFailure({
        storage: tabStorage(),
        now: () => now,
        // 取代：直接 location.reload()；WebKit 會沿用失敗結果（§3.293）
        // §3.295(a)：等待後重整前再查一次。
        reload: () => {
          void refreshThenReload({
            auto: true,
            onCancelled: cancelScheduledReload,
            claim: () => claimReload(sessionStorage, Date.now()),
            canReload: stillSafe,
            onBlocked: () => {
              document.removeEventListener('visibilitychange', noteHidden);
              if (scheduledAt !== now) return; // 已被別頁的取代
              // §3.297 P2：等待後不能重整 → 取消排程，之後的失敗回到正常處理；並通知停在載入中的路由改顯示錯誤畫面。
              cancelScheduledReload();
              // 使用者已經換到別頁：原頁不用救了，不在好的頁面上留提示。
              if (location.pathname !== path) return dismissChunkFailurePrompt();
              // 等待中已經出過、又被按「稍後」收掉的不再出。
              // 還開著的「載入中…」要改成「載入失敗」。
              if (!prompted || document.getElementById('sw-reload-deferred-prompt')) promptManual();
              retryLater(hid);
            },
          });
        },
        canReload,
        onBlocked: () => promptManual(),
      });
      if (!handled) {
        document.removeEventListener('visibilitychange', noteHidden);
        scheduledAt = 0;
      } else {
        setTimeout(() => { if (scheduledAt === now && !prompted && !isLeaving() && stillSafe()) promptManual('common.loading'); }, PROMPT_AFTER_MS);
      }
      return handled;
    };
    // 正在離站（顧問 §3.2078）：多半是瀏覽器取消下載，不重整、不寫時間戳；離站沒成才出手動提示。
    // 不 preventDefault：呼叫端拿到原錯誤（攔下會變成 undefined）；路由在 App 等離站結束才顯示錯誤畫面。
    if (isLeaving()) {
      void afterLeaving(promptManual);
      return;
    }
    const { safe, reason } = canReloadAfterChunkFailure();
    if (isOffline() && (safe || reason === 'offline')) {
      promptManual();
      retryLater();
    } else if (attempt(() => safe)) event.preventDefault();
  });
}
