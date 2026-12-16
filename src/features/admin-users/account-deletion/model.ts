import type { AccountDeletionListRow, AccountDeletionReasonCode } from '@/data/contract/callables';

export type Cursor = 'step1_lockout' | 'step2_wait' | 'step3_ready';

export const CURSORS: readonly Cursor[] = ['step1_lockout', 'step2_wait', 'step3_ready'];

export const CANCEL_REASONS: readonly AccountDeletionReasonCode[] = [
  'user_request_via_support',
  'duplicate_case',
  'identity_unverified',
  'legal_obligation',
  'system_error',
  'other',
];

export const RESUME_REASONS: readonly AccountDeletionReasonCode[] = ['system_error', 'other'];

export const DAY_MS = 86_400_000;

export function cursorOf(row: AccountDeletionListRow): Cursor | null {
  const value = row.execCursor;
  if (value === null || value === undefined) return 'step1_lockout';
  if (value === 'step1_lockout' || value === 'step2_wait' || value === 'step3_ready') return value;
  return null;
}

export function execStarted(row: AccountDeletionListRow): boolean {
  return row.state === 'executing' || (row.state === 'manual_review' && row.manualFrom === 'executing');
}

export function lateStep(row: AccountDeletionListRow): boolean {
  if (!execStarted(row)) return false;
  const cursor = cursorOf(row);
  return cursor !== 'step1_lockout' && cursor !== 'step2_wait';
}

export function canResume(row: AccountDeletionListRow): boolean {
  return row.state === 'manual_review' && row.manualFrom === 'executing';
}

export function resumeAllowedWhenOff(row: AccountDeletionListRow): boolean {
  return cursorOf(row) === 'step1_lockout' && !row.hasValidSnapshot;
}

export function resumeEnabled(row: AccountDeletionListRow, enabled: boolean): boolean {
  return canResume(row) && (enabled || resumeAllowedWhenOff(row));
}

export type CancelDisabledReason = 'noSnapshot' | 'snapshotInvalid' | 'recordInvalid';

export function cancelDisabledReason(row: AccountDeletionListRow): CancelDisabledReason | null {
  if (row.cancellable) return null;
  if (!row.hasValidSnapshot && row.cancelBlockedReason === 'restore_snapshot_invalid') return 'snapshotInvalid';
  if (!row.hasValidSnapshot) return 'noSnapshot';
  return 'recordInvalid';
}

// 需人工原因白話（站長 12-16 選「加白話原因」、顧問 §3.1918、§3.1920）：每句都寫站長現在該做什麼。
// 後端出處：FC functions/account-deletion-execute.js MANUAL_STEP_CODES :31-40（EXEC_STEPS :16-29）；
// cancelBlockedReason 寫入點 account-deletion-admin.js :298／:309（restore_failed :655、cancel_commit_failed :720）、
// :533（restore_snapshot_invalid）、execute.js :576（cancel_interrupted）。
const D = 'admin-users.deletion.';

/** 步驟 ③ 以後的執行步驟與其他 manualStep 代碼 → 步驟白話（execute.js :16-40） */
const STUCK_STEP_CODES: readonly string[] = [
  'step1_lockout',
  'step2_wait',
  'cursor',
  'auth_recheck',
  'cancel_future',
  'transfer_ownership',
  'cp_removal',
  'deidentify',
  'delete_in_shared',
  'delete_uid_keyed',
  'delete_user_subcollections',
  'delete_user_doc',
  'storage',
  'recompute',
  'residual_scan',
  'auth',
  'finalize',
  'unknown',
];

/** 有專屬原因句的 manualStep（步驟 ③ 以前或游標異常）；其餘已知代碼用「續跑重試」通句 */
// unknown：不知道卡在哪，不叫站長續跑（顧問 §3.1923）
const STEP_NOTE_CODES: readonly string[] = ['step1_lockout', 'step2_wait', 'auth_recheck', 'cursor', 'unknown'];

const BLOCKED_NOTE_CODES: readonly string[] = [
  'cancel_interrupted',
  'restore_failed',
  'cancel_commit_failed',
  'restore_snapshot_invalid',
];

export interface ManualNote {
  key: string;
  params?: Record<string, string>;
  /** danger：帳號鎖定狀態可能有問題，紅字 */
  tone: 'danger' | 'warning';
}

/** 卡片「原因」一行；優先序：lockUncertain → restoreStuck → cancelBlockedReason → 職務逾期 → manualStep */
export function manualNote(row: AccountDeletionListRow): ManualNote | null {
  if (row.lockUncertain === true) return { key: `${D}manualNote.lockUncertain`, tone: 'danger' };
  if (row.restoreStuck === true) return { key: `${D}manualNote.restoreStuck`, tone: 'danger' };
  const blocked = row.cancelBlockedReason;
  if (typeof blocked === 'string' && blocked !== '') {
    if (BLOCKED_NOTE_CODES.includes(blocked)) return { key: `${D}manualNote.${blocked}`, tone: 'warning' };
    return { key: `${D}manualNote.unknownCode`, params: { code: blocked }, tone: 'warning' };
  }
  if (row.state !== 'manual_review') return null;
  if (row.manualFrom === 'pending_duties') return { key: `${D}manualNote.pending_duties`, tone: 'warning' };
  const step = row.manualStep;
  if (typeof step !== 'string' || step === '') return null;
  if (STEP_NOTE_CODES.includes(step)) return { key: `${D}manualNote.${step}`, tone: 'warning' };
  if (STUCK_STEP_CODES.includes(step)) return { key: `${D}manualNote.retry`, tone: 'warning' };
  return { key: `${D}manualNote.unknownCode`, params: { code: step }, tone: 'warning' };
}

/**
 * 需人工且已過步驟 ③ 時，游標一直停在 step3_ready，原本的「步驟 ③ 取消未來報名」會誤導。
 * 回傳要改顯示的步驟列：stuck＝「卡在：{步驟}」；unknown＝「步驟不明，請找工程」；null＝照原本游標顯示。
 */
export function stuckStep(row: AccountDeletionListRow): { kind: 'stuck'; textKey: string } | { kind: 'unknown' } | null {
  if (row.state !== 'manual_review' || !lateStep(row)) return null;
  const step = row.manualStep;
  if (typeof step === 'string' && STUCK_STEP_CODES.includes(step)) {
    return { kind: 'stuck', textKey: `${D}stuckStep.${step}` };
  }
  return { kind: 'unknown' };
}

/** 卡片取消鈕下的停用說明；restoreStuck（已撤回、沒有續跑鈕）與快照不合法（原因行已說）不再重複顯示 */
export function cancelHint(row: AccountDeletionListRow): CancelDisabledReason | null {
  if (row.restoreStuck === true) return null;
  const reason = cancelDisabledReason(row);
  // 原因行優先顯示 lockUncertain 時，快照不合法要留在這裡
  if (reason === 'snapshotInvalid' && row.lockUncertain !== true) return null;
  return reason;
}

export function deadlineParts(
  deadlineAt: number | null,
  nowMs: number,
): { date: string; days: number; overdue: boolean } | null {
  if (deadlineAt == null || !Number.isFinite(deadlineAt)) return null;
  const taipei = new Date(deadlineAt + 8 * 3600 * 1000);
  const month = String(taipei.getUTCMonth() + 1).padStart(2, '0');
  const day = String(taipei.getUTCDate()).padStart(2, '0');
  const days = Math.ceil((deadlineAt - nowMs) / DAY_MS);
  return { date: `${month}/${day}`, days, overdue: days <= 0 };
}

export type CancelErrorKind =
  | 'leased'
  | 'noSnapshot'
  | 'tooLate'
  | 'cancelNotAllowed'
  | 'ownerOnly'
  | 'cancelFailed';

export function cancelErrorKind(code: string): CancelErrorKind {
  switch (code) {
    case 'CANCEL_LEASED':
      return 'leased';
    case 'CANCEL_NO_SNAPSHOT':
      return 'noSnapshot';
    case 'CANCEL_TOO_LATE':
      return 'tooLate';
    case 'CANCEL_NOT_ALLOWED':
    case 'REQUEST_CLOSED':
      return 'cancelNotAllowed';
    case 'OWNER_ONLY':
    case 'ADMIN_ONLY':
      return 'ownerOnly';
    default:
      return 'cancelFailed';
  }
}

export type ResumeErrorKind = 'leased' | 'resumeNotAllowed' | 'resumeDisabled' | 'ownerOnly' | 'resumeFailed';

export function resumeErrorKind(code: string): ResumeErrorKind {
  switch (code) {
    case 'RESUME_LEASED':
      return 'leased';
    case 'RESUME_NOT_ALLOWED':
      return 'resumeNotAllowed';
    case 'ACCOUNT_DELETION_DISABLED':
      return 'resumeDisabled';
    case 'OWNER_ONLY':
    case 'ADMIN_ONLY':
      return 'ownerOnly';
    default:
      return 'resumeFailed';
  }
}

export function callErrorCode(err: unknown): string {
  return err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string'
    ? (err as { message: string }).message
    : '';
}
