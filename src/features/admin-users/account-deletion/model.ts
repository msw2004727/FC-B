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
