// 「加到手機桌面」（LINE MINI App 捷徑）的網址參數與本機紀錄。首頁入口會用到：只做字串比對與 localStorage，不載 LIFF。
// LIFF 沒有 API 能查捷徑在不在（createShortcutOnHomeScreen 在新增畫面跳出時就 resolve），
// 所以捷徑網址帶參數，從捷徑開過就記下時間，當作「已加入」的近似判斷（pm-notes detect.md 方案 a＋b）。

/** 參數名不用 from：後台 /admin/ops/participants 已用 ?from= 當日期。 */
export const SHORTCUT_PARAM = 'fcbLaunch';
export const SHORTCUT_PARAM_VALUE = 'shortcut';
export const SHORTCUT_STORE_KEY = 'fcb:shortcut:v1';

export interface ShortcutStore {
  /** 首頁卡片按 × 的時間；30 天內不再顯示。 */
  dismissedAt?: number;
  /** 最近一次從捷徑開啟的時間。 */
  launchedAt?: number;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function readShortcutStore(): ShortcutStore {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SHORTCUT_STORE_KEY) || 'null');
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const out: ShortcutStore = {};
      const d = num(o.dismissedAt);
      const l = num(o.launchedAt);
      if (d !== undefined) out.dismissedAt = d;
      if (l !== undefined) out.launchedAt = l;
      return out;
    }
  } catch {
    /* 讀不到當沒有紀錄 */
  }
  return {};
}

export function writeShortcutStore(patch: ShortcutStore): void {
  try {
    localStorage.setItem(SHORTCUT_STORE_KEY, JSON.stringify({ ...readShortcutStore(), ...patch }));
  } catch {
    /* 寫不進去（隱私模式、容量滿）：下次開站會再顯示 */
  }
}

/** 是否從捷徑開啟：網址直接帶參數，或還包在 LINE 第一次導向的 liff.state 裡。 */
export function isShortcutLaunch(search: string): boolean {
  try {
    const params = new URLSearchParams(search);
    if (params.get(SHORTCUT_PARAM) === SHORTCUT_PARAM_VALUE) return true;
    const state = params.get('liff.state') || '';
    const q = state.indexOf('?');
    return q !== -1 && new URLSearchParams(state.slice(q + 1)).get(SHORTCUT_PARAM) === SHORTCUT_PARAM_VALUE;
  } catch {
    return false;
  }
}

/** 從捷徑開啟就記下時間；回傳是否記了。 */
export function recordShortcutLaunch(search: string, now: number): boolean {
  if (!isShortcutLaunch(search)) return false;
  writeShortcutStore({ launchedAt: now });
  return true;
}

/**
 * 記完之後把網址上的參數拿掉，免得之後分享目前網址被誤記（審查 P3-11）。
 * 還包在 liff.state 裡時不動（LIFF 還要處理它）；回傳拿掉後的網址，沒有要改回 null。
 */
export function stripShortcutParam(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.searchParams.has('liff.state') || url.searchParams.get(SHORTCUT_PARAM) !== SHORTCUT_PARAM_VALUE) return null;
    url.searchParams.delete(SHORTCUT_PARAM);
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}
