// 「我的」頁籤記憶（站長 2026-12-14）：記住上一次打開的頁籤，下次進「我的」就打開那一個，不再固定預設「推播」。
// 只存在這台裝置（localStorage）；讀寫失敗（隱私模式、儲存空間滿）一律當沒記過，回到預設頁籤。
// 只在使用者自己點頁籤時寫入（預設展開、網址 ?open= 不寫；審查 P3-3／P3-4）。登出／換帳號由 auth.ts 的 ACCOUNT_STORAGE_EXACT_KEYS 一起清。
const STORAGE_KEY = 'fcb:profile-quick-tab';
const KEY_RE = /^[a-z][a-z0-9-]{0,31}$/i;

export function readLastQuickTab(): string | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v && KEY_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

export function writeLastQuickTab(key: string): void {
  if (!KEY_RE.test(key)) return;
  try {
    localStorage.setItem(STORAGE_KEY, key);
  } catch {
    // 寫不進去就下次回到預設頁籤。
  }
}

export const LAST_QUICK_TAB_STORAGE_KEY = STORAGE_KEY;
