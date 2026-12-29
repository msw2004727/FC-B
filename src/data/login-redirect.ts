// LINE 授權回跳的網址處理（純函式，不載入 LIFF；App 首屏可直接用）。
// 外部瀏覽器走完 liff.login 會帶 code＋liffClientId 回到原頁；從 liff.line.me 開啟會帶 liff.state。
// 只有這兩種情況開頁時才載入 LIFF 接手登入（照 A 開頁 liff.init 的效果），一般開頁仍不載 LIFF（T-041 首頁速度）。

/** 改成 false 即整條轉交路徑關閉，回到原本只顯示在 LINE App 中登入的行為。 */
export const LOGIN_HANDOFF_ENABLED = true;

export const LOGIN_HANDOFF_STORAGE_KEY = 'fcb:login-handoff';

/**
 * 保守判斷 LINE Mini App（LIFF 瀏覽器）。
 * 既有程式只把 UA 的 Line/ 當成「可能在 LINE」（內建瀏覽器與 Mini App 都會中）。
 * 預先載入 LIFF 要更窄：Line/ 之外還要有獨立的 LIFF 字樣。對不上就不算，呼叫端不得載 SDK（T-041）。
 */
export function isLikelyMiniAppUserAgent(userAgent: string): boolean {
  return /\bLine\//i.test(userAgent) && /\bLIFF\b/.test(userAgent);
}

/**
 * iPhone／iPad／iPod，或 Macintosh 且觸控點 >1，且 standalone。
 * 邏輯與原本應隱藏瀏覽器登入的判斷相同。
 */
export function isIosStandalone(ua: string, standalone: boolean, maxTouchPoints: number): boolean {
  const isIOS = /iPhone|iPad|iPod/.test(ua)
    || (/Macintosh/.test(ua) && maxTouchPoints > 1);
  return isIOS && standalone;
}

/** 此刻是否為 iOS／iPadOS 主畫面 App。無 navigator（SSR）或讀取失敗回 false。 */
export function isIosStandaloneNow(): boolean {
  try {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const touch = navigator.maxTouchPoints ?? 0;
    let standalone = false;
    if (
      typeof matchMedia === 'function'
      && matchMedia('(display-mode: standalone)').matches
    ) {
      standalone = true;
    }
    const nav = navigator as Navigator & { standalone?: boolean };
    if (nav.standalone === true) standalone = true;
    return isIosStandalone(ua, standalone, touch);
  } catch {
    return false;
  }
}

/**
 * 轉交回跳：fcbHandoff 在最外層，或被 LIFF 包進 liff.state（跳 LINE App 授權再回瀏覽器時，站長 11-20 實機截圖）。
 * 只看這兩處，不看其他參數值：主畫面 App 接手時 liffRedirectUri 的值裡也有 fcbHandoff 字樣，不能算。
 */
export function hasHandoffParam(href: string): boolean {
  try {
    const params = new URL(href).searchParams;
    return params.has('fcbHandoff') || /[?&]fcbHandoff=/.test(params.get('liff.state') ?? '');
  } catch {
    return false;
  }
}

/** 網址是否帶 LINE 授權回跳參數。轉交回跳（hasHandoffParam）不是本機接手。 */
export function hasLoginRedirectParams(href: string): boolean {
  try {
    const params = new URL(href).searchParams;
    if (hasHandoffParam(href)) return false;
    return (params.has('code') && params.has('liffClientId')) || params.has('liff.state');
  } catch {
    return false;
  }
}

/** 使用者在 LINE 授權頁取消（帶 error＋liffClientId 回來）：不必載入 LIFF，清掉參數即可。 */
export function hasLoginCancelParams(href: string): boolean {
  try {
    const params = new URL(href).searchParams;
    return params.has('error') && params.has('liffClientId');
  } catch {
    return false;
  }
}

/**
 * LINE 授權回跳會帶的查詢參數。照 A `js/line-auth.js:595-605` 的清單，另加 liff.state：
 * 只在開頁判斷時用到，留在網址上會讓之後每次開頁都再進接手（Grok 交叉審查 P2）。
 */
const LOGIN_REDIRECT_PARAM_KEYS = [
  'code',
  'state',
  'liffClientId',
  'liffRedirectUri',
  'error',
  'error_description',
  'liff.state',
  'fcbHandoff',
] as const;

/** M-036：照 A `js/line-auth.js:595-605` 清理 OAuth 查詢參數並組出回跳網址。 */
export function buildCleanLoginRedirectUri(href: string): string {
  try {
    const url = new URL(href);
    LOGIN_REDIRECT_PARAM_KEYS.forEach((key) => {
      url.searchParams.delete(key);
    });
    return url.toString();
  } catch {
    return href;
  }
}

/** 交給 LINE 登入的回跳網址：除了授權參數，廣告參數也不帶。只給登入用；清網址列與分享連結改寫不走這裡。 */
export function buildLoginRedirectUri(href: string): string {
  try {
    const url = new URL(buildCleanLoginRedirectUri(href));
    // 先收集再刪：邊走邊刪會漏掉下一個。
    const ads = Array.from(url.searchParams.keys()).filter((key) => /^(?:utm_|(?:fb|g)clid$)/i.test(key));
    ads.forEach((key) => url.searchParams.delete(key));
    return url.toString();
  } catch {
    return href;
  }
}

/**
 * 分享連結改寫（/?event=… → /events/…）時，把來源網址上的授權回跳參數帶到目的網址，
 * 留給 liff.init 讀；不帶的話 code 會被改寫吃掉，接手登入靜默失敗（Grok 交叉審查 P2）。
 * 來源沒有回跳參數時原樣回傳目的網址。
 */
export function carryLoginRedirectParams(fromUrl: string, toPath: string): string {
  try {
    const from = new URL(fromUrl, 'https://toosterx.invalid').searchParams;
    const present = LOGIN_REDIRECT_PARAM_KEYS.filter((key) => from.has(key));
    if (present.length === 0) return toPath;
    const to = new URL(toPath, 'https://toosterx.invalid');
    for (const key of present) {
      for (const value of from.getAll(key)) to.searchParams.append(key, value);
    }
    return `${to.pathname}${to.search}${to.hash}`;
  } catch {
    return toPath;
  }
}

/** 把目前網址上的 OAuth 參數清掉（照 A `_cleanUrl`），避免重新整理或分享時帶著 code。 */
export function cleanLoginParamsFromUrl(): void {
  try {
    const clean = buildCleanLoginRedirectUri(location.href);
    if (clean !== location.href) history.replaceState(history.state, '', clean);
  } catch {
    /* ignore */
  }
}

/**
 * 刪除帳號申請頁「用 LINE 重新登入」的一次性意圖旗標（design §23，顧問 §3.1886）。
 * 只有申請頁重新登入對話框的按鈕會寫入（值＝寫入時的毫秒數）；10 分鐘內有效，過期或讀不懂就刪。take：讀完即刪。
 */
export const REAUTH_FLAG_KEY = 'fcb:accountDeletion:reauth';

export function readReauthFlag(take?: boolean): boolean {
  try {
    const age = Date.now() - Number(sessionStorage.getItem(REAUTH_FLAG_KEY));
    const ok = age >= 0 && age < 600_000;
    if (take || !ok) sessionStorage.removeItem(REAUTH_FLAG_KEY);
    return ok;
  } catch {
    return false;
  }
}

// 「下一次開頁不要自動登入」旗標（sessionStorage，只活在這個分頁）。
// 公開個人頁掛載就自動要求登入（照 A `_requireProtectedActionLogin`）；剛在 LINE 授權頁取消、或剛登出重整時，
// 若照常自動登入，桌面外部瀏覽器會被反覆送去 LINE、登出等於無效（Grok 第二輪 P1）。
// 寫入：取消參數清掉前、登出重整前；讀取：App 開頁時讀一次並刪掉，下一次開頁恢復自動登入。
const AUTO_LOGIN_SUPPRESS_KEY = 'fcb:suppress-auto-login';

// 「這一頁不要自動登入」的記憶體旗標：登出／清除快取一開始就設（重整前這一頁也擋得住，Grok 第三輪 P2、P3），
// 也是 sessionStorage 寫不進去時的退路（至少這一頁有效，Grok 第三輪 P3）。整頁重整後自然歸零。
let suppressedThisPage = false;

/** 只擋這一頁的自動登入（不留到下一次開頁）。 */
export function suppressAutoLoginThisPage(): void {
  suppressedThisPage = true;
}

export function isAutoLoginSuppressedThisPage(): boolean {
  return suppressedThisPage;
}

/** 測試用：歸零記憶體旗標。 */
export function _resetAutoLoginSuppressForTest(): void {
  suppressedThisPage = false;
}

export function markAutoLoginSuppressed(reason: 'cancel' | 'logout'): void {
  suppressedThisPage = true;
  try {
    sessionStorage.setItem(AUTO_LOGIN_SUPPRESS_KEY, reason);
  } catch {
    /* 儲存不可用：只剩記憶體旗標（這一頁有效） */
  }
}

/** 讀出並刪掉旗標；有旗標（或這一頁已標記）回 true（這次開頁不自動登入）。 */
export function consumeAutoLoginSuppressed(): boolean {
  let stored = false;
  try {
    stored = sessionStorage.getItem(AUTO_LOGIN_SUPPRESS_KEY) !== null;
    if (stored) sessionStorage.removeItem(AUTO_LOGIN_SUPPRESS_KEY);
  } catch {
    /* 儲存不可用：看記憶體旗標 */
  }
  return stored || suppressedThisPage;
}
