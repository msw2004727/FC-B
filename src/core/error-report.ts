// 前端錯誤最小上報（換站 J-03）。
//
// 沿用舊站 A 的 Firestore 集合 `errorLogs`（不改 Rules、不加集合）。
// 只在已登入時寫入；訪客不上報。Firestore SDK 在真的要寫的時候才動態載入，
// 避免首屏多載一套 SDK。
//
// 節流：遮蔽後同一 context|errorCode|errorMessage 這一頁只寫一次；
// 每裝置每小時最多 5 筆（localStorage `fcb:errlog-budget`）。
// 全程吞掉例外，寫入失敗只 console.warn，且不會再觸發自己。
//
// 遮蔽（error-scrub.ts）在真的要寫時才做，和 `data/firebase` 同一個檔載入；載不到就整筆不寫。

import type { Firestore } from 'firebase/firestore';
import type { scrubReport as ScrubReport } from './error-scrub';

import { RELOAD_AT_KEY } from './chunk-reload';
import { isLeaving } from './leaving';
import { formatTaipei } from './taipei-time';
import { readAppVersion } from './app-meta';
import { MODULE_LOAD_FAILED_CODE, MODULE_LOAD_FAILURE_RE } from './module-load-error';
import { isReviewerExpectedDenial } from '@/data/reviewer-mode';

const ERROR_LOGS = 'errorLogs';
const BUDGET_KEY = 'fcb:errlog-budget';
const HOUR_MS = 60 * 60 * 1000;
const HOUR_LIMIT = 5;
/**
 * 等待寫入時留在記憶體的原文上限（訊息、堆疊各自算）。要留的是遮蔽後的前 1,500 字，這裡多留一些；
 * 只切掉尾巴，參數名一定在值的前面，所以被切斷的值照樣會被遮；改這個數字要連 error-scrub.ts 的 CUT_AT 一起改。
 */
const RAW_LIMIT = 20_000;
/** 與 auth.ts 等待 Auth 還原的上限相同：啟動錯誤常發生在 currentUser 還原之前。 */
const AUTH_READY_MS = 8000;

/** 同時等待的上限：和每小時 5 筆分開算，遮完相同的不會先把名額占滿。 */
const WAIT_LIMIT = 20;
/** 連續這麼多次沒寫成（載不到程式檔、遮不成）就停；寫成一筆重新算。 */
const FAIL_LIMIT = 20;

/** 已處理過的：只放遮蔽後的鍵。 */
const seen = new Set<string>();
/** 正在等的原文鍵：處理完就刪。 */
const waiting = new Set<string>();
let failures = 0;
let installed = false;
let guard = 0;
let writing = 0;
let storageBroken = false;
/** 一筆寫完再寫下一筆，避免同時動態 import 卡住。 */
let chain: Promise<void> = Promise.resolve();

/** 還沒遮蔽的原文：只能留在記憶體，寫入、印出、存到本機前都要先經過 scrubReport。 */
interface ParsedError {
  errorCode: string;
  errorMessage: string;
  errorStack: string;
}

interface SignedIn {
  uid: string;
  displayName: string | null;
  db: unknown;
  scrubReport: typeof ScrubReport;
}

interface AuthLike {
  currentUser: { uid: string; displayName?: string | null } | null;
  authStateReady?: () => Promise<void>;
}

function warnFailure(err: unknown): void {
  guard += 1;
  try {
    // eslint-disable-next-line no-console
    console.warn('[error-report] 寫入失敗', err);
  } catch {
    // 記錄失敗也不能再拋
  } finally {
    guard -= 1;
  }
}

function readCode(err: object): string {
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

function parseError(err: unknown): ParsedError {
  let errorCode = '';
  let errorMessage = '';
  let errorStack = '';
  if (typeof err === 'string') {
    errorMessage = err;
  } else if (err instanceof Error) {
    errorCode = readCode(err);
    errorMessage = err.message;
    errorStack = typeof err.stack === 'string' ? err.stack : '';
  } else if (err && typeof err === 'object') {
    errorCode = readCode(err);
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') errorMessage = message;
    else {
      try {
        errorMessage = JSON.stringify(err);
      } catch {
        errorMessage = Object.prototype.toString.call(err);
      }
    }
    const stack = (err as { stack?: unknown }).stack;
    if (typeof stack === 'string') errorStack = stack;
  } else if (err != null) {
    errorMessage = String(err);
  }
  return { errorCode, errorMessage: errorMessage.slice(0, RAW_LIMIT), errorStack: errorStack.slice(0, RAW_LIMIT) };
}

/** A 會洗版、且沒有除錯價值的瀏覽器訊息。略過、不寫入。 */
function isNoise(message: string): boolean {
  return message === 'Script error.' || message.startsWith('ResizeObserver loop');
}

function readStamps(now: number): number[] {
  const raw = localStorage.getItem(BUDGET_KEY);
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const cutoff = now - HOUR_MS;
  const stamps: number[] = [];
  for (const item of parsed) {
    if (typeof item === 'number' && Number.isFinite(item) && item > cutoff) stamps.push(item);
  }
  return stamps;
}

/** 預算讀寫失敗時視為不能再寫（無法計數就不能保證每小時 5 筆）。 */
function isBudgetClosed(now: number): boolean {
  if (storageBroken) return true;
  try {
    return readStamps(now).length >= HOUR_LIMIT;
  } catch {
    storageBroken = true;
    return true;
  }
}

function tryConsumeBudget(now: number): boolean {
  if (storageBroken) return false;
  try {
    const stamps = readStamps(now);
    if (stamps.length >= HOUR_LIMIT) return false;
    stamps.push(now);
    localStorage.setItem(BUDGET_KEY, JSON.stringify(stamps));
    return true;
  } catch {
    storageBroken = true;
    return false;
  }
}

/** 與後台 `features/logs/data/error-log-model.ts` 的 MODULE_LOAD_CATEGORY 同值。 */
const MODULE_LOAD_CATEGORY = 'network-load';

const DIAG_ASSET_LIMIT = 8;
/** pagehide 之後才發生的錯誤多半是跳頁中斷，不是真的載入失敗。 */
let leaving = false;

function readSwState(): string {
  try {
    if (!('serviceWorker' in navigator)) return 'unsupported';
    return navigator.serviceWorker?.controller ? 'controlled' : 'none';
  } catch {
    return 'error';
  }
}

function readSinceChunkReload(): number | null {
  try {
    const at = Number(sessionStorage.getItem(RELOAD_AT_KEY) || 0);
    return at ? Date.now() - at : null;
  } catch {
    return null;
  }
}

/**
 * 程式檔載入失敗時的診斷（2026-11-08 iOS LINE 首頁大量載入失敗，原訊息不含檔名）。
 * iOS 沒有 responseStatus、失敗的檔常常不留 timing，所以不判斷哪個失敗，只列最後幾個同源 /assets 檔讓人對照。
 */
function readModuleLoadDiag(): string {
  let assets: { f: string; b: number | null; ts: number | null; it: string }[] = [];
  let n = 0;
  try {
    const prefix = `${location.origin}/assets/`;
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    const code = entries.filter((e) => e.name.startsWith(prefix) && /\.(?:js|css)(?:$|[?#])/.test(e.name));
    n = code.length;
    assets = code
      .slice(-DIAG_ASSET_LIMIT)
      .map((e) => ({
        f: e.name.slice(prefix.length).split(/[?#]/)[0]!.slice(0, 80),
        b: typeof e.decodedBodySize === 'number' ? e.decodedBodySize : null,
        ts: typeof e.transferSize === 'number' ? e.transferSize : null,
        it: e.initiatorType || '',
      }));
  } catch {
    // 沒有 Resource Timing：其餘欄位照寫
  }
  try {
    return JSON.stringify({
      sw: readSwState(),
      rs: document.readyState,
      vis: document.visibilityState,
      leaving,
      t: Math.round(performance.now()),
      rl: readSinceChunkReload(),
      n,
      assets,
    });
  } catch {
    return '';
  }
}

function readUserAgent(): string {
  try {
    return navigator.userAgent || '';
  } catch {
    return '';
  }
}

function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('auth-ready-timeout')), ms);
    promise.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function readSignedIn(): Promise<SignedIn | null> {
  const { getFirebase, scrubReport } = await import('@/data/firebase');
  const ctx = await getFirebase();
  const auth = ctx.auth as AuthLike;
  if (typeof auth.authStateReady === 'function') {
    try {
      await withTimeout(auth.authStateReady(), AUTH_READY_MS);
    } catch {
      // 還原逾時或失敗：下面改看當下的 currentUser（通常是 null，就不上報）。
    }
  }
  const user = auth.currentUser;
  if (!user?.uid) return null;
  const displayName = user.displayName ? user.displayName : null;
  return { uid: user.uid, displayName, db: ctx.db, scrubReport };
}

async function persist(context: string, parsed: ParsedError, diag: string, moduleLoad: boolean): Promise<void> {
  try {
    const session = await readSignedIn();
    if (!session) return;
    // 先遮再算額度：遮蔽失敗（丟錯）就整筆不寫，也不扣額度。
    const report = session.scrubReport(parsed.errorMessage, parsed.errorStack, parsed.errorCode);
    // 只差在被遮掉的值時，遮完是同一則，只寫一次。寫進去的文字（前 1,500 字）相同也算同一則。
    const key = keyOf(context, report.errorCode, report.errorMessage);
    if (seen.has(key)) return;
    const now = Date.now();
    // 沒額度就不記去重，下個小時同一則還能寫。
    if (!tryConsumeBudget(now)) return;
    seen.add(key);
    const { addDoc, collection, serverTimestamp } = await import('firebase/firestore');
    const payload = {
      time: formatTaipei(now),
      clientTimeIso: new Date(now).toISOString(),
      uid: session.uid,
      userName: session.displayName || session.uid,
      // B 的角色在 viewer hook／非同步快取裡，沒有可同步讀的現成值。
      role: '',
      context,
      errorCode: report.errorCode,
      errorMessage: report.errorMessage,
      errorStack: report.errorStack,
      // 顧問 §3.255 E：程式檔載入失敗歸「網路／載入」類（照常上報，不當雜訊）。
      errorCategory: moduleLoad ? MODULE_LOAD_CATEGORY : '',
      severityHint: '',
      noise: false,
      page: report.page,
      appVersion: readAppVersion(),
      url: report.url,
      hash: report.hash,
      userAgent: readUserAgent(),
      ...(diag ? { diag } : {}),
      createdAt: serverTimestamp(),
      source: 'fcb' as const,
    };
    writing += 1;
    try {
      await addDoc(collection(session.db as Firestore, ERROR_LOGS), payload);
      failures = 0;
    } finally {
      writing -= 1;
    }
  } catch (err) {
    failures += 1;
    warnFailure(err);
  }
}

function keyOf(context: string, code: string, message: string): string {
  return `${context}|${code}|${message}`;
}

function enqueue(context: string, err: unknown): void {
  // 審查帳號（3b）被伺服器或 Rules 拒絕是預期中的示範行為，不是錯誤，不寫 errorLogs。
  if (isReviewerExpectedDenial(err)) return;
  const parsed = parseError(err);
  if (isNoise(parsed.errorMessage)) return;
  const moduleLoad = MODULE_LOAD_FAILURE_RE.test(parsed.errorMessage) || parsed.errorCode === MODULE_LOAD_FAILED_CODE;
  // 正在離站：瀏覽器取消下載不是真的失敗，不上報（顧問 §3.2078）。樣式檔的訊息由 Vite 組成，不在上面那組裡。
  if (isLeaving() && (moduleLoad || parsed.errorMessage.startsWith('Unable to preload CSS'))) return;
  const key = keyOf(context, parsed.errorCode, parsed.errorMessage);
  if (waiting.has(key) || waiting.size >= WAIT_LIMIT || failures >= FAIL_LIMIT) return;
  if (isBudgetClosed(Date.now())) return;
  waiting.add(key);
  // 出錯當下就讀：persist 前要等登入還原（最多 8 秒），那時頁面狀態已經變了。
  const diag = moduleLoad ? readModuleLoadDiag() : '';
  const run = chain.then(() => persist(context, parsed, diag, moduleLoad));
  chain = run.then(() => undefined, () => undefined);
  void run.finally(() => waiting.delete(key));
}

export function installErrorReporter(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  try {
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
  } catch (err) {
    installed = false;
    warnFailure(err);
  }
}

function onPageHide(): void {
  leaving = true;
}

/** 從 bfcache 還原時重設。 */
function onPageShow(): void {
  leaving = false;
}

function onWindowError(event: Event): void {
  try {
    if (guard > 0) return;
    if (!(event instanceof ErrorEvent)) return;
    reportClientError('error', event.error ?? event.message);
  } catch {
    // 上報器本身不得拋出
  }
}

function onUnhandledRejection(event: Event): void {
  try {
    if (guard > 0) return;
    const reason = 'reason' in event ? (event as PromiseRejectionEvent).reason : undefined;
    reportClientError('unhandledrejection', reason);
  } catch {
    // 上報器本身不得拋出
  }
}

/** 給啟動失敗與錯誤邊界呼叫。未登入、雜訊、重複、超過每小時上限時不寫。絕不拋錯。 */
export function reportClientError(context: string, err: unknown): void {
  if (guard > 0 || writing > 0) return;
  guard += 1;
  try {
    enqueue(context, err);
  } catch (failure) {
    warnFailure(failure);
  } finally {
    guard -= 1;
  }
}

/** 測試用：清掉這一頁的去重、預算記憶與全域監聽。 */
export function _resetErrorReporterForTest(): void {
  seen.clear();
  waiting.clear();
  failures = 0;
  storageBroken = false;
  writing = 0;
  guard = 0;
  chain = Promise.resolve();
  leaving = false;
  if (installed && typeof window !== 'undefined') {
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
  }
  installed = false;
}
