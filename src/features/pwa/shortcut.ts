// 「加到手機桌面」：只在 LINE MINI App 內、liff.isApiAvailable('createShortcutOnHomeScreen') 為真時可用
// （官方限認證 MINI App；未認證時為 false，三個入口自然不出現）。一律由使用者點按呼叫。
// 只給延後載入的程式用（抽屜、首頁卡片、個人頁），不要從首頁入口靜態引入。
import { ensureLiffInit } from '@/data/liff-init';
import { isLikelyMiniAppUserAgent } from '@/data/login-redirect';
import { getMiniAppShareUrl } from '@/ui/mini-app-share-url';
import {
  SHORTCUT_PARAM,
  SHORTCUT_PARAM_VALUE,
  readShortcutStore,
  writeShortcutStore,
  type ShortcutStore,
} from './shortcut-launch';

/** 從捷徑開過、或按過 × 之後，隔這麼久首頁卡片再出現一次（站長 12-01：× 改 30 天後再出現，取代原「按 × 永不再出現」）。 */
export const SHORTCUT_REMIND_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 首頁卡片：按 × 後 30 天內不出現；從捷徑開過 30 天內不出現。兩條各自計時，任一條還在 30 天內就不出現，
 * 兩條都過了（或沒有紀錄）才出現。
 * 紀錄時間在未來（裝置時鐘被調回）視為無效、照常顯示，避免卡片被藏到「未來時間＋30 天」（審查 P3-2）。
 */
export function shouldShowHomeCard(store: ShortcutStore, now: number): boolean {
  const recent = (at: number | undefined): boolean =>
    at !== undefined && now - at >= 0 && now - at < SHORTCUT_REMIND_MS;
  return !recent(store.dismissedAt) && !recent(store.launchedAt);
}

export function homeCardAllowedNow(now = Date.now()): boolean {
  return shouldShowHomeCard(readShortcutStore(), now);
}

export function dismissHomeCard(now = Date.now()): void {
  writeShortcutStore({ dismissedAt: now });
}

let availability: Promise<boolean> | null = null;
/** 已判斷出的結果（還沒判斷或失敗待重試為 null）；給抽屜、個人頁當初值，避免重開時先閃「下載APP」（審查 P3-4）。 */
let known: boolean | null = null;
let inflight: Promise<boolean> | null = null;

async function probe(): Promise<boolean> {
  try {
    const sdk = await ensureLiffInit();
    known = sdk.isInClient() && sdk.isApiAvailable('createShortcutOnHomeScreen');
    return known;
  } catch {
    availability = null; // 失敗不留著，下次再試
    return false;
  }
}

/** 同步讀已判斷出的結果；一般瀏覽器直接 false。 */
export function knownCanCreateShortcut(userAgent?: string): boolean {
  const ua = userAgent ?? (typeof navigator === 'undefined' ? '' : navigator.userAgent || '');
  return isLikelyMiniAppUserAgent(ua) && known === true;
}

/** 這個環境能不能加到桌面。一般瀏覽器、LINE 聊天室內建瀏覽器直接 false，不載 LIFF。不會 reject。 */
export function canCreateShortcut(userAgent?: string): Promise<boolean> {
  const ua = userAgent ?? (typeof navigator === 'undefined' ? '' : navigator.userAgent || '');
  if (!isLikelyMiniAppUserAgent(ua)) return Promise.resolve(false);
  availability ??= probe();
  return availability;
}

export function shortcutUrl(): string {
  return `${getMiniAppShareUrl()}?${SHORTCUT_PARAM}=${SHORTCUT_PARAM_VALUE}`;
}

async function create(): Promise<boolean> {
  try {
    const sdk = await ensureLiffInit();
    await sdk.createShortcutOnHomeScreen({ url: shortcutUrl() });
    return true;
  } catch (err) {
    console.warn('[shortcut] createShortcutOnHomeScreen failed', err);
    return false;
  }
}

/**
 * 跳出 LINE 的新增捷徑畫面。resolve 只代表畫面出現，不代表使用者按了新增。失敗回 false、不丟錯。
 * 進行中再按（連點）回同一支，不會疊兩個畫面（審查 P3-3）。
 */
export function createHomeShortcut(): Promise<boolean> {
  inflight ??= create().finally(() => {
    inflight = null;
  });
  return inflight;
}

export function _resetShortcutForTest(): void {
  availability = null;
  known = null;
  inflight = null;
}
