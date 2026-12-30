// 刪除帳號申請頁的畫面模型（純函式，不呼叫 Callable）。
// 欄位對 FC functions/account-deletion-self.js 的 caseView()：status、canWithdraw、submittedAt、withdrawableUntil、dueAt、holdReason、caseId。

export type DeletionPublicStatus = 'none' | 'submitted' | 'on_hold' | 'reviewing' | 'processing' | 'withdrawn';
export type DeletionHoldReason = 'duties_outstanding' | 'manual_review' | null;

/** accountDeletionSelf 的 status／submit.case／withdraw.case 回傳形狀（epoch 毫秒）。 */
export interface DeletionCaseView {
  caseId: string | null;
  status: DeletionPublicStatus;
  canWithdraw: boolean;
  submittedAt: number | null;
  /** requestedAt＋7 天：只代表冷靜期結束（站方最早開始處理），不是撤回截止（A13）。 */
  withdrawableUntil: number | null;
  dueAt: number | null;
  holdReason: DeletionHoldReason;
  /** 查詢碼（去分隔的 12 碼）；後端沒回或格式不對就沒有。 */
  statusCode?: string;
  /** false 才有意義：不顯示 LINE 通知那句。 */
  lineNotice?: boolean;
}

export type StatusKind = 'submitted' | 'reviewing' | 'dutiesHold' | 'manualHold' | 'processing' | 'withdrawn';

/** none 回 null（顯示申請頁）；其餘對到狀態卡。 */
export function statusKindOf(view: DeletionCaseView): StatusKind | null {
  switch (view.status) {
    case 'submitted': return 'submitted';
    case 'reviewing': return 'reviewing';
    case 'on_hold': return view.holdReason === 'duties_outstanding' ? 'dutiesHold' : 'manualHold';
    case 'processing': return 'processing';
    case 'withdrawn': return 'withdrawn';
    default: return null;
  }
}

/** A13：撤回鈕只看伺服器的 canWithdraw，不看 withdrawableUntil（冷靜期滿後、開始處理前仍可撤回）。 */
export function showWithdraw(view: DeletionCaseView): boolean {
  return view.canWithdraw === true;
}

/** 「最早開始處理」只在冷靜期內顯示（status submitted 且未過 withdrawableUntil）。 */
export function showEarliestStart(view: DeletionCaseView, nowMs: number): boolean {
  return view.status === 'submitted' && typeof view.withdrawableUntil === 'number' && nowMs < view.withdrawableUntil;
}

/** 伺服器 details.code → 畫面處理。'demo'＝審查／保留帳號（第 8 點），'refresh'＝重讀狀態後提示。 */
export type ErrorAction =
  | { kind: 'message'; key: string }
  | { kind: 'demo' }
  | { kind: 'refresh'; key: string }
  | { kind: 'login'; key: string };

export function errorActionOf(code: string | null | undefined): ErrorAction {
  switch (code) {
    case 'DISABLED': return { kind: 'message', key: 'err.disabled' };
    case 'RATE_LIMITED': return { kind: 'message', key: 'err.rateLimited' };
    case 'DAILY_CAP': return { kind: 'message', key: 'err.dailyCap' };
    // 過渡期：舊後端仍可能回 REAUTH_REQUIRED，只顯示一行錯誤（不開對話框、不導頁）。
    case 'REAUTH_REQUIRED': return { kind: 'message', key: 'err.reauth' };
    case 'ACCOUNT_NOT_ELIGIBLE': return { kind: 'demo' };
    case 'ALREADY_PROCESSING': return { kind: 'refresh', key: 'err.alreadyProcessing' };
    case 'SUBMIT_REJECTED':
    case 'WITHDRAW_REJECTED': return { kind: 'refresh', key: 'err.stale' };
    case 'RECORD_INVALID': return { kind: 'message', key: 'err.recordInvalid' };
    case 'UNAUTHENTICATED': return { kind: 'login', key: 'err.sessionExpired' };
    default: return { kind: 'message', key: 'err.network' };
  }
}
