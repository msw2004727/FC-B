// LINE LIFF → Firebase Auth 登入流程，以及 emulator 專用的 devSignIn。
//
// 正式模式：
//   liff.init → 未登入則 liff.login（帶 redirectUri 回到目前網址，M-036）→ 回到頁面後再次初始化
//   → 取 accessToken → 呼叫 Callable `createCustomToken`（Functions 端驗證 LINE token
//   並簽發 Firebase custom token） → signInWithCustomToken。
//
// emulator 模式：
//   以 `alg: "none"` 無簽章 JWT 呼叫 signInWithCustomToken。**僅** 在 emulator 模式可用。
//
// A 版 Functions 端 `createCustomToken` 會拒絕 localhost / 127.0.0.1 來源
// （`a-createCustomToken-guard.js`），B 端不得嘗試繞過——本地開發請一律使用 emulator + devSignIn。
//
// QA 測試模式（T-024）是經站長核准的第二條簽發路徑，走 issueQaTestToken：
// 伺服器驗證臨時密碼後簽發帶 qa claim 的 token，不是繞過 createCustomToken-guard，
// 也不可沿用 devSignIn。密碼僅供當次 request 使用，不得記錄、快取或附於錯誤。
//
// 審查專用登入（3b）是第三條簽發路徑，走 issueReviewerToken：帳號名＋密碼，伺服器簽發帶 reviewer 標記的 token。
// 密碼規則同 QA；只在 Android App 內有入口（core/android-app.ts）。

import { isIosApp } from '@/core/android-app';
import { createLanding, createMarkQuery } from '@/core/create-landing';
import { emit } from '@/core/events';
import { toast } from '@/ui/Toast';

import { dropAppProfile, saveAppProfile } from './app-profile';
import { writeAuthHint } from './auth-hint';
import { callFn } from './callables';
import { isReviewerMode, noteReviewerAuthUid, rememberReviewerUid } from './reviewer-mode';
import { getFirebase, shouldUseEmulator } from './firebase';
import { _resetLiffInitForTest, ensureLiffInit, isLiffSdkLoadError } from './liff-init';
import { holdForSignIn, markLeaving } from '@/core/leaving';
import { hurryTally, tally } from '@/core/tally';
import {
  buildCleanLoginRedirectUri,
  buildLoginRedirectUri,
  cleanLoginParamsFromUrl,
  hasHandoffParam,
  hasLoginRedirectParams,
  isIosStandaloneNow,
  LOGIN_HANDOFF_ENABLED,
  LOGIN_HANDOFF_STORAGE_KEY,
  markAutoLoginSuppressed,
  readReauthFlag,
  suppressAutoLoginThisPage,
} from './login-redirect';

export interface AuthUser {
  /** Firebase Auth uid；依 R-ID-002，正式模式即 LINE userId。 */
  uid: string;
  displayName: string | null;
  pictureUrl: string | null;
}

/** M-036：觸發 liff.login 重導向或開啟手機外部瀏覽器說明框時拋出，App 不應把此狀態當成登入失敗。 */
export class LoginRedirectingError extends Error {
  readonly isRedirecting = true;
  constructor(message = '[auth] LINE 登入重導向中') {
    super(message);
    this.name = 'LoginRedirectingError';
  }
}

export function isLoginRedirectingError(err: unknown): boolean {
  return (
    err instanceof LoginRedirectingError ||
    Boolean(err && typeof err === 'object' && (err as { isRedirecting?: unknown }).isRedirecting === true)
  );
}

/** B1-02：LINE 權杖經 LINE 確認無效、這次不自動重新登入時拋出；App 顯示「LINE 登入已過期」文案。 */
export class LineSessionExpiredError extends Error {
  readonly isLineSessionExpired = true;
  constructor(message = '[auth] LINE 登入已過期') {
    super(message);
    this.name = 'LineSessionExpiredError';
  }
}

export function isLineSessionExpiredError(err: unknown): boolean {
  return Boolean(
    err && typeof err === 'object' && (err as { isLineSessionExpired?: unknown }).isLineSessionExpired === true,
  );
}

/**
 * B1-02：同一分頁自動重新登入 LINE 的次數（照 A profile-form.js 的 `_lineLoginRetryCount`，最多 1 次）。
 * 讀不到、寫不進或寫完讀回不符（儲存空間不可用）一律回 false＝不自動導向，避免重導迴圈。
 */
const LINE_LOGIN_RETRY_KEY = '_lineLoginRetryCount';

/** 只讀不寫：這個分頁還能自動重試嗎（讀不到算不能）。 */
function lineLoginRetryAvailable(): boolean {
  try {
    return Number(sessionStorage.getItem(LINE_LOGIN_RETRY_KEY) || 0) < 1;
  } catch {
    return false;
  }
}

function claimLineLoginRetry(): boolean {
  try {
    const count = Number(sessionStorage.getItem(LINE_LOGIN_RETRY_KEY) || 0);
    if (!(count < 1)) return false;
    const next = String(count + 1);
    sessionStorage.setItem(LINE_LOGIN_RETRY_KEY, next);
    return sessionStorage.getItem(LINE_LOGIN_RETRY_KEY) === next;
  } catch {
    return false;
  }
}

function clearLineLoginRetry(): void {
  try {
    sessionStorage.removeItem(LINE_LOGIN_RETRY_KEY);
  } catch {
    /* ignore */
  }
}

/** 最後一次確認的登入帳號；undefined＝登入狀態尚未確定。 */
let lastKnownAuthUid: string | null | undefined;
let mobileHintAcknowledged = false;
/** 使用次數統計：剛在手機提示框按了確認，下一次 signIn 是同一次登入的接續（用一次就清掉）。 */
let hintContinues = false;

/** 同步取得最後確認的登入帳號（undefined＝尚未確定）。給「只用同帳號快照」等判斷用。 */
export function getLastKnownAuthUid(): string | null | undefined {
  return lastKnownAuthUid;
}

/**
 * M-036：手機外部瀏覽器才顯示登入提示。
 * LINE Mini App（inClient）與 LINE 內建瀏覽器（UA 含 Line/、非 Mini App）直接走 liff.login。
 */
export function isMobileExternalBrowser(inClient: boolean, userAgent: string): boolean {
  if (inClient) return false;
  if (/\bLine\//i.test(userAgent)) return false;
  return /Android|iPhone|iPad|iPod/i.test(userAgent);
}

export function acknowledgeMobileLoginHint(): void {
  mobileHintAcknowledged = true;
  hintContinues = true;
}

// 回跳網址清理搬到 login-redirect.ts（App 首屏要用、不必載入本檔的 Firebase 相依），這裡沿用並保留原匯出。
export { buildCleanLoginRedirectUri };

/** 登出（signOutAndReload、清除快取、QA 登出）執行中：期間 signIn 一律不做。 */
let signingOut = false;
/** 進行中的 signIn（共用同一支 Promise）。 */
let inflightSignIn: Promise<AuthUser> | null = null;

/** 測試用：歸零模組層的登入／登出狀態（同一測試檔多案共用模組時用）。 */
export function _resetAuthForTest(): void {
  lastKnownAuthUid = undefined;
  signingOut = false;
  inflightSignIn = null;
  _resetLiffInitForTest();
}

/**
 * 登出開始：這一頁擋自動登入、進行中的換發作廢（世代 +1）、signIn 暫停。
 * 回傳收尾函式：成功且即將重整時不放開閘門（重整前不再登入），失敗時放開。
 */
function beginSignOutGate(): (release: boolean) => void {
  const wasGated = signingOut;
  signingOut = true;
  signInGeneration += 1;
  suppressAutoLoginThisPage();
  emit('auth:signing-out', {});
  return (release) => {
    if (release && !wasGated) signingOut = false;
  };
}
/** 每次 signIn 的世代編號：換發逾時或有新的 signIn 之後，舊那次晚到的結果不採用。 */
let signInGeneration = 0;

/** liff.init／LIFF 登出的等待上限（照 A `LineAuth.init` 的 8 秒 `_withTimeout`）。 */
export const LIFF_STEP_TIMEOUT_MS = 8000;
/** createCustomToken＋signInWithCustomToken 的等待上限。 */
export const LOGIN_TOKEN_TIMEOUT_MS = 15_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`[auth] ${label} 逾時（${ms}ms）`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function emitAuth(uid: string | null): void {
  lastKnownAuthUid = uid;
  noteReviewerAuthUid(uid);
  writeAuthHint(uid !== null);
  // 登入狀態變成無人（主動登出、帳號被動失效）：首頁「我的下一場活動」快照（含 owner 與活動）一起清，
  // 不留到下一位在同裝置登入的人（顧問 §3.342，2026-11-19）。主動登出另由 clearAccountLocalState 清。
  if (uid === null) {
    try {
      for (const key of Object.keys(localStorage)) {
        // fcb:cpInvite:：賽事邀請代碼（12-08），鍵不含 uid，換人登入前一定要清（Opus 審 P2）。
        if (key.startsWith('fcb:home-next:') || key.startsWith('fcb:cp-list:') || key.startsWith('fcb:cpManage:') || key.startsWith('fcb:cpShowDraft:') || key.startsWith('fcb:cpInvite:')) localStorage.removeItem(key);
      }
    } catch {
      /* 儲存空間不可用就略過 */
    }
  }
  try {
    emit('auth:changed', { uid });
  } catch (err) {
    console.error('[auth] emit auth:changed 失敗', err);
  }
}

// ── 對外 API ───────────────────────────────────────────

/**
 * 正式登入流程（LINE LIFF → Firebase custom token）。
 * 失敗時拋錯，呼叫端需自行處理 UI。
 * interactive=false：開頁接手 LINE 授權回跳用；LIFF 沒有登入時不再導向 LINE（避免回跳失敗時無限重導），
 * 改拋 LoginRedirectingError（呼叫端不顯示錯誤）。
 */
export async function signIn(options: { interactive?: boolean; auto?: boolean } = {}): Promise<AuthUser> {
  // 瀏覽器轉交頁不能消耗 code（fcbHandoff 在最外層或 liff.state 內都算）。
  if (typeof location !== 'undefined' && hasHandoffParam(location.href)) {
    throw new LoginRedirectingError();
  }
  // 登出進行中（等 LIFF 登出或重整前）：不登入，頁面自動要求登入會在這裡停住（Opus P3-4）。
  if (signingOut) throw new LoginRedirectingError('[auth] 登出中，略過登入');
  // iOS App 內一律不載入 LIFF（會跳去 Safari 登入）：改開 App 的登入框，已有登入者就不開。不記網頁登入次數。
  if (isIosApp()) {
    cleanLoginParamsFromUrl();
    if (options.interactive !== false && !lastKnownAuthUid) emit('auth:mobile-login-hint', {});
    throw new LoginRedirectingError('[auth] 由 iOS App 登入');
  }
  // 進行中的 signIn 共用同一支 Promise：各頁按鈕與 App 接手同時登入時只 liff.init 一次，
  // 不會先完成的那次清掉另一次還沒讀到的 code（Grok 第三輪 P3）。
  if (inflightSignIn) return inflightSignIn;
  // 網址還帶授權回跳參數時一律非互動：各頁按鈕直接呼叫 signIn() 也不會在 code 被處理前 liff.login()
  // （Grok 第二輪 P3）。
  // 只有 LINE 授權回跳才帶 code；只帶 liff.state 是從分享連結打開，在站內就有結果。
  const returning = /[?&]code=/.test(location.search);
  const interactive = options.interactive !== false && !hasLoginRedirectParams(location.href);
  // 分享連結打開：沒登入 LINE 就不會帶去登入，等有結果才記開始。
  const late = !returning && !interactive;
  // 手機提示框按確認是同一次登入的接續，不再記一次開始（自動的也不會變成手動）。
  if (!returning && !late && !hintContinues) tally(options.auto ? 'fl_autologin_1' : 'fl_login_1');
  hintContinues = false;
  hurryTally();
  const release = holdForSignIn();
  const run = runSignIn(interactive);
  inflightSignIn = run;
  try {
    const user = await run;
    if (late) tally('fl_autologin_1');
    tally('fl_login_2');
    return user;
  } catch (err) {
    const failed = !isLoginRedirectingError(err);
    if (failed && late) tally('fl_autologin_1');
    if (failed || (returning && !interactive)) tally('fx_login_failed');
    throw err;
  } finally {
    release();
    if (inflightSignIn === run) inflightSignIn = null;
  }
}

/** 目前登入者 uid（最後已知；未知時看 Firebase currentUser，最多等 Auth 還原 8 秒）；讀不到回 null。 */
async function currentSignedInUid(): Promise<string | null> {
  if (lastKnownAuthUid) return lastKnownAuthUid;
  try {
    const ctx = await withTimeout(getFirebase(), LIFF_STEP_TIMEOUT_MS, '讀取 Firebase');
    const auth = ctx.auth as typeof ctx.auth & { authStateReady?: () => Promise<void> };
    if (typeof auth.authStateReady === 'function') {
      await withTimeout(auth.authStateReady(), LIFF_STEP_TIMEOUT_MS, '等待 Auth 還原');
    }
    return auth.currentUser?.uid ?? null;
  } catch {
    return null;
  }
}

async function runSignIn(interactive: boolean): Promise<AuthUser> {
  const generation = ++signInGeneration;
  // liff.init 之前就失敗的三處（emulator、缺設定、SDK 載入失敗）也先清回跳參數，
  // code 不留在網址被重整或分享（Grok 交叉審查 P2）。
  if (shouldUseEmulator()) {
    cleanLoginParamsFromUrl();
    throw new Error(
      '[auth] emulator 模式請改用 devSignIn(uid, claims)；正式 signIn 會呼叫 A 版 createCustomToken，' +
        '其會拒絕 localhost 來源。',
    );
  }

  const liffId = import.meta.env.VITE_LIFF_ID;
  if (!liffId) {
    cleanLoginParamsFromUrl();
    throw new Error('[auth] 缺少 VITE_LIFF_ID 設定（請見 .env.example）');
  }

  // 與 Mini App 預先初始化共用 ensureLiffInit：進行中與成功後都是同一支 Promise，不重複 init。
  // 成功／失敗之後的登入判斷與 redirectUri 維持原樣。
  let liff: Awaited<ReturnType<typeof ensureLiffInit>>;
  try {
    liff = await ensureLiffInit();
  } catch (err) {
    // 初始化失敗也要清掉回跳參數：留著舊 code 會讓下次 init 再拿過期 code 失敗（照 A init 失敗分支的 _cleanUrl）。
    // SDK 載入失敗同樣先清（Grok 交叉審查 P2）。
    cleanLoginParamsFromUrl();
    if (isLiffSdkLoadError(err)) {
      toast.show({ message: 'LIFF SDK 載入失敗、請重新整理頁面' });
      throw err.cause instanceof Error ? err.cause : err;
    }
    toast.show({ message: 'LINE 登入初始化失敗、請關閉 APP 重開' });
    throw err;
  }
  // 回跳的 code 已由 liff.init 處理完，清掉網址參數（照 A initSDK 之後的 _cleanUrl）。
  cleanLoginParamsFromUrl();

  if (!liff.isLoggedIn()) {
    if (!interactive) {
      throw new LoginRedirectingError('[auth] LINE 授權回跳後未取得登入');
    }
    return redirectToLineLogin(liff);
  }

  const accessToken = liff.getAccessToken();
  if (!accessToken) {
    throw new Error('[auth] 無法取得 LINE access token，LIFF session 可能失效');
  }

  let user: Awaited<ReturnType<typeof exchangeLineAccessToken>>;
  try {
    user = await exchangeLineAccessToken(accessToken, generation);
  } catch (err) {
    // B1-02：Functions 對任何 LINE 驗證例外都回 unauthenticated（含 LINE API 暫時失敗），
    // 不能一收到就登出 LINE；先向 LINE 確認這顆權杖本身：有效＝暫時失敗，同一顆重試一次；
    // LINE 明確回 401＝權杖已失效，才登出 LINE（必要時自動重新登入一次）；確認不了照原錯誤拋出。
    if (isAccountDeletionBlockedError(err)) {
      // 3a：整頁說明由這裡動態載入掛上，不經 App（入口不帶這段，顧問 §3.1881 F2）。載入失敗就只剩一般登入失敗處理。
      void import('@/features/account-deletion/blocked-mount')
        .then((m) => m?.mountDeletionBlocked())
        .catch(() => undefined);
      throw err;
    }
    if (!isUnauthenticatedError(err)) throw err;
    const verdict = await probeLineAccessToken(liff);
    if (verdict === 'valid') {
      if (signingOut || generation !== signInGeneration) throw err;
      user = await exchangeLineAccessToken(accessToken, generation);
    } else if (verdict === 'invalid') {
      return recoverInvalidLineSession(liff, interactive, generation);
    } else {
      throw err;
    }
  }

  let displayName: string | null = null;
  let pictureUrl: string | null = null;
  try {
    // 同一份結果交給會員文件同步（user-doc-sync.ts 讀 fcbProfile），登入時只呼叫一次 getProfile。
    const profile = await ((liff as { fcbProfile?: unknown }).fcbProfile = liff.getProfile());
    displayName = profile.displayName ?? null;
    pictureUrl = profile.pictureUrl ?? null;
  } catch (err) {
    console.warn('[auth] liff.getProfile() 失敗，僅使用 Firebase Auth 身份', err);
  }

  const authUser: AuthUser = {
    uid: user.uid,
    displayName: displayName ?? user.displayName ?? null,
    pictureUrl: pictureUrl ?? user.photoURL ?? null,
  };
  clearLineLoginRetry();
  readReauthFlag(true);
  emitAuth(authUser.uid);
  return authUser;
}

type LiffClient = Awaited<ReturnType<typeof ensureLiffInit>>;

/**
 * LIFF 未登入且是互動式登入：導向 LINE 登入（原 runSignIn 內的同一段，B1-02 自動重新登入共用）。
 * claimRetry：B1-02 自動重新登入時在導向／顯示提示前一刻佔用重試次數，佔不到就改顯示「LINE 登入已過期」；一般登入恆為 true。
 */
async function redirectToLineLogin(
  liff: LiffClient,
  claimRetry: () => boolean = () => true,
): Promise<never> {
  // M-036：手機外部瀏覽器先顯示 LINE 登入提示框（照 A `js/line-auth.js` login 的同一段檢查）
  let inClient = false;
  try {
    inClient = liff.isInClient();
  } catch {
    inClient = false;
  }
  if (!mobileHintAcknowledged && isMobileExternalBrowser(inClient, navigator.userAgent)) {
    if (!claimRetry()) return lineSessionExpired();
    emit('auth:mobile-login-hint', {});
    throw new LoginRedirectingError('[auth] 等待手機外部瀏覽器登入提示確認');
  }
  // 導向 LINE 前再確認一次：Firebase 已有登入者（整頁打開時 Auth 晚一步還原）就不導向（Grok 第三輪 P1）。
  // 登出在這段期間開始也不導向。
  // 例外（design §23）：刪除帳號申請頁的重新登入旗標還有效時，已有登入者也照樣導向（不先登出），回跳固定回申請頁。
  const reauth = readReauthFlag();
  if ((!reauth && await currentSignedInUid() !== null) || signingOut) {
    throw new LoginRedirectingError('[auth] 已有登入者，不導向 LINE');
  }
  if (!claimRetry()) return lineSessionExpired();
  // liff.login() 會觸發 OAuth 重導向；呼叫後通常不會返回。
  // M-036：照 A 帶 redirectUri＝目前網址（清理 OAuth 與廣告參數後），登入完回到原本那頁；在首頁時不帶。不顯示失敗錯誤。
  // 重新登入旗標：固定 <origin>/account/delete，不取目前網址的路徑或 query（主畫面轉交也用這個）。
  // 從開團專用網址進站：只帶首頁＋記號，不帶整串 UTM 與 fbclid（太長會還原失敗，也不必交給 LINE）。
  const mark = createLanding.here ? createMarkQuery() : '';
  const redirectUri = reauth
    ? new URL('/account/delete', location.origin).toString()
    : mark ? `${location.origin}/${mark}` : buildLoginRedirectUri(location.href);
  if (LOGIN_HANDOFF_ENABLED && isIosStandaloneNow()) {
    // 這次之後要再經過提示框；B1-02 不會自己發起轉交。載入失敗不退回一般 liff.login。
    mobileHintAcknowledged = false;
    const handoff = await import('@/features/login-handoff/start');
    const uri = await handoff.beginLoginHandoff(redirectUri);
    if (uri === null) throw new LoginRedirectingError();
    markLeaving();
    liff.login({ redirectUri: uri });
    throw new LoginRedirectingError();
  }
  markLeaving();
  if (redirectUri === new URL('/', location.origin).toString()) {
    liff.login();
  } else {
    liff.login({ redirectUri });
  }
  throw new LoginRedirectingError();
}

/** createCustomToken 對停用中（刪除執行中）的帳號回 permission-denied＋ACCOUNT_DELETION_IN_PROGRESS（FC functions/index.js）。 */
export function isAccountDeletionBlockedError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { message?: unknown }).message === 'ACCOUNT_DELETION_IN_PROGRESS');
}

function isUnauthenticatedError(err: unknown): boolean {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return code === 'unauthenticated' || code === 'functions/unauthenticated';
}

/**
 * 用同一顆權杖向 LINE 取個人資料，判斷權杖本身是否有效。
 * LIFF 2.31.2 的 getProfile 先經權限檢查打 oauth2/v2.1/verify：過期或無效權杖是 HTTP 400、code 'invalid_request'；
 * 通過後打 v2/profile，401 拋 code '401'；本機沒有權杖拋 'UNAUTHORIZED'＋「Need access_token…」。
 * 只有這三種算明確失效。同意視窗被取消（'UNAUTHORIZED'＋「user didn't allow the agreement」）、
 * 逾時、網路、403、429、5xx 與其他代碼一律 unknown，不登出。
 * （取代 471dbcd 只認 '401'／'UNAUTHORIZED'：過期權杖實際走 400 invalid_request，會判成 unknown，Grok 初審 P1。）
 */
async function probeLineAccessToken(liff: LiffClient): Promise<'valid' | 'invalid' | 'unknown'> {
  try {
    await withTimeout(liff.getProfile(), LIFF_STEP_TIMEOUT_MS, '確認 LINE 權杖');
    return 'valid';
  } catch (err) {
    const { code, message } = err && typeof err === 'object'
      ? (err as { code?: unknown; message?: unknown })
      : { code: undefined, message: undefined };
    if (code === '401' || code === 'invalid_request') return 'invalid';
    if (code === 'UNAUTHORIZED' && typeof message === 'string' && message.includes('Need access_token')) {
      return 'invalid';
    }
    return 'unknown';
  }
}

/**
 * LINE 權杖已確認失效：登出 LINE（清掉 LIFF 存的失效權杖，之後按登入會走正常的 liff.login）。
 * 只有「使用者按的互動式登入、不在 LINE App 內、這個分頁還沒自動重試過、sessionStorage 可用」時才自動導向 LINE 一次；
 * 其餘（帶回跳參數＝非互動、已重試過、儲存空間不可用、Mini App）只顯示專屬文案，不導向。
 */
async function recoverInvalidLineSession(
  liff: LiffClient,
  interactive: boolean,
  generation: number,
): Promise<never> {
  // 等 LINE 確認期間開始登出或有新的登入：這次的結果作廢，不登出 LINE、不導向。
  if (signingOut || generation !== signInGeneration) {
    throw new Error('[auth] 登入換發已過期，略過');
  }
  try {
    liff.logout();
  } catch (err) {
    console.warn('[auth] 清除失效的 LINE 登入失敗', err);
  }
  let inClient = true;
  try {
    inClient = liff.isInClient();
  } catch {
    inClient = true;
  }
  if (interactive && !inClient && lineLoginRetryAvailable()) {
    // 計數在真正導向（或顯示手機登入提示）前一刻才寫：中途發現已有登入者或開始登出就不白用這一次（Grok 初審 P3）。
    return redirectToLineLogin(liff, claimLineLoginRetry);
  }
  return lineSessionExpired();
}

function lineSessionExpired(): never {
  emit('auth:line-session-expired', {});
  throw new LineSessionExpiredError();
}

/** 用 custom token 登入 Firebase；stale() 為真時這次作廢（送出前不送，送出後才回來就登出）。 */
async function applyCustomToken(customToken: string, stale: () => boolean) {
  const [authMod, ctx] = await Promise.all([import('firebase/auth'), getFirebase()]);
  if (stale()) {
    throw new Error('[auth] 登入換發已過期，略過晚到的結果');
  }
  const credential = await authMod.signInWithCustomToken(ctx.auth, customToken);
  // 已送出的 signInWithCustomToken 在逾時或登出開始後才回來：立刻登出丟掉這次登入（Grok 第三輪 P3）。
  if (stale()) {
    try {
      await authMod.signOut(ctx.auth);
    } catch (err) {
      console.error('[auth] 丟棄過期登入時登出失敗', err);
    }
    throw new Error('[auth] 登入換發已過期，已登出晚到的登入');
  }
  return credential.user;
}

/**
 * createCustomToken＋signInWithCustomToken（每次各自 15 秒上限）。
 * 換發 Firebase 登入：Callable 預設約 70 秒才放棄，登入鈕會一直停著；設 15 秒上限（Grok 交叉審查 P3）。
 * 逾時、或之後又有新的 signIn／登出開始：這次晚到的 custom token 不再拿去登入（Grok 第二輪 P3）。
 */
async function exchangeLineAccessToken(accessToken: string, generation: number) {
  let expired = false;
  return withTimeout((async () => {
    const { customToken: rawCustomToken } = await callFn('createCustomToken', { accessToken });
    if (typeof rawCustomToken !== 'string' || !rawCustomToken) {
      throw new Error('[auth] createCustomToken 未回傳 customToken');
    }
    return applyCustomToken(rawCustomToken, () => expired || signingOut || generation !== signInGeneration);
  })(), LOGIN_TOKEN_TIMEOUT_MS, '登入換發').catch((err: unknown) => {
    expired = true;
    throw err;
  });
}

// ── iOS App 登入（App 用 LINE SDK 登入後把憑證交給網站；入口在 features/ios-login/bridge.ts）──

export type AppSignInBlock = 'busy' | 'signed_in' | 'unavailable';

export type AppSignInStart =
  | { ok: true; generation: number }
  | { ok: false; reason: AppSignInBlock };

/** App 現在不能登入的原因；可以登入回 null。還原狀態讀不到不當成沒登入。只看狀態，不影響進行中的登入。 */
export async function checkAppSignIn(): Promise<AppSignInBlock | null> {
  const busy = (): boolean => signingOut || inflightSignIn !== null;
  if (busy()) return 'busy';
  try {
    const { auth } = await withTimeout(getFirebase(), LIFF_STEP_TIMEOUT_MS, '讀取 Firebase');
    await withTimeout(auth.authStateReady(), LIFF_STEP_TIMEOUT_MS, '等待 Auth 還原');
    if (auth.currentUser) return 'signed_in';
  } catch {
    return 'unavailable';
  }
  return busy() ? 'busy' : null;
}

/** App 登入開始前：沒有人登入、也沒有登入或登出在進行才放行。 */
export async function prepareAppSignIn(): Promise<AppSignInStart> {
  // 檢查完到換世代之間不能有空檔，所以同步再看一次
  const reason = await checkAppSignIn() ?? (signingOut || inflightSignIn !== null ? 'busy' : null);
  return reason ? { ok: false, reason } : { ok: true, generation: ++signInGeneration };
}

/**
 * 用 App 交來的憑證登入。不記入登入次數統計（避免和網頁登入的數字混在一起）。
 * 和網頁登入不同：開始之後若已有別人登入，這次作廢，而且不能動到別人的登入——
 * - 送出前：currentUser 不是空的就不送。
 * - 送出期間：Firebase 換上這次的登入者之前會先問 beforeAuthStateChanged，這時已有登入者就中止，不覆蓋。
 * - 回來之後才發現作廢：currentUser 還是這次的登入者才登出。
 * profile（選填）是 App 交來的 LINE 暱稱與頭像；會員代號只取自憑證，不看 App 給的。
 */
export async function signInWithAppToken(customToken: string, generation: number, profile?: unknown): Promise<void> {
  let expired = false;
  let savedProfile: string | null = null;
  const stale = (): boolean => expired || signingOut || generation !== signInGeneration;
  const release = holdForSignIn();
  try {
    const uid = await withTimeout((async () => {
      const tokenUid = customTokenUid(customToken);
      if (tokenUid === null) throw new Error('[auth] App 登入憑證格式不符');
      const [authMod, { auth }] = await Promise.all([import('firebase/auth'), getFirebase()]);
      const signedIn = () => auth.currentUser;
      if (stale() || signedIn()) throw new Error('[auth] App 登入已作廢');
      // 送出前就要存好：登入一成功監聽就會啟動建檔，可能比這裡先跑。
      savedProfile = saveAppProfile(tokenUid, profile);
      const stopGuard = authMod.beforeAuthStateChanged(auth, (next) => {
        if (next?.uid === tokenUid && signedIn()) throw new Error('[auth] 已有登入者');
      });
      let user: Awaited<ReturnType<typeof authMod.signInWithCustomToken>>['user'];
      try {
        ({ user } = await authMod.signInWithCustomToken(auth, customToken));
      } finally {
        stopGuard();
      }
      if (stale() || signedIn() !== user) {
        if (signedIn() === user) await authMod.signOut(auth);
        throw new Error('[auth] App 登入已作廢');
      }
      return user.uid;
    })(), LOGIN_TOKEN_TIMEOUT_MS, 'App 登入');
    emitAuth(uid);
  } catch (err) {
    expired = true;
    if (savedProfile !== null) dropAppProfile(savedProfile);
    throw err;
  } finally {
    release();
  }
}

/**
 * 僅 emulator 模式可用：以無簽章 custom token 直接登入。
 * 正式建置呼叫會拋錯。
 */
export async function devSignIn(
  uid: string,
  claims: Record<string, unknown> = {},
): Promise<AuthUser> {
  if (!shouldUseEmulator()) {
    throw new Error('[auth] devSignIn 僅在 emulator 模式可用（VITE_FIREBASE_EMULATOR=1 且非 PROD）');
  }
  if (!uid) throw new Error('[auth] devSignIn 需要 uid');

  const nowSec = Math.floor(Date.now() / 1000);
  const token = buildUnsignedCustomToken(uid, claims, nowSec);

  const [authMod, ctx] = await Promise.all([import('firebase/auth'), getFirebase()]);
  const credential = await authMod.signInWithCustomToken(ctx.auth, token);
  const user = credential.user;
  emitAuth(user.uid);
  return {
    uid: user.uid,
    displayName: user.displayName,
    pictureUrl: user.photoURL,
  };
}

/** 登出 Firebase Auth；不主動 liff.logout（使用者按的登出走 signOutAndReload）。 */
export async function signOut(): Promise<void> {
  const [authMod, ctx] = await Promise.all([import('firebase/auth'), getFirebase()]);
  await authMod.signOut(ctx.auth);
}

/** LIFF 已登入就登出（本次還沒 init 過先 init）；沒有 LIFF 設定、或在 iOS App 內（不會有 LIFF 登入）時略過。 */
async function logoutLiff(): Promise<void> {
  const liffId = import.meta.env.VITE_LIFF_ID;
  if (!liffId || shouldUseEmulator() || isIosApp()) return;
  // 走同一支 ensureLiffInit：預先初始化或剛登入過就不會再 init。
  const liff = await ensureLiffInit();
  if (liff.isLoggedIn()) liff.logout();
}

/** 只做 LINE 登出（最多等 8 秒，失敗只記錄）；給抽屜「清除快取」在刪 LIFF* 之前用。 */
export async function logoutLineSession(): Promise<void> {
  try {
    await withTimeout(logoutLiff(), LIFF_STEP_TIMEOUT_MS, 'LINE 登出');
  } catch (err) {
    console.warn('[auth] LINE 登出失敗', err);
  }
}

/**
 * 使用者按「登出」：照 A `LineAuth.logout`——Firebase signOut → LIFF 已登入則 liff.logout()
 * （本次沒 init 過先 init，最多等 8 秒）→ 清本機帳號資料（含 LIFF* key）與登入旗標 → 重新整理。
 * 取代 ddc5ad9 的「先清本機再 LIFF」：先刪 LIFF* 會讓之後 init 認不出登入而跳過 liff.logout（Grok 交叉審查 P2）；
 * LIFF 逾時或失敗時，重整前照樣刪 LIFF* key。
 * Firebase signOut 失敗：使用者其實仍登入，不清旗標、不重整，提示重試，回傳 false（Grok 交叉審查 P2）。
 * QA 帳號（claims.qa）：照橫幅「登出 QA」走 signOutQa（不 init LIFF、不重整，Grok 第二輪 P3）。
 * 帳號狀態讀不到（unknown，最多等 8 秒）：不 init LIFF，其餘照做。
 * 重整前寫「剛登出」旗標：重整後這次開頁不自動要求登入（公開個人頁不會又被送去 LINE，Grok 第二輪 P1）。
 * 執行期間 signIn 一律不做（Opus P3-4）。
 */
export async function signOutAndReload(
  reload: () => void = () => location.reload(),
): Promise<boolean> {
  if (signingOut) return false;
  // 一開始就關閘：這一頁擋自動登入、進行中的換發作廢（Grok 第三輪 P1、P3）。
  const endGate = beginSignOutGate();
  let release = true;
  try {
    let status: QaAccountStatus;
    try {
      status = await withTimeout(inspectQaAccount(), LIFF_STEP_TIMEOUT_MS, '讀取帳號狀態');
    } catch {
      status = { kind: 'unknown' };
    }
    if (status.kind === 'qa') {
      try {
        const current = await getCurrentUser();
        return current !== null && await signOutQa(current.uid);
      } catch (err) {
        console.error('[auth] QA 登出失敗', err);
        toast.show({ message: '登出失敗，請再試一次' });
        return false;
      }
    }
    // 審查帳號（3b）：同 QA，走 signOutReviewer（不碰 LINE、不重整）。
    if (status.kind === 'regular' && isReviewerMode()) {
      try {
        const current = await getCurrentUser();
        return current !== null && await signOutReviewer(current.uid);
      } catch (err) {
        console.error('[auth] 審查帳號登出失敗', err);
        toast.show({ message: '登出失敗，請再試一次' });
        return false;
      }
    }
    try {
      await signOut();
    } catch (err) {
      console.error('[auth] 登出 Firebase 失敗', err);
      toast.show({ message: '登出失敗，請再試一次' });
      return false;
    }
    if (status.kind !== 'unknown') await logoutLineSession();
    clearAccountLocalState();
    lastKnownAuthUid = null;
    writeAuthHint(false);
    markAutoLoginSuppressed('logout');
    // 即將重整：閘門不放開，重整前這一頁不會再登入（Grok 第三輪 P3）。
    release = false;
    try {
      reload();
    } catch (err) {
      console.error('[auth] 重新整理失敗', err);
    }
    return true;
  } finally {
    endGate(release);
  }
}

/**
 * 抽屜「清除快取」的登出段：與 signOutAndReload 同一道閘（signOut 之前就擋這一頁的自動登入）→
 * Firebase signOut → LINE 登出（最多 8 秒）→ 寫剛登出旗標。
 * 回傳 false＝Firebase 登出失敗（已提示），呼叫端不可刪 LIFF*、不可重整（Grok 第三輪 P2）。
 * 回傳 true 時閘門不放開（呼叫端接著清快取並重整）。
 */
export async function signOutForCacheClear(): Promise<boolean> {
  const endGate = beginSignOutGate();
  try {
    await signOut();
  } catch (err) {
    console.error('[auth] 清除快取時登出 Firebase 失敗', err);
    toast.show({ message: '登出失敗，請再試一次' });
    endGate(true);
    return false;
  }
  await logoutLineSession();
  lastKnownAuthUid = null;
  writeAuthHint(false);
  markAutoLoginSuppressed('logout');
  return true;
}

export interface QaClaims {
  persona: string | null;
  agent: string | null;
  /** qaExp：epoch ms；claim 缺或型別不符為 null。 */
  exp: number | null;
}

// 出處：SideDrawer.tsx executeClearCache；限清帳號相關資料，避免影響離線資源與主題等與帳號無關的設定。
// 'fcb:events-snapshot:'：活動列表快照以登入者 uid 分隔，內含他人的 blockedUids／creatorUid 等欄位，登出（整頁重載後是訪客）時不會再被讀到也不會被覆寫，必須在這裡清掉（顧問 §3.106，L-43）。
// B1-05：補 'shub_qr_'（UidQrModal 的本人 QR 快取）與 admin_stealth（stealth.ts 的隱身開關），登出與清除快取共用這份清單。
// 'fcb:home-next:'：首頁「我的下一場活動」快照（含 owner uid 與報名活動），登出與清除快取一起清（2026-11-19）。
// 'fcb:cp-list:'：站內賽事清單快照（含 owner uid 與本人主辦／草稿賽事名稱），登出與清除快取一起清（2026-11-21，顧問 §3.553）。
// 'fcb:cpShowDraft:'：賽事清單「顯示籌備中」的本機記憶（key 含 uid），登出與清除快取一起清（2026-12-07）。
// 'fcb:profile-quick-tab'：「我的」上次打開的頁籤（= profile/quick-tab-memory.ts，測試鎖住同值；不 import，避免把個人頁模組拉進入口），換人不沿用（2026-12-14）。
const ACCOUNT_STORAGE_PREFIXES = ['shub_c_', 'shub_ts_', 'shub_cache_', 'shub_qr_', 'LIFF', 'toosterx:auth', 'fcb:events-snapshot:', 'fcb:home-next:', 'fcb:cp-list:', 'fcb:cpManage:', 'fcb:cpShowDraft:', 'fcb:cpInvite:'];
const ACCOUNT_STORAGE_EXACT_KEYS = [
  'sporthub_auto_exp_rules',
  'sporthub_auto_exp_logs',
  'admin_stealth',
  LOGIN_HANDOFF_STORAGE_KEY,
  'fcb:profile-quick-tab',
];

/** 換帳號前拍下的帳號相關 localStorage（key → 當時的值）。 */
export type AccountLocalSnapshot = ReadonlyMap<string, string | null>;

/** 目前 localStorage 內屬於帳號的 key 與值；儲存空間不可用回空表。 */
export function snapshotAccountLocalState(): AccountLocalSnapshot {
  const snapshot = new Map<string, string | null>();
  try {
    for (const key of Object.keys(localStorage)) {
      if (
        ACCOUNT_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
        ACCOUNT_STORAGE_EXACT_KEYS.includes(key)
      ) {
        snapshot.set(key, localStorage.getItem(key));
      }
    }
  } catch {
    /* ignore */
  }
  return snapshot;
}

/**
 * 清掉上一位使用者殘留的本機帳號資料；signOutQa 與 QA 登入切換帳號共用。
 * 不帶參數＝清掉此刻所有帳號相關 key（登出）。
 * 帶 snapshot＝只清「快照時存在、且現在值沒被改寫」的 key：換帳號時 Firebase 的觀察者可能在
 * signInWithCustomToken 回傳前就觸發，新帳號當下寫入的同前綴 key（或改寫同名 key）不會被誤清。
 * sessionStorage `_lineLoginRetryCount` 兩種模式都清。
 * options.keepLiff：保留 LIFF* key（QA 登出不碰 LINE 的工作階段，Grok 第三輪 P3）。
 * 儲存空間不可用或單一 key 移除失敗都靜默略過（其餘 key 照清）。
 */
export function clearAccountLocalState(
  snapshot?: AccountLocalSnapshot,
  options: { keepLiff?: boolean } = {},
): void {
  let targets: string[] = [];
  try {
    if (snapshot === undefined) {
      targets = Object.keys(localStorage).filter(
        (key) =>
          ACCOUNT_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
          ACCOUNT_STORAGE_EXACT_KEYS.includes(key),
      );
    } else {
      for (const [key, value] of snapshot) {
        if (localStorage.getItem(key) === value) targets.push(key);
      }
    }
  } catch {
    /* ignore */
  }
  if (options.keepLiff === true) targets = targets.filter((key) => !key.startsWith('LIFF'));

  for (const key of targets) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }

  try {
    sessionStorage.removeItem('_lineLoginRetryCount');
  } catch {
    /* ignore */
  }
}

/**
 * QA 測試模式登入：呼叫 issueQaTestToken → signInWithCustomToken。密碼不落地（見檔頭規則）。
 * 登入前若**確認**是非 QA 帳號（一般 LINE 帳號），成功後才清掉該帳號殘留的本機資料（clearAccountLocalState）；
 * 登入前帳號狀態讀不到（unknown）時保守不清理，QA 登入照常完成——殘留的 key 會在日後 signOutQa 時清掉。
 * 密碼錯誤、伺服器拒絕或 signInWithCustomToken 失敗時，原帳號與它的本機資料一律不動。
 */
export async function signInWithQa(password: string, persona: string): Promise<AuthUser> {
  try {
    if (password === '' || persona === '') {
      throw new Error('[auth] QA login failed');
    }

    const { customToken } = await callFn('issueQaTestToken', { password, persona });
    if (typeof customToken !== 'string' || customToken.length === 0) {
      throw new Error('[auth] QA login failed');
    }

    const [authMod, ctx] = await Promise.all([import('firebase/auth'), getFirebase()]);
    // 伺服器已接受密碼；此刻 currentUser 仍是登入前的帳號，換人前先確認它是不是一般帳號，
    // 並拍下它的帳號相關 key（之後只清這些，新帳號在觀察者回呼中寫入的不會被誤清）。
    const previous = ctx.auth.currentUser;
    const previousStatus = previous != null ? await inspectQaAccount(previous.uid) : null;
    const leftover = previousStatus?.kind === 'regular' ? snapshotAccountLocalState() : null;
    const credential = await authMod.signInWithCustomToken(ctx.auth, customToken);
    const user = credential.user;
    if (leftover !== null) clearAccountLocalState(leftover);
    emitAuth(user.uid);
    return {
      uid: user.uid,
      displayName: user.displayName,
      pictureUrl: user.photoURL,
    };
  } catch {
    throw new Error('[auth] QA login failed');
  }
}

/**
 * 目前登入者的 QA 狀態，四種：
 * - none：沒有登入者；
 * - qa：claims.qa === true，附 claims；
 * - regular：成功讀到 token claims，且確認 claims.qa !== true（一般帳號）；
 * - unknown：讀不到——getFirebase／getIdTokenResult 拋錯、uid 與 expectedUid 不符、讀取途中換人。
 * 呼叫端要「確認是一般帳號才動作」時只能認 regular，unknown 不得當成一般帳號。
 */
export type QaAccountStatus =
  | { kind: 'none' }
  | { kind: 'qa'; claims: QaClaims }
  | { kind: 'regular' }
  | { kind: 'unknown' };

/**
 * 讀目前登入者的 QA 狀態。不強制刷新 token。
 * 有帶 expectedUid 時，讀取前與 getIdTokenResult 之後都必須仍是該 uid（否則 unknown）。
 * 沒帶參數時不核對 uid。
 */
export async function inspectQaAccount(expectedUid?: string): Promise<QaAccountStatus> {
  try {
    const ctx = await getFirebase();
    const currentUser = ctx.auth.currentUser;
    if (!currentUser) return { kind: 'none' };
    if (expectedUid !== undefined && currentUser.uid !== expectedUid) return { kind: 'unknown' };

    const { claims } = await currentUser.getIdTokenResult();
    if (
      ctx.auth.currentUser !== currentUser ||
      (expectedUid !== undefined && currentUser.uid !== expectedUid)
    ) {
      return { kind: 'unknown' };
    }
    if (claims.qa !== true) return { kind: 'regular' };

    return {
      kind: 'qa',
      claims: {
        persona:
          typeof claims.qaPersona === 'string' && claims.qaPersona.length > 0
            ? claims.qaPersona
            : null,
        agent:
          typeof claims.qaAgent === 'string' && claims.qaAgent.length > 0
            ? claims.qaAgent
            : null,
        exp:
          typeof claims.qaExp === 'number' && Number.isFinite(claims.qaExp)
            ? claims.qaExp
            : null,
      },
    };
  } catch {
    return { kind: 'unknown' };
  }
}

/**
 * 目前登入者的 QA claims；未登入、不是 QA、或任何讀不到的情況一律回 null。
 * 需要分辨「確認不是 QA」與「讀不到」時改用 inspectQaAccount。
 */
export async function readQaClaims(expectedUid?: string): Promise<QaClaims | null> {
  const status = await inspectQaAccount(expectedUid);
  return status.kind === 'qa' ? status.claims : null;
}

/**
 * 登出 QA：expectedUid 是按下登出當下要結束的使用者；
 * currentUser 為 null 或 uid 不符時不 signOut、不清任何 key 並回 false，
 * 相符且 signOut 成功並清完 localStorage 前綴（LIFF* 保留）與 sessionStorage `_lineLoginRetryCount` 後回 true。
 * 取代原「signOut 拒絕仍清理、LIFF* 一併清」：拒絕時使用者仍登入，不清任何 key 照樣拒絕；
 * QA 登出不碰 LINE 工作階段，LIFF* 保留（Grok 第三輪 P3）。
 * 執行期間與 signOutAndReload 同一道閘（這一頁擋自動登入、signIn 暫停），QA 橫幅登出也一樣（Grok 第三輪 P3）。
 */
export async function signOutQa(expectedUid: string): Promise<boolean> {
  const ctx = await getFirebase();
  const currentUser = ctx.auth.currentUser;
  if (currentUser == null || currentUser.uid !== expectedUid) return false;

  const endGate = beginSignOutGate();
  try {
    await signOut();
    clearAccountLocalState(undefined, { keepLiff: true });
  } finally {
    endGate(true);
  }

  return true;
}

/** custom token（JWT）payload 的 uid；解析不了回 null。只用來提早標記審查模式，不做任何授權判斷。 */
function customTokenUid(token: string): string | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const uid = (JSON.parse(json) as { uid?: unknown }).uid;
    return typeof uid === 'string' && uid.length > 0 ? uid : null;
  } catch {
    return null;
  }
}

/**
 * 審查專用登入（3b）：呼叫 issueReviewerToken → signInWithCustomToken。密碼不落地（見檔頭規則）。
 * 換人前的本機資料處理同 signInWithQa：確認原帳號是一般帳號才在成功後清它的帳號資料。
 * signInWithCustomToken 之前先記下審查 uid，讓登入當下的自動寫入就能跳過（reviewer-mode.ts）。
 * 任何失敗一律丟同一個錯誤（畫面只顯示「無法登入」）；失敗時把提早記下的 uid 撤回。
 */
export async function signInWithReviewer(agentId: string, password: string): Promise<AuthUser> {
  let marked = false;
  try {
    const agent = agentId.trim().toLowerCase();
    if (agent === '' || password === '') throw new Error('[auth] reviewer login failed');

    const { customToken } = await callFn('issueReviewerToken', { agentId: agent, password });
    if (typeof customToken !== 'string' || customToken.length === 0) {
      throw new Error('[auth] reviewer login failed');
    }

    const [authMod, ctx] = await Promise.all([import('firebase/auth'), getFirebase()]);
    const previous = ctx.auth.currentUser;
    const previousStatus = previous != null ? await inspectQaAccount(previous.uid) : null;
    const leftover = previousStatus?.kind === 'regular' ? snapshotAccountLocalState() : null;
    const earlyUid = customTokenUid(customToken);
    if (earlyUid !== null) {
      rememberReviewerUid(earlyUid);
      marked = true;
    }
    const credential = await authMod.signInWithCustomToken(ctx.auth, customToken);
    const user = credential.user;
    if (leftover !== null) clearAccountLocalState(leftover);
    rememberReviewerUid(user.uid);
    marked = true;
    emitAuth(user.uid);
    return {
      uid: user.uid,
      displayName: user.displayName,
      pictureUrl: user.photoURL,
    };
  } catch {
    if (marked) rememberReviewerUid(null);
    throw new Error('[auth] reviewer login failed');
  }
}

/**
 * 目前登入者是不是審查帳號（讀 token claims 的 reviewer === true，附到期時間）。
 * none：沒有登入者；regular：確認不是；unknown：讀不到或途中換人。
 */
export type ReviewerAccountStatus =
  | { kind: 'none' }
  | { kind: 'reviewer'; expiresAt: number | null }
  | { kind: 'regular' }
  | { kind: 'unknown' };

export async function inspectReviewerAccount(expectedUid?: string): Promise<ReviewerAccountStatus> {
  try {
    const ctx = await getFirebase();
    const currentUser = ctx.auth.currentUser;
    if (!currentUser) return { kind: 'none' };
    if (expectedUid !== undefined && currentUser.uid !== expectedUid) return { kind: 'unknown' };

    const { claims } = await currentUser.getIdTokenResult();
    if (
      ctx.auth.currentUser !== currentUser ||
      (expectedUid !== undefined && currentUser.uid !== expectedUid)
    ) {
      return { kind: 'unknown' };
    }
    if (claims.reviewer !== true) return { kind: 'regular' };
    const exp = claims.reviewerExpiresAt;
    return {
      kind: 'reviewer',
      expiresAt: typeof exp === 'number' && Number.isFinite(exp) ? exp : null,
    };
  } catch {
    return { kind: 'unknown' };
  }
}

/**
 * 登出審查帳號：規則同 signOutQa（uid 不符不動作回 false；LIFF* 保留；與 signOutAndReload 同一道閘）。
 * 清本機帳號資料時審查標記（toosterx:auth:reviewer）一併清掉。
 */
export async function signOutReviewer(expectedUid: string): Promise<boolean> {
  const ctx = await getFirebase();
  const currentUser = ctx.auth.currentUser;
  if (currentUser == null || currentUser.uid !== expectedUid) return false;

  const endGate = beginSignOutGate();
  try {
    await signOut();
    clearAccountLocalState(undefined, { keepLiff: true });
  } finally {
    endGate(true);
  }

  return true;
}

/** 訂閱 Auth 狀態變更；回傳取消訂閱函式。第一次呼叫會先 lazy 載入 firebase/auth。 */
export function onAuthChanged(cb: (user: AuthUser | null) => void): () => void {
  let stop: (() => void) | null = null;
  let cancelled = false;

  void (async () => {
    try {
      const [authMod, ctx] = await Promise.all([import('firebase/auth'), getFirebase()]);
      if (cancelled) return;
      const unsubscribe = authMod.onAuthStateChanged(ctx.auth, (user) => {
        const au: AuthUser | null = user
          ? { uid: user.uid, displayName: user.displayName, pictureUrl: user.photoURL }
          : null;
        try {
          cb(au);
        } catch (err) {
          console.error('[auth] onAuthChanged listener 拋錯', err);
        }
        emitAuth(user?.uid ?? null);
      });
      if (cancelled) unsubscribe();
      else stop = unsubscribe;
    } catch (err) {
      console.error('[auth] onAuthChanged 初始化失敗', err);
    }
  })();

  return () => {
    cancelled = true;
    if (stop) {
      stop();
      stop = null;
    }
  };
}

/** 讀取目前登入者；未登入回傳 null。 */
export async function getCurrentUser(): Promise<AuthUser | null> {
  const ctx = await getFirebase();
  const user = ctx.auth.currentUser;
  if (!user) return null;
  return { uid: user.uid, displayName: user.displayName, pictureUrl: user.photoURL };
}

// ── 純函式（供測試／內部使用） ─────────────────────────

const EMULATOR_ISSUER = 'fc-b-emulator@localhost';
const IDENTITY_TOOLKIT_AUD =
  'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';

function base64urlUtf8(input: string): string {
  // 標準 base64 → base64url；btoa 僅處理 Latin-1，先對 UTF-8 位元組編碼。
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * 組裝 emulator 專用無簽章 custom token（JWT header `{"alg":"none","typ":"JWT"}`）。
 *
 * Payload 依 Firebase custom token 規格：
 *   iss、sub、aud、iat、exp、uid、claims。
 * iss / sub 對 Auth emulator 只是任意字串；真實環境一律由 Functions 端簽發，不走本函式。
 */
export function buildUnsignedCustomToken(
  uid: string,
  claims: Record<string, unknown>,
  nowSec: number,
): string {
  const header = { alg: 'none', typ: 'JWT' } as const;
  const payload = {
    iss: EMULATOR_ISSUER,
    sub: EMULATOR_ISSUER,
    aud: IDENTITY_TOOLKIT_AUD,
    iat: nowSec,
    exp: nowSec + 3600,
    uid,
    claims: claims ?? {},
  };
  const headerPart = base64urlUtf8(JSON.stringify(header));
  const payloadPart = base64urlUtf8(JSON.stringify(payload));
  // 第三段為簽章，`alg: none` 時留空（仍須保留結尾的 `.`）。
  return `${headerPart}.${payloadPart}.`;
}
