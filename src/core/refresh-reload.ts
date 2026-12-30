// 顧問 §3.290／§3.293 甲案：重載前只刷新記到的失敗程式檔（只刷新同源 /assets/）。
// §3.320：vite:preloadError 比 link error 早 10～30ms。記錄是空、文件已有候選時先等 FAILED_WAIT_MS 再讀，仍空才刷全部；這段等待算在 REFRESH_TIMEOUT_MS 內。
// §3.295(a)：等待後重整前再查一次。離線或沒有網址而直接重整的路徑不查（呼叫端剛同步查過）。

// 自動那一輪（deps.auto）：確認檔案真的恢復才重載，等不到就不重載、交給 onBlocked；手動按的不變。
// 線上版本比本頁新＝舊檔已刪，不必等舊檔；相同、較舊或讀不到＝暫時缺檔，每秒再抓還沒成功的（每輪重讀版本）。兩種都要再確認線上那一版的檔案到齊（asset-recovery.ts）。
// 較舊：換版那幾秒各節點新舊交錯，新頁面會讀到舊的 version.json，檔案還沒到齊（取代：只要版本不同就立刻重載，2026-12-28 首頁因此太早重載）。
// 取代：原本抓完一輪、不看有沒有成功就重載，中斷超過約 1 秒時唯一一次重載會浪費掉。

import { readAppBuildId } from './app-meta';
import { waitForAssets } from './asset-recovery';
import { hasLoginCode, prepareReload } from './create-landing';
import { MAX_RECORDED, allPreloadAssetUrls, getFailedPreloads } from './failed-preloads';
import { isSigningIn, leavingEnded, leavingMarks } from './leaving';
// reload-safety 不 import 本檔，這裡引 showReloadBusyToast 不會循環。
import { showReloadBusyToast } from './reload-safety';
import { beginRouteLoading, endRouteLoading } from './route-loading';
import { isSubmitting } from './submit-guard';
import { fetchOnlineBuild } from './sw-control';

export const REFRESH_TIMEOUT_MS = 3000;
/** 自動那一輪的總上限（含每輪刷新與間隔）。還缺檔時 90 秒就停、停滯 20 秒也停（asset-recovery.ts）。換版時檔案分批到齊，2026-12-29 實測最長約 65 秒，之後還要逐一確認約 305 個檔。 */
export const AUTO_REFRESH_TIMEOUT_MS = 180_000;
const LOGIN_GRACE_MS = 10_000;
// 涵蓋實測 10～30 ms 的事件先後差。
export const FAILED_WAIT_MS = 100;

export interface RefreshReloadDeps {
  reload?: () => void; // 預設 () => location.reload()
  fetchImpl?: typeof fetch; // 預設 globalThis.fetch
  timeoutMs?: number; // 預設 REFRESH_TIMEOUT_MS
  online?: () => boolean; // 預設 () => navigator.onLine !== false
  /** 守門自動重載：等檔案恢復再重載（見檔頭）。使用者自己按的不要帶。 */
  auto?: boolean;
  /** 自動那一輪用：線上版本是否比本頁新。相同、較舊、讀不到或格式不對要回 false。 */
  versionChanged?: () => Promise<boolean>;
  /** 自動那一輪用：被使用者自己按的取代、而那次又不能重整時呼叫（取消守門的排程）。 */
  onCancelled?: () => void;
  /** 自動那一輪用：真的重載前一刻記一次；回 false（次數用完或記不進去）就不重載。 */
  claim?: () => boolean;
  /** 等待結束、真的重整前再查一次；回 false 就不重整。預設：沒有送出中（isSubmitting() 為 false 且沒有 [data-submitting="true"]）。 */
  canReload?: () => boolean;
  /** canReload 回 false 時呼叫，參數是「再試一次」的函式（會重新走 refreshThenReload，帶同樣的 deps）。預設：showReloadBusyToast()。 */
  onBlocked?: (retry: () => void) => void;
}

const RELOADING = 'data-fcb-reloading';

let inFlight: Promise<void> | null = null;
/** 進行中的是自動那一輪：使用者自己按時可以取代它。 */
let inFlightAuto: RefreshReloadDeps | null = null;
/** 測試重置時加一，進行中的那輪看到編號不合就不再 reload、也不清掉新的 inFlight。 */
let flightId = 0;
/** 測試替換預設的 location.reload。有傳 deps.reload 時仍用傳入的。 */
let testReload: (() => void) | null = null;

/** 測試用：沒傳 deps.reload 時改呼叫 fn。不傳或傳 undefined 就還原。 */
export function _setRefreshReloadForTest(fn?: () => void): void {
  testReload = fn ?? null;
}

export function _resetRefreshReloadForTest(): void {
  flightId += 1;
  inFlight = null;
  testReload = null;
  document.documentElement.removeAttribute(RELOADING);
}

/** 不會 reject。沒被擋時 reload 剛好 1 次；自動那一輪沒等到、或等待後不能重整則不 reload、改呼叫 onBlocked。進行中再呼叫：回傳同一個 promise，不重複 fetch、不重複 reload；但自動那一輪會被後來的取代（使用者自己按、或換頁後新頁又缺檔）。 */
export function refreshThenReload(deps?: RefreshReloadDeps): Promise<void> {
  let takenOver: RefreshReloadDeps | null = null;
  if (inFlight) {
    if (!inFlightAuto) return inFlight;
    // 自動那一輪還在等檔案：作廢它（編號不合就不重載、不出提示），馬上改走新的。守門自己會先取消舊排程，不必再通知。
    flightId += 1;
    if (!deps?.auto) takenOver = inFlightAuto;
  }

  const myId = flightId;
  let resolveFlight: () => void = () => {};
  const flight = new Promise<void>((resolve) => {
    resolveFlight = resolve;
  });
  inFlight = flight;
  inFlightAuto = deps?.auto ? deps : null;
  // 使用者按了「重新載入」、還在刷新缺檔：自動彈窗（SportPrefsGate）看這個標記讓路，免得開團記號作廢。
  document.documentElement.toggleAttribute(RELOADING, !deps?.auto);

  const reload = deps?.reload ?? testReload ?? (() => location.reload());
  let reloaded = false;
  const callReload = (): void => {
    if (reloaded || myId !== flightId) return;
    reloaded = true;
    try {
      prepareReload(deps?.auto);
      reload();
    } catch {
      // jsdom 的 location.reload 未實作會丟錯；仍算呼叫過一次，promise 不 reject。
    }
  };
  // 被擋時要在 onBlocked 之前清掉，同步 retry 才能開新的一輪。
  const releaseForRetry = (): void => {
    if (myId !== flightId || inFlight !== flight) return;
    inFlight = null;
    document.documentElement.removeAttribute(RELOADING);
  };
  const finish = (): void => {
    releaseForRetry();
    resolveFlight();
  };
  const retry = (): void => {
    void refreshThenReload(deps);
  };

  void run(deps, callReload, finish, releaseForRetry, retry, () => myId !== flightId, takenOver);
  return flight;
}

async function run(
  deps: RefreshReloadDeps | undefined,
  callReload: () => void,
  finish: () => void,
  releaseForRetry: () => void,
  retry: () => void,
  stale: () => boolean,
  takenOver: RefreshReloadDeps | null,
): Promise<void> {
  let loadingSeq = 0;
  const marks = leavingMarks();
  /** 手動那一輪沒有網址可刷新、或刷新流程丟錯：照舊直接重整，不查 canReload。 */
  let direct = false;
  /** 自動那一輪沒等到，或已經離線：不重載。 */
  let gaveUp = false;
  try {
    try {
      const fetchImpl = deps?.fetchImpl ?? (typeof fetch === 'function' ? (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init) : undefined);
      const timeoutMs = deps?.timeoutMs ?? REFRESH_TIMEOUT_MS;
      const online = deps?.online ?? (() => navigator.onLine !== false);
      // 離線或沒有 fetch：直接重整，不等。
      const offline = online() === false;
      if (typeof fetchImpl !== 'function' || (offline && !deps?.auto)) {
        if (deps?.auto) throw new Error();
        callReload();
        return;
      }
      // 截止時間從這輪開始算。等待與刷新共用，到 reload 或 onBlocked 仍 ≤ timeoutMs。
      const startedAt = Date.now();
      const deadline = startedAt + timeoutMs;
      // 沿用換頁載入提示（自身 220ms 才顯示，等待與刷新很快時不會閃）。
      loadingSeq = beginRouteLoading({ path: location.pathname });
      // 記錄是空、文件有候選時先等一下（link error 晚 10～30ms 才到）再讀。
      // 自動那一輪一律等：先前記到的別的檔可能很快就抓好，這次真正失敗的還沒記到。
      if (!offline && (deps?.auto || !getFailedPreloads().length) && allPreloadAssetUrls().length) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, FAILED_WAIT_MS);
        });
      }
      const max = deps?.auto ? MAX_RECORDED : undefined;
      let urls = getFailedPreloads(max);
      if (!urls.length) urls = allPreloadAssetUrls();
      if (offline) gaveUp = true;
      else if (!urls.length && !deps?.auto) {
        endRouteLoading(loadingSeq);
        direct = true;
      } else if (deps?.auto) {
        const stop = (): boolean => stale() || leavingMarks() !== marks || !online() || !canReloadNow(deps);
        gaveUp = !await waitForAssets({
          fetchImpl,
          first: urls,
          failed: () => getFailedPreloads(max),
          versionChanged: deps.versionChanged ?? onlineVersionNewer,
          stop,
          // 回跳參數還在、登入程式還沒接手：最多等 10 秒，免得登入檔也缺時空等到底。
          busy: () => isSigningIn() || (hasLoginCode() && Date.now() - startedAt < LOGIN_GRACE_MS),
          startedAt,
          totalMs: AUTO_REFRESH_TIMEOUT_MS,
          firstMs: Math.max(0, deadline - Date.now()),
          roundMs: REFRESH_TIMEOUT_MS,
        });
      } else {
        await refreshUrls(fetchImpl, urls, Math.max(0, deadline - Date.now()));
      }
    } catch {
      if (deps?.auto) gaveUp = true;
      else direct = true;
    }

    if (stale()) return;

    // 等待期間開始離站（顧問 §3.2078）：不重整，否則會蓋掉使用者要去的頁面；離站沒成才通知呼叫端。
    // 只看「這輪開始之後」的標記：離站卡住時使用者自己按重新載入，仍要能重整。
    const left = leavingMarks() !== marks;
    // §3.295(a)：等待後重整前再查一次
    if (left || gaveUp || (!direct && !canReloadNow(deps)) || deps?.claim?.() === false) {
      // 不重整時收掉載入提示，不讓它一直掛著。
      endRouteLoading(loadingSeq);
      releaseForRetry();
      if (left) await leavingEnded();
      try {
        takenOver?.onCancelled?.();
        const notify = deps?.onBlocked ?? defaultOnBlocked;
        notify(retry);
      } catch {
        // onBlocked 丟錯就吞掉，不 reject。
      }
      return;
    }
    callReload();
  } finally {
    finish();
  }
}

/** 丟錯或回 false 都視為不能重整。 */
function canReloadNow(deps: RefreshReloadDeps | undefined): boolean {
  const canReload = deps?.canReload ?? defaultCanReload;
  try {
    return canReload() !== false;
  } catch {
    return false;
  }
}

function defaultCanReload(): boolean {
  if (isSubmitting()) return false;
  if (typeof document !== 'undefined' && document.querySelector('[data-submitting="true"]')) return false;
  return true;
}

function defaultOnBlocked(): void {
  showReloadBusyToast();
}

async function refreshUrls(fetchImpl: typeof fetch, urls: readonly string[], timeoutMs: number): Promise<void> {
  const jobs = urls.map((url) => fetchAsset(fetchImpl, url));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([Promise.all(jobs), timeout]);
  } finally {
    // race 結束就清掉計時器，避免逾時回呼留著。
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 單一網址失敗（含同步丟錯）吞掉，不擋住其餘刷新。 */
async function fetchAsset(fetchImpl: typeof fetch, url: string): Promise<void> {
  try {
    await fetchImpl(url, { cache: 'no-cache', credentials: 'same-origin' });
  } catch {
    // 個別失敗不往外丟。
  }
}

/** 線上比本頁新才算換版；較舊、相同或任一邊讀不到都回 false（仍受總上限）。 */
async function onlineVersionNewer(): Promise<boolean> {
  const own = readAppBuildId();
  if (!own) return false;
  const online = await fetchOnlineBuild(REFRESH_TIMEOUT_MS);
  return online !== null && online > own;
}
