// 審查模式（3b 審查專用登入，設計書 2.3）：只是讓畫面不壞、不灌錯誤紀錄，不是安全邊界；
// 審查帳號能做什麼由伺服器守門與 Rules 決定。
//
// 判斷方式：審查登入成功時記下審查帳號的 uid（本機），之後「目前登入者 uid ＝ 記下的 uid」就是審查模式。
// 同步可讀，所以登入後第一波自動寫入（會員文件同步等）來得及跳過。
// key 放在 toosterx:auth 前綴下：登出、清除快取、換帳號時隨帳號資料一併清掉（auth.ts ACCOUNT_STORAGE_PREFIXES）。
// 本模組不得 import 其他模組（auth、callables、error-report 都會引用它）。

const REVIEWER_UID_KEY = 'toosterx:auth:reviewer';

/** 伺服器對審查帳號的拒絕標記（主庫 Callable 的 message、賽事入口的 reason）。 */
export const REVIEWER_DENIED = 'REVIEWER_DENIED';

/** 與登入身分無關、審查帳號也要能呼叫的 Callable（與 FC functions/reviewer-call-guard.js 的免守門清單相同）。 */
export const REVIEWER_AUTH_INDEPENDENT_CALLABLES: readonly string[] = Object.freeze([
  'createCustomToken',
  'lineLoginHandoff',
  'issueQaTestToken',
  'issueReviewerToken',
]);

/**
 * 審查帳號也照常送出、由伺服器決定放不放行的 Callable（與 FC functions/reviewer-guard.js 白名單裡條件為
 * demo_target 的兩支相同）。是不是示範活動只由伺服器守門的 targetOf 判斷，這裡不比對活動 id；
 * 不是示範活動時伺服器回 REVIEWER_DENIED，由 isReviewerExpectedDenial 當成預期中的拒絕。
 */
export const REVIEWER_SERVER_DECIDED_CALLABLES: readonly string[] = Object.freeze([
  'registerForEvent',
  'cancelRegistration',
]);

let authUid: string | null = null;

/** auth.ts 每次登入狀態變更時呼叫。 */
export function noteReviewerAuthUid(uid: string | null): void {
  authUid = uid;
}

/** 審查登入成功時記下 uid；傳 null 清掉（claims 確認不是審查帳號時）。 */
export function rememberReviewerUid(uid: string | null): void {
  try {
    if (uid === null) localStorage.removeItem(REVIEWER_UID_KEY);
    else localStorage.setItem(REVIEWER_UID_KEY, uid);
  } catch {
    /* ignore */
  }
}

export function readReviewerUid(): string | null {
  try {
    const value = localStorage.getItem(REVIEWER_UID_KEY);
    return value ? value : null;
  } catch {
    return null;
  }
}

/** 目前登入者是不是審查帳號（同步）。未登入或 uid 對不上一律 false。 */
export function isReviewerMode(): boolean {
  return authUid !== null && readReviewerUid() === authUid;
}

function readField(err: unknown, field: 'code' | 'message' | 'details' | 'reason'): unknown {
  if (!err || typeof err !== 'object') return undefined;
  try {
    return (err as Record<string, unknown>)[field];
  } catch {
    return undefined;
  }
}

/**
 * 審查模式下「預期中的拒絕」：伺服器的 REVIEWER_DENIED，或審查模式中的權限不足（Rules 不給讀別人的資料）。
 * 這類錯誤要當成示範回應或空狀態，不上報 errorLogs。
 */
export function isReviewerExpectedDenial(err: unknown): boolean {
  if (
    readField(err, 'message') === REVIEWER_DENIED ||
    readField(err, 'details') === REVIEWER_DENIED ||
    readField(err, 'reason') === REVIEWER_DENIED
  ) {
    return true;
  }
  if (!isReviewerMode()) return false;
  const code = readField(err, 'code');
  return typeof code === 'string' && code.endsWith('permission-denied');
}

/** 示範活動 id（與後端 functions/reviewer-demo-event.js 的 REVIEWER_DEMO_EVENT_ID 相同；3b 乙，設計書 Q7 前後端常數）。 */
export const REVIEWER_DEMO_EVENT_ID = 'rv-demo-event-0001';
/** 示範活動頁路徑（events 功能的 /events/:id）。 */
export const REVIEWER_DEMO_EVENT_PATH = `/events/${REVIEWER_DEMO_EVENT_ID}`;

export type ReviewerDemoKind = 'signup' | 'report' | 'delete' | 'block' | 'unblock' | 'deleteComment';

/** 示範回應對話框（兩行文字＋知道了）。文字與對話框在 review-login 功能裡，用到時才載入。 */
export async function showReviewerDemo(kind: ReviewerDemoKind): Promise<void> {
  const mod = await import('@/features/review-login/demo');
  // 載入守門已排重整時動態 import 回 undefined（core/chunk-reload.ts）：不顯示，交給重整。
  if (!mod) return;
  await mod.openReviewerDemo(kind);
}

/** 其他活動按報名時的說明（3b 乙 D3，設計書 4.3）：「只能報名示範活動」＋前往。按前往回 true。 */
export async function showReviewerDemoEventOnly(): Promise<boolean> {
  const mod = await import('@/features/review-login/demo');
  if (!mod) return false;
  return mod.openReviewerDemoEventOnly();
}
