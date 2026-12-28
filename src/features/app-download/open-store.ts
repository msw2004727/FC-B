// 開商城：/ios、/Android 由 public/_redirects 轉到 App Store 與 Google Play。
// 不用 core/open-external 的 openExternal：它把同網域網址當站內頁，在 LINE 裡會留在 LINE 的網頁視窗，開不到商城。
import { getReadyLiff } from '@/data/liff-init';
import { EXTERNAL_WINDOW_NAME, openExternal, openWindow } from '@/core/open-external';

export const APP_STORE_URL = 'https://toosterx.com/ios';
export const GOOGLE_PLAY_URL = 'https://toosterx.com/Android';

/** 點擊當下同步執行，不先 await（否則會被當成彈出視窗擋掉）。 */
export function openStore(url: string): void {
  const ua = navigator.userAgent || '';
  try {
    const liff = getReadyLiff();
    if (liff && liff.isInClient()) {
      liff.openWindow({ url, external: true });
      return;
    }
  } catch {
    /* LIFF 不可用就走網址參數 */
  }
  if (/\bLine\//i.test(ua)) {
    // LINE 看到這個參數會改用手機瀏覽器開，原頁留著。
    location.assign(`${url}?openExternalBrowser=1`);
    return;
  }
  // 手機同分頁開：系統會直接跳到商城 App，另開分頁只會留下空白頁。觸控的 Macintosh 是 iPad。
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    openExternal(url);
    return;
  }
  // 電腦：開在全站外連共用的那個分頁，本站留著。
  openWindow(url, EXTERNAL_WINDOW_NAME);
}
