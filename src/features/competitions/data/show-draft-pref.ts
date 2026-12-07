// 賽事清單「顯示籌備中」開關的本機記憶（站長 12-07：要在本機記住用戶的選項）。
// 依登入者分開記（key 帶 uid，寫法同 core/cp-manage-hint.ts）；訪客不記，一律預設開。
// 只有 '0' 算關，其他值（含沒記、亂碼）一律預設開；localStorage 丟錯（LINE WebView、無痕）就退回預設開，不讓畫面壞掉。
// 登出時跟其他帶 uid 的 key 一起清（data/auth.ts）。
export const SHOW_DRAFT_PREF_PREFIX = 'fcb:cpShowDraft:';

export function readShowDraftPref(uid: string | null | undefined): boolean {
  if (!uid) return true;
  try {
    const raw = localStorage.getItem(SHOW_DRAFT_PREF_PREFIX + uid);
    if (raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

export function writeShowDraftPref(uid: string | null | undefined, on: boolean): void {
  if (!uid) return;
  try {
    localStorage.setItem(SHOW_DRAFT_PREF_PREFIX + uid, on ? '1' : '0');
  } catch {
    // 無痕或滿了：這次畫面照樣切換，只是下次不沿用。
  }
}
