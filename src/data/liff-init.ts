// LIFF 只初始化一次。signIn、登出與 Mini App 預先初始化共用同一支 Promise。
// 成功之後再呼叫不再 init。失敗不留著拒絕的 Promise，否則「init 失敗後再登入」會永遠失敗
// （auth.login-resume.test.ts：再登入不受舊參數影響）。
// 本模組不在頂層載入 @line/liff。一般瀏覽器不呼叫 ensureLiffInit 就不會下載 SDK（T-041）。
// 取代建置期寫死單一 LIFF ID；為什麼：官方要求每個內部頻道 init 用自己的 ID（R2，顧問 §3.1059／§3.1063）。

import { setExternalLiffGetter, type ExternalLiffClient } from '@/core/open-external';
import { isLikelyMiniAppUserAgent } from './login-redirect';

type LiffSdk = typeof import('@line/liff').default;

const INTERNAL_CHANNEL_LIFF_IDS: ReadonlyMap<string, string> = new Map([
  ['2009525298', '2009525298-q6GkZrky'], // Developing
  ['2009525299', '2009525299-ETJO2cZp'], // Review
]);
export const LIFF_CHANNEL_STORAGE_KEY = 'fcb:liff-ch';

/** MINI App 內依開頁頻道選 LIFF ID；查不到或任何例外一律回建置變數（正式頻道行為不變）。 */
export function resolveLiffId(buildId: string): string {
  try {
    if (!isLikelyMiniAppUserAgent(navigator.userAgent || '')) return buildId;
    const own = (window as Window & { __fcbLiffCh?: unknown }).__fcbLiffCh;
    const ch = typeof own === 'string' ? own : sessionStorage.getItem(LIFF_CHANNEL_STORAGE_KEY);
    return (ch && INTERNAL_CHANNEL_LIFF_IDS.get(ch)) || buildId;
  } catch {
    return buildId;
  }
}

/** 與 auth.ts 的 LIFF_STEP_TIMEOUT_MS 相同（照 A LineAuth.init 的 8 秒）。 */
const LIFF_INIT_TIMEOUT_MS = 8000;

export class LiffSdkLoadError extends Error {
  readonly cause: unknown;
  constructor(cause: unknown) {
    super('[auth] LIFF SDK 載入失敗');
    this.name = 'LiffSdkLoadError';
    this.cause = cause;
  }
}

export function isLiffSdkLoadError(err: unknown): err is LiffSdkLoadError {
  return err instanceof LiffSdkLoadError;
}

let generation = 0;
let pending: Promise<LiffSdk> | null = null;
let ready: LiffSdk | null = null;

setExternalLiffGetter(() => ready as ExternalLiffClient | null);

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`[auth] ${label} 逾時（${ms}ms）`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function start(): Promise<LiffSdk> {
  const buildId = import.meta.env.VITE_LIFF_ID;
  if (!buildId) {
    throw new Error('[auth] 缺少 VITE_LIFF_ID 設定（請見 .env.example）');
  }
  const liffId = resolveLiffId(buildId);
  let sdk: LiffSdk;
  try {
    sdk = (await import('@line/liff')).default;
  } catch (err) {
    throw new LiffSdkLoadError(err);
  }
  await withTimeout(sdk.init({ liffId }), LIFF_INIT_TIMEOUT_MS, 'liff.init()');
  return sdk;
}

/** 進行中與成功後都回同一支 Promise。失敗後下一次才會再 init。 */
export function ensureLiffInit(): Promise<LiffSdk> {
  if (pending) return pending;
  const gen = generation;
  const run = start().then(
    (sdk) => {
      if (generation === gen) ready = sdk;
      return sdk;
    },
    (err: unknown) => {
      if (generation === gen) pending = null;
      throw err;
    },
  );
  pending = run;
  return run;
}

/**
 * 讀 LIFF SDK 在 liff.login 時存下的 PKCE codeVerifier（外部瀏覽器與 LINE 內建瀏覽器存在 localStorage，
 * key＝`LIFF_STORE:<liffId>:loginTmp`，見 @liff/store 的 setLoginTmp）。不載入 SDK。
 * 'present'＝有非空字串 codeVerifier；'absent'＝沒有這個 key；其餘（liffId 空、讀取例外、格式不符）'unknown'。
 * 依賴 SDK 內部格式，契約測試 liff-init.login-tmp.test.ts 用真的 @liff/store 寫入再讀回。
 * 升級 @line/liff 時這支測試紅了要先修這裡。
 */
export function readLoginCodeVerifierState(liffId: string): 'present' | 'absent' | 'unknown' {
  if (!liffId) return 'unknown';
  try {
    const raw = localStorage.getItem(`LIFF_STORE:${liffId}:loginTmp`);
    if (raw === null) return 'absent';
    const value: unknown = JSON.parse(raw);
    const verifier = value && typeof value === 'object' ? (value as { codeVerifier?: unknown }).codeVerifier : undefined;
    return typeof verifier === 'string' && verifier.length > 0 ? 'present' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** 已初始化完成的 LIFF；尚未 init 或 init 失敗回 null。不觸發 init，也不下載 SDK（個人頁查好友狀態用）。 */
export function getReadyLiff(): LiffSdk | null {
  return ready;
}

export function _resetLiffInitForTest(): void {
  generation += 1;
  pending = null;
  ready = null;
}
