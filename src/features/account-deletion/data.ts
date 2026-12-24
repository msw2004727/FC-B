// 刪除帳號申請的資料呼叫（accountDeletionSelf 的 status／submit／withdraw）與入口開關。
// 審查模式不在這裡判斷：頁面先看 isReviewerMode()，審查帳號一律不呼叫（伺服器呼叫 0 次）。
import { callFn } from '@/data/callables';
import type { AccountDeletionCaseView, AccountDeletionSelfRequest } from '@/data/contract/callables';
import { normalizeCode } from './lookup';
import type { DeletionCaseView } from './model';
import type { NoticeVersion } from './notice';

const STATUSES: ReadonlyArray<DeletionCaseView['status']> = ['none', 'submitted', 'on_hold', 'reviewing', 'processing', 'withdrawn'];

/** 伺服器錯誤：code 是 details.code（例 RATE_LIMITED），讀不到時為 null。 */
export class DeletionCallError extends Error {
  readonly code: string | null;
  readonly cause: unknown;

  constructor(code: string | null, cause?: unknown) {
    super(code ?? 'UNKNOWN');
    this.name = 'DeletionCallError';
    this.code = code;
    this.cause = cause;
  }
}

function detailCode(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const details = (err as { details?: unknown }).details;
  if (details && typeof details === 'object') {
    const code = (details as { code?: unknown }).code;
    if (typeof code === 'string' && code) return code;
  }
  const raw = (err as { code?: unknown }).code;
  return raw === 'unauthenticated' || raw === 'functions/unauthenticated' ? 'UNAUTHENTICATED' : null;
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 回傳形狀不對就當 RECORD_INVALID，不讓畫面拿半套資料。 */
export function toCaseView(raw: unknown): DeletionCaseView {
  if (!raw || typeof raw !== 'object') throw new DeletionCallError('RECORD_INVALID');
  const r = raw as Partial<Record<keyof AccountDeletionCaseView, unknown>>;
  const status = STATUSES.find((s) => s === r.status);
  if (!status) throw new DeletionCallError('RECORD_INVALID');
  const hold = r.holdReason === 'duties_outstanding' || r.holdReason === 'manual_review' ? r.holdReason : null;
  const statusCode = normalizeCode(r.statusCode);
  return {
    ...(statusCode ? { statusCode } : {}),
    ...(r.lineNotice === false ? { lineNotice: false } : {}),
    caseId: typeof r.caseId === 'string' && r.caseId ? r.caseId : null,
    status,
    canWithdraw: r.canWithdraw === true,
    submittedAt: numOrNull(r.submittedAt),
    withdrawableUntil: numOrNull(r.withdrawableUntil),
    dueAt: numOrNull(r.dueAt),
    holdReason: hold,
  };
}

/** 審查帳號的示範回應（伺服器回 { reviewerDemo: true }，FC §3.1924）：頁面顯示示範說明，不當錯誤、不當已送出。 */
export const REVIEWER_DEMO_CODE = 'REVIEWER_DEMO';

async function call(req: AccountDeletionSelfRequest): Promise<unknown> {
  let res: unknown;
  try {
    res = await callFn('accountDeletionSelf', req);
  } catch (err) {
    throw new DeletionCallError(detailCode(err), err);
  }
  if (res && typeof res === 'object' && (res as { reviewerDemo?: unknown }).reviewerDemo === true) {
    throw new DeletionCallError(REVIEWER_DEMO_CODE);
  }
  return res;
}

export async function fetchDeletionStatus(): Promise<DeletionCaseView> {
  return toCaseView(await call({ action: 'status' }));
}

/** created:false＝已有進行中的案件（伺服器不重建），畫面直接顯示現況。 */
/** noticeVersion：送出當下畫面顯示的那一版（伺服器存進申請文件，舉證本人看過哪一版），見 notice.ts。 */
export async function submitDeletion(noticeVersion: NoticeVersion): Promise<{ created: boolean; view: DeletionCaseView }> {
  const res = (await call({ action: 'submit', confirm: true, noticeVersion })) as { created?: unknown; case?: unknown } | null;
  return { created: res?.created === true, view: toCaseView(res?.case) };
}

export async function withdrawDeletion(): Promise<DeletionCaseView> {
  const res = (await call({ action: 'withdraw' })) as { case?: unknown } | null;
  return toCaseView(res?.case);
}
