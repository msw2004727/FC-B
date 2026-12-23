// Android App（TWA）內判斷（3b 設計書 4.7）：TWA 開頁時 document.referrer 是 android-app://<套件名>。
// 只在第一頁看得到 referrer，站內換頁後就沒了，所以開機時記在 sessionStorage（同一個 App 工作階段內有效）。
// 只用來決定要不要顯示審查登入入口，不是安全邊界；實機是否可靠由 G1 第二步驗證。

const ANDROID_APP_REFERRER = 'android-app://com.toosterx.app';
const SESSION_KEY = 'fcb:android-app';

/** 開機時呼叫一次；referrer 是本 App 才記下。儲存空間不可用就略過。 */
export function detectAndroidApp(referrer: string = typeof document === 'undefined' ? '' : document.referrer): void {
  if (typeof referrer !== 'string') return;
  if (referrer !== ANDROID_APP_REFERRER && !referrer.startsWith(`${ANDROID_APP_REFERRER}/`)) return;
  try {
    sessionStorage.setItem(SESSION_KEY, '1');
  } catch {
    /* ignore */
  }
}

export function isAndroidApp(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

/** iOS App 外殼會在 UA 尾端加「ToosterXiOS/版本」。同樣只決定畫面顯示，不是安全邊界。 */
export function isIosApp(): boolean {
  return / ToosterXiOS\/\d/.test(navigator.userAgent);
}
