// 前端錯誤最小上報（換站 J-03）。
//
// 沿用舊站 A 的 Firestore 集合 `errorLogs`（不改 Rules、不加集合）。
// 只在已登入時寫入；訪客不上報。Firestore SDK 在真的要寫的時候才動態載入，
// 避免首屏多載一套 SDK。
//
// 節流：同一 context|errorCode|errorMessage 這一頁只寫一次；
// 每裝置每小時最多 5 筆（localStorage `fcb:errlog-budget`）。
// 全程吞掉例外，寫入失敗只 console.warn，且不會再觸發自己。

import type { Firestore } from 'firebase/firestore';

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
const STACK_LIMIT = 1500;
/** 與 auth.ts 等待 Auth 還原的上限相同：啟動錯誤常發生在 currentUser 還原之前。 */
const AUTH_READY_MS = 8000;

const seen = new Set<string>();
let installed = false;
let guard = 0;
let writing = 0;
let storageBroken = false;
/** 已決定要寫、但 localStorage 還沒加上的筆數。同步佔位，避免同一輪錯誤一起通過上限。 */
let reserved = 0;
/** 一筆寫完再寫下一筆，避免同時動態 import 卡住。 */
let chain: Promise<void> = Promise.resolve();

interface ParsedError {
  errorCode: string;
  errorMessage: string;
  errorStack: string;
}

interface SignedIn {
  uid: string;
  displayName: string | null;
  db: unknown;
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
  // iOS 內嵌 script 的 stack 會帶整個頁面網址（含 LINE 憑證）；非 Error 的 rejection 也可能夾帶。
  errorMessage = scrubSecrets(errorMessage);
  errorStack = scrubSecrets(errorStack);
  if (errorStack.length > STACK_LIMIT) errorStack = errorStack.slice(0, STACK_LIMIT);
  // 訊息也截斷：JSON.stringify 的錯誤物件可能很大（Firestore 文件上限 1MB），也避免夾帶過多內容（Opus 審 P2）
  if (errorMessage.length > STACK_LIMIT) errorMessage = errorMessage.slice(0, STACK_LIMIT);
  return { errorCode, errorMessage, errorStack };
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
    return readStamps(now).length + reserved >= HOUR_LIMIT;
  } catch {
    storageBroken = true;
    return true;
  }
}

function tryConsumeBudget(now: number): 'ok' | 'full' | 'broken' {
  if (storageBroken) return 'broken';
  try {
    const stamps = readStamps(now);
    if (stamps.length >= HOUR_LIMIT) return 'full';
    stamps.push(now);
    localStorage.setItem(BUDGET_KEY, JSON.stringify(stamps));
    return 'ok';
  } catch {
    storageBroken = true;
    return 'broken';
  }
}

/** LINE 開頁會把 access_token 等憑證放在網址片段／參數；廣告參數（utm_*、fbclid、gclid、fcbAd）也不留。只留鍵名，值一律遮掉。 */
const SECRET_WORDS = 'token|code|state|secret|challenge|client_id|password|key|handoff|clid|fcbad';
/** 網址列的參數名：含有就算；文字裡的參數名：要以這些字結尾（utm_ 開頭的整組都算），免得一般文字被遮太多。 */
const SECRET_PARAM_RE = new RegExp(`${SECRET_WORDS}|utm_`, 'i');
const SECRET_KEY_RE = new RegExp(`(?:${SECRET_WORDS})$|utm_`, 'i');
/** 參數名的邊界：編碼過（可多重）的 ? & # ; =、`"鍵": ` 的引號到冒號、其他符號。 */
const MARK_RE = /%(?:25)*(?:2[36]|3[BDF])|\\{0,31}["']\s*:\s*|:\s*|[^\w.%-]/gi;
const JWT_RE = /eyJ[\w-]{8,}\.[\w.-]+/g;

/** 還原參數名裡編碼過（可多重）的字元。 */
function decodeKey(key: string): string {
  return key.replace(/%(?:25)*([\da-f]{2})/gi, (_all, hex: string) => safeDecode(`%${hex}`));
}

function isSecretKey(key: string, pattern: RegExp = SECRET_KEY_RE): boolean {
  return pattern.test(key) || pattern.test(decodeKey(key));
}

/** 引號包住的值到哪裡；open＝開頭的引號，JSON 裡的 JSON 會帶反斜線。 */
function quotedEnd(text: string, from: number, open: string): number {
  const size = open.length;
  for (let slashes = 0; from < text.length; from += 1) {
    if (text[from] === '\\') slashes += 1;
    else if (text[from] === open[size - 1] && slashes % (2 * size) === size - 1) return from - size + 1;
    else slashes = 0;
  }
  return from;
}

/**
 * 沒有引號的值到哪裡。param＝網址參數：括號、單引號、分號可能是值的一部分，後面接著一般文字或下一個參數才算結束；
 * 否則是物件、陣列（含巢狀）或數字、布林、null。
 */
function valueEnd(text: string, from: number, param: boolean): number {
  const stop = param ? /[()';&#\s"<>]/g : /[[{]/.test(text[from]!) ? /\\{0,31}["']|[[\]{}]/g : /[,}\]\s]/g;
  const closing = /[)'\]}]{1,9}(?::\d|[.,:!?]*(?:\s|$))|;(?:[\w.%-]*=|\s|$)/y;
  let depth = 0;
  stop.lastIndex = from;
  for (let m; (m = stop.exec(text));) {
    const [mark] = m;
    closing.lastIndex = m.index;
    if (/[([{]/.test(mark)) depth += 1;
    else if (depth && /[)\]}]/.test(mark)) {
      if (!(depth -= 1) && !param) return stop.lastIndex;
    } else if (depth && !param) stop.lastIndex = quotedEnd(text, stop.lastIndex, mark) + mark.length;
    else if (!param || !/[)';]/.test(mark) || (!depth && closing.test(text))) return m.index;
  }
  return text.length;
}

/**
 * 文字裡像上面那些參數的值都遮掉（errorMessage／errorStack 用），不管是網址參數或物件的鍵；JWT 形狀的字串也遮。
 * 由左到右只掃一次：錯誤訊息可能很長，不用會重複回頭比對的寫法。
 */
export function scrubSecrets(text: string): string {
  let out = '';
  let last = 0;
  let start = 0;
  // MARK_RE 找到底會自己歸零，不必先重設。
  for (let m; (m = MARK_RE.exec(text));) {
    const [mark] = m;
    const before = text[start - 1] ?? ' ';
    const key = text.slice(start, m.index);
    const param = /=|D$/i.test(mark);
    let from = MARK_RE.lastIndex;
    start = from;
    // 網址參數名前面是斜線或逗號（路徑、列舉）的不算；沒加引號的 `鍵: 值` 只認廣告參數（utm_、clid、fcbAd），`code: 500` 這類是一般訊息。
    if (isSecretKey(key) && (param ? !/[/,]/.test(before) : /:/.test(mark) && (mark[0] !== ':' || /utm_|clid|ad$/i.test(key)))) {
      const [open] = /^\\{0,31}["']/.exec(text.slice(from, from + 32)) || [];
      let end = from;
      // 網址裡的單引號是值的一部分，不當成一對引號。
      if (open && (!param || (/["\s(]/.test(before + open) && /[\w%]/.test(text[from + open.length]!)))) end = quotedEnd(text, from += open.length, open);
      else if (!param || /[[{]/.test(text[from]!)) end = valueEnd(text, from, false);
      // 網址參數的值可能只是以引號或括號開頭，後面還有。
      if (param) end = valueEnd(text, end, true);
      out += `${text.slice(last, from)}***`;
      // start 留在值的開頭：不合格式的「鍵:值:值」裡，值也可能是下一個鍵。
      start = from;
      last = MARK_RE.lastIndex = end;
    }
  }
  return (out + text.slice(last)).replace(JWT_RE, '***');
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function redactPairs(raw: string, mask: (key: string) => boolean): string {
  return raw.split(/([&;])/).map((pair) => {
    const eq = pair.indexOf('=');
    if (eq < 0) return pair;
    const key = pair.slice(0, eq);
    const value = safeDecode(pair.slice(eq + 1));
    // 值裡夾帶編碼過的網址（next=…%3Fcode%3D…）也算。
    return mask(key) || scrubSecrets(value) !== value ? `${key}=***` : pair;
  }).join('');
}

/** B 不用片段路由：有 key=value 的片段全部遮值；沒有 = 的只留短錨點，其餘整段遮掉。 */
export function redactHash(hash: string): string {
  if (!hash.includes('=')) return /^#?[\w-]{0,40}$/.test(hash) ? hash : '#***';
  return '#' + redactPairs(hash.replace(/^#/, ''), () => true);
}

export function redactUrl(href: string): string {
  const hashAt = href.indexOf('#');
  const base = hashAt < 0 ? href : href.slice(0, hashAt);
  const hash = hashAt < 0 ? '' : redactHash(href.slice(hashAt));
  const queryAt = base.indexOf('?');
  if (queryAt < 0) return base + hash;
  return base.slice(0, queryAt + 1)
    + redactPairs(base.slice(queryAt + 1), (key) => isSecretKey(key, SECRET_PARAM_RE)) + hash;
}

function readLocation(): { page: string; url: string; hash: string } {
  try {
    return {
      page: location.pathname || '',
      url: scrubSecrets(redactUrl(location.href || '')),
      hash: scrubSecrets(redactHash(location.hash || '')),
    };
  } catch {
    return { page: '', url: '', hash: '' };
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
    const code = entries.filter((e) => e.name.startsWith(prefix) && /\.(?:js|css)(?:$|\?)/.test(e.name));
    n = code.length;
    assets = code
      .slice(-DIAG_ASSET_LIMIT)
      .map((e) => ({
        f: e.name.slice(prefix.length, prefix.length + 80),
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
  const { getFirebase } = await import('@/data/firebase');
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
  return { uid: user.uid, displayName, db: ctx.db };
}

async function persist(context: string, parsed: ParsedError, key: string, diag: string, moduleLoad: boolean): Promise<void> {
  try {
    const session = await readSignedIn();
    if (!session) return;
    const now = Date.now();
    const slot = tryConsumeBudget(now);
    if (slot === 'full') {
      // 這一小時已滿，沒寫成。放開去重，下個小時同一則還能寫。
      seen.delete(key);
      return;
    }
    if (slot !== 'ok') return;
    const where = readLocation();
    const { addDoc, collection, serverTimestamp } = await import('firebase/firestore');
    const payload = {
      time: formatTaipei(now),
      clientTimeIso: new Date(now).toISOString(),
      uid: session.uid,
      userName: session.displayName || session.uid,
      // B 的角色在 viewer hook／非同步快取裡，沒有可同步讀的現成值。
      role: '',
      context,
      errorCode: parsed.errorCode,
      errorMessage: parsed.errorMessage,
      errorStack: parsed.errorStack,
      // 顧問 §3.255 E：程式檔載入失敗歸「網路／載入」類（照常上報，不當雜訊）。
      errorCategory: moduleLoad ? MODULE_LOAD_CATEGORY : '',
      severityHint: '',
      noise: false,
      page: where.page,
      appVersion: readAppVersion(),
      url: where.url,
      hash: where.hash,
      userAgent: readUserAgent(),
      ...(diag ? { diag } : {}),
      createdAt: serverTimestamp(),
      source: 'fcb' as const,
    };
    writing += 1;
    try {
      await addDoc(collection(session.db as Firestore, ERROR_LOGS), payload);
    } finally {
      writing -= 1;
    }
  } catch (err) {
    warnFailure(err);
  }
}

function enqueue(context: string, err: unknown): void {
  // 審查帳號（3b）被伺服器或 Rules 拒絕是預期中的示範行為，不是錯誤，不寫 errorLogs。
  if (isReviewerExpectedDenial(err)) return;
  const parsed = parseError(err);
  if (isNoise(parsed.errorMessage)) return;
  const moduleLoad = MODULE_LOAD_FAILURE_RE.test(parsed.errorMessage) || parsed.errorCode === MODULE_LOAD_FAILED_CODE;
  // 正在離站：瀏覽器取消下載不是真的失敗，不上報（顧問 §3.2078）。樣式檔的訊息由 Vite 組成，不在上面那組裡。
  if (isLeaving() && (moduleLoad || parsed.errorMessage.startsWith('Unable to preload CSS'))) return;
  const key = `${context}|${parsed.errorCode}|${parsed.errorMessage}`;
  if (seen.has(key)) return;
  if (isBudgetClosed(Date.now())) return;
  seen.add(key);
  reserved += 1;
  // 出錯當下就讀：persist 前要等登入還原（最多 8 秒），那時頁面狀態已經變了。
  const diag = moduleLoad ? readModuleLoadDiag() : '';
  const run = chain.then(() => persist(context, parsed, key, diag, moduleLoad));
  chain = run.then(() => undefined, () => undefined);
  void run.finally(() => {
    reserved = Math.max(0, reserved - 1);
  });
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
  storageBroken = false;
  reserved = 0;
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
