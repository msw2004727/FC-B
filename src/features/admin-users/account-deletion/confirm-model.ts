// 站長確認刪除：試算結果歸類與「確認刪除」可按條件（顧問 §3.1825、§3.1827）。純函式，不碰畫面。
import type { AccountDeletionDryRunResponse } from '@/data/contract/callables';

export interface Trial {
  res: AccountDeletionDryRunResponse;
  /** 收到 dryRun 回應時的本機時鐘；只用來量「收到後過了多久」，不當產生時間 */
  receivedAt: number;
  /** 送出確認後伺服器作廢摘要（雜湊不符／過期） */
  stale: 'changed' | 'expired' | null;
}

export type CategoryKey = 'delete' | 'anonymize' | 'hostEvents' | 'cancel';

/** 四類歸類（§3.1827 第 5 點）；recompute_derived 不列 */
export const CATEGORIES: readonly (readonly [CategoryKey, readonly string[]])[] = [
  [
    'delete',
    [
      'remove_reference',
      'delete_owned_docs',
      'delete_uid_keyed',
      'delete_user_subcollection',
      'delete_user_doc',
      'delete_storage',
    ],
  ],
  ['anonymize', ['deidentify_placeholder', 'anonymize_author']],
  ['hostEvents', ['transfer_host_or_cancel', 'transfer_group_owner']],
  ['cancel', ['cancel_via_core']],
];

function count(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

export function categoryTotal(res: AccountDeletionDryRunResponse, actions: readonly string[]): number {
  return actions.reduce((sum, action) => sum + count(res.summary.totalsByAction[action]), 0);
}

export function manualTotal(res: AccountDeletionDryRunResponse): number {
  return res.summary.manualOutOfScope.reduce((sum, item) => sum + count(item.count), 0);
}

export type Blocker =
  | { kind: 'pendingDecision'; n: number }
  | { kind: 'dutyUnresolved'; n: number }
  | { kind: 'writeLimit'; n: number }
  | { kind: 'countCapped'; n: number }
  | { kind: 'iosBeforeClear'; n: number };

export function blockers(res: AccountDeletionDryRunResponse): Blocker[] {
  const out: Blocker[] = [];
  if (res.blockingReasons.includes('pending_decision')) {
    out.push({ kind: 'pendingDecision', n: res.summary.pendingDecisions.length });
  }
  if (res.blockingReasons.includes('duty_unresolved')) {
    out.push({ kind: 'dutyUnresolved', n: count(res.summary.totalsByAction.blocking_duty) });
  }
  if (res.writeLimitExceeded) out.push({ kind: 'writeLimit', n: res.estimatedWrites });
  if (res.cappedLocationIds.length > 0) out.push({ kind: 'countCapped', n: res.cappedLocationIds.length });
  if (res.iosBlocked === true) out.push({ kind: 'iosBeforeClear', n: 1 });
  return out;
}

export interface CommentInfo {
  mode: 'clear' | 'keep';
  count: number;
  /** 後端還沒有清空生效日 */
  unset: boolean;
}

/** 留言清空欄位：null＝舊後端沒有這欄（什麼都不顯示）；'invalid'＝有欄位但讀不懂（不准確認）。 */
export function commentInfo(res: AccountDeletionDryRunResponse): CommentInfo | 'invalid' | null {
  const raw: unknown = res.commentClear;
  if (raw === undefined) return null;
  if (!raw || typeof raw !== 'object') return 'invalid';
  const { mode, count: n, clearFrom } = raw as Record<string, unknown>;
  if (mode !== 'clear' && mode !== 'keep') return 'invalid';
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return 'invalid';
  return { mode, count: n, unset: clearFrom === null };
}

export interface ServerTimes {
  issuedAtMs: number;
  expiresAtMs: number;
}

// Date 可表示的上限再扣台北時差，超過的值換不成日期（外審意見：極大值會顯示 NaN）
const MAX_MS = 8.64e15 - 8 * 3_600_000;

/** 伺服器時間兩欄都要是合理的 epoch 毫秒且到期晚於產生；否則回 null（不得退回本機時間）。 */
export function serverTimes(res: AccountDeletionDryRunResponse): ServerTimes | null {
  const issued = res.summaryIssuedAtMs;
  const expires = res.summaryExpiresAtMs;
  if (typeof issued !== 'number' || typeof expires !== 'number') return null;
  if (!Number.isSafeInteger(issued) || !Number.isSafeInteger(expires)) return null;
  if (issued <= 0 || expires <= issued || expires > MAX_MS) return null;
  return { issuedAtMs: issued, expiresAtMs: expires };
}

/**
 * 是否已過期：以伺服器給的有效長度（到期 − 產生）對照「收到回應後經過的時間」，
 * 不受手機時鐘快慢影響；最後仍以伺服器 confirm 的 summary_voided_expired 為準。
 */
export function trialExpired(trial: Trial, times: ServerTimes, nowMs: number): boolean {
  return nowMs - trial.receivedAt >= times.expiresAtMs - times.issuedAtMs;
}

export type ConfirmBlock =
  | 'switchOff'
  | 'changed'
  | 'expired'
  | 'blocked'
  | 'notIssued'
  | 'incomplete'
  | null;

/** 「確認刪除」可按條件；回 null 才可按。 */
export function confirmBlock(trial: Trial, enabled: boolean, nowMs: number): ConfirmBlock {
  if (!enabled) return 'switchOff';
  if (trial.stale !== null) return trial.stale;
  if (blockers(trial.res).length > 0) return 'blocked';
  if (!trial.res.issued || trial.res.summaryHash === null || trial.res.executable !== true) return 'notIssued';
  const times = serverTimes(trial.res);
  if (times === null || commentInfo(trial.res) === 'invalid') return 'incomplete';
  if (trialExpired(trial, times, nowMs)) return 'expired';
  return null;
}

/** 伺服器時間換成台北時間 MM/DD HH:mm（後台只用台北時間，同 deadlineParts） */
export function taipeiTime(ms: number): string {
  const d = new Date(ms + 8 * 3_600_000);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

export function validHours(times: ServerTimes): number {
  return Math.round((times.expiresAtMs - times.issuedAtMs) / 3_600_000);
}

export type ConfirmOutcome =
  | { kind: 'confirmed' }
  | { kind: 'voided'; stale: 'changed' | 'expired'; text: 'hashMismatch' | 'expired' | 'notExecutable' }
  | { kind: 'changed' };

export function confirmOutcome(res: { confirmed: boolean; reason: string | null }): ConfirmOutcome {
  if (res.confirmed) return { kind: 'confirmed' };
  switch (res.reason) {
    case 'summary_voided_hash_mismatch':
    case 'summary_missing':
      return { kind: 'voided', stale: 'changed', text: 'hashMismatch' };
    case 'summary_voided_expired':
      return { kind: 'voided', stale: 'expired', text: 'expired' };
    case 'plan_not_executable':
      return { kind: 'voided', stale: 'changed', text: 'notExecutable' };
    default:
      return { kind: 'changed' };
  }
}

export type ConfirmErrorKind =
  | 'ownerOnly'
  | 'switchOff'
  | 'privileged'
  | 'changed'
  | 'hashInvalid'
  | 'commentConfig'
  | 'iosBeforeClear'
  | 'confirmFailed';

export function confirmErrorKind(code: string): ConfirmErrorKind {
  switch (code) {
    case 'COMMENT_CLEAR_CONFIG_INVALID':
      return 'commentConfig';
    case 'IOS_CASE_BEFORE_CLEAR_DATE':
      return 'iosBeforeClear';
    // 確認碼格式不符：同一顆重送必然再失敗，要重新試算
    case 'SUMMARY_HASH_INVALID':
      return 'hashInvalid';
    case 'OWNER_ONLY':
    case 'ADMIN_ONLY':
      return 'ownerOnly';
    case 'ACCOUNT_DELETION_DISABLED':
      return 'switchOff';
    case 'TARGET_PRIVILEGED':
      return 'privileged';
    case 'DELETION_IN_PROGRESS':
    case 'REQUEST_CLOSED':
    case 'CASE_NOT_FOUND':
      return 'changed';
    default:
      return 'confirmFailed';
  }
}

export type DryRunErrorKind = 'switchOff' | 'ownerOnly' | 'privileged' | 'changed' | 'commentConfig' | 'dryRunFailed';

export function dryRunErrorKind(code: string): DryRunErrorKind {
  switch (code) {
    case 'COMMENT_CLEAR_CONFIG_INVALID':
      return 'commentConfig';
    case 'ACCOUNT_DELETION_DISABLED':
      return 'switchOff';
    case 'OWNER_ONLY':
    case 'ADMIN_ONLY':
      return 'ownerOnly';
    case 'TARGET_PRIVILEGED':
      return 'privileged';
    case 'DELETION_IN_PROGRESS':
    case 'REQUEST_CLOSED':
    case 'CASE_NOT_FOUND':
      return 'changed';
    default:
      return 'dryRunFailed';
  }
}
