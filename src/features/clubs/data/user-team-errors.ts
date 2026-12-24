/**
 * T-090：Callable createUserTeam／reviewTeamJoin 的錯誤原因碼 → 使用者文案的 i18n key。
 * 伺服器以 HttpsError message 帶原因碼；任何對不上的錯誤一律回通用文案，不得露出原始錯誤。
 */

import { serverHoldCode, serverHoldText } from '@/features/text-check/server-hold';

const REASON_CODE = /^[A-Z][A-Z0-9_]{2,63}$/;

/** 從 CallableError／FirebaseError 取出原因碼；取不到回空字串。 */
export function extractCallableReason(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const record = error as { message?: unknown; code?: unknown; details?: unknown };
  const message = typeof record.message === 'string' ? record.message.trim() : '';
  if (REASON_CODE.test(message)) return message;
  const details = record.details;
  if (details && typeof details === 'object') {
    for (const key of ['reason', 'code'] as const) {
      const value = (details as Record<string, unknown>)[key];
      if (typeof value === 'string' && REASON_CODE.test(value.trim())) return value.trim();
    }
  }
  const code = typeof record.code === 'string' ? record.code : '';
  if (code === 'unauthenticated' || code === 'functions/unauthenticated') return 'AUTH_REQUIRED';
  return '';
}

const USER_TEAM_CREATE_KEYS: Readonly<Record<string, string>> = {
  AUTH_REQUIRED: 'clubs.userCreate.error.authRequired',
  INVALID_CALLER_UID: 'clubs.userCreate.error.accountInvalid',
  USER_PROFILE_NOT_FOUND: 'clubs.userCreate.error.accountInvalid',
  USER_IDENTITY_MISMATCH: 'clubs.userCreate.error.accountInvalid',
  INVALID_MEMBERSHIP: 'clubs.userCreate.error.accountInvalid',
  CREATE_USER_TEAM_ROLE_DENIED: 'clubs.userCreate.error.roleDenied',
  CREATE_USER_TEAM_ROLE_UNVERIFIED: 'clubs.userCreate.error.roleUnverified',
  TEAM_CREATE_CAPABILITY_DISABLED: 'clubs.userCreate.error.disabled',
  TEAM_CREATE_CAPABILITY_INVALID: 'clubs.userCreate.error.disabled',
  // 12-07 俱樂部統一（§3.1391）：所有俱樂部的現任主席最多 1 個，取代舊碼 USER_TEAM_CREATE_LIMIT（每人 3 個，伺服器已刪）；
  // 有既有俱樂部名稱時改用 ownerLimitNamed（見 userTeamCreateErrorMessage）。
  USER_TEAM_OWNER_LIMIT: 'clubs.userCreate.error.ownerLimit',
  TEAM_MEMBERSHIP_LIMIT: 'clubs.userCreate.error.membershipLimit',
  CREATE_USER_TEAM_INVALID_FIELD: 'clubs.userCreate.error.invalid',
  CREATE_USER_TEAM_UNKNOWN_FIELD: 'clubs.userCreate.error.invalid',
  CREATE_USER_TEAM_INVALID_REQUEST_ID: 'clubs.userCreate.error.invalid',
  CREATE_USER_TEAM_TYPE_NOT_ALLOWED: 'clubs.userCreate.error.typeNotAllowed',
  TEAM_ID_COLLISION: 'clubs.userCreate.error.retry',
  CREATE_USER_TEAM_RETRY: 'clubs.userCreate.error.retry',
};

export const USER_TEAM_CREATE_FALLBACK_KEY = 'clubs.userCreate.error.failed';

/** createUserTeam 錯誤 → i18n key；CREATE_USER_TEAM_FAILED 與未知錯誤都回通用文案。 */
export function userTeamCreateErrorKey(error: unknown): string {
  const reason = extractCallableReason(error);
  return USER_TEAM_CREATE_KEYS[reason] ?? USER_TEAM_CREATE_FALLBACK_KEY;
}

// 伺服器 USER_TEAM_OWNER_LIMIT 的 details 是 { teamName }（最多 50 字）。
function ownerLimitTeamName(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const details = (error as { details?: unknown }).details;
  if (!details || typeof details !== 'object') return '';
  const name = (details as Record<string, unknown>)['teamName'];
  return typeof name === 'string' ? name.trim().slice(0, 50) : '';
}

/** createUserTeam 錯誤 → 使用者文案；已是主席時帶出既有俱樂部名稱。 */
export function userTeamCreateErrorMessage(
  error: unknown,
  translate: (key: string, params?: Record<string, string>) => string,
): string {
  if (extractCallableReason(error) === 'USER_TEAM_OWNER_LIMIT') {
    const name = ownerLimitTeamName(error);
    if (name) return translate('clubs.userCreate.error.ownerLimitNamed', { name });
  }
  return translate(userTeamCreateErrorKey(error));
}

/** 同上，多認「內容被擋下」：伺服器說不出是哪一欄，只給整句。 */
export async function userTeamCreateFailureText(
  error: unknown,
  translate: (key: string, params?: Record<string, string>) => string,
): Promise<string> {
  const hold = serverHoldCode(error);
  return hold ? serverHoldText(hold) : userTeamCreateErrorMessage(error, translate);
}

const TEAM_JOIN_REVIEW_KEYS: Readonly<Record<string, string>> = {
  AUTH_REQUIRED: 'clubs.joinReview.error.authRequired',
  INVALID_CALLER_UID: 'clubs.joinReview.error.accountInvalid',
  USER_IDENTITY_MISMATCH: 'clubs.joinReview.error.accountInvalid',
  INVALID_MEMBERSHIP: 'clubs.joinReview.error.accountInvalid',
  TEAM_JOIN_REVIEW_DENIED: 'clubs.joinReview.error.denied',
  TEAM_JOIN_REQUEST_NOT_FOUND: 'clubs.joinReview.error.notFound',
  TEAM_JOIN_REQUEST_NOT_PENDING: 'clubs.joinReview.error.notPending',
  TEAM_ID_AMBIGUOUS: 'clubs.joinReview.error.teamInvalid',
  TEAM_JOIN_SELF_REVIEW_DENIED: 'clubs.joinReview.error.selfReview',
  TEAM_JOIN_REVIEW_RETRY: 'clubs.joinReview.error.retry',
  TEAM_JOIN_REVIEW_FAILED: 'clubs.joinReview.error.failed',
  // club-unify §10 伺服器新增的原因碼：沿用既有文案，不加首頁字典（申請人帳號不存在時清單本身只留「拒絕」）。
  APPLICANT_NOT_FOUND: 'clubs.joinReview.error.notFound',
  TEAM_JOIN_REQUEST_MISMATCH: 'clubs.joinReview.error.notFound',
  TEAM_NOT_FOUND: 'clubs.joinReview.error.teamInvalid',
};

export const TEAM_JOIN_REVIEW_FALLBACK_KEY = 'clubs.joinReview.error.failed';

/** reviewTeamJoin 錯誤 → i18n key；未知錯誤回通用文案。 */
export function teamJoinReviewErrorKey(error: unknown): string {
  const reason = extractCallableReason(error);
  return TEAM_JOIN_REVIEW_KEYS[reason] ?? TEAM_JOIN_REVIEW_FALLBACK_KEY;
}

/** 帶「可直接顯示給使用者」文案的錯誤；收件匣等呼叫端優先顯示 userMessage。 */
export class UserFacingError extends Error {
  readonly userMessage: string;
  /** 伺服器原因碼（例如 APPLICANT_NOT_FOUND）；呼叫端要依原因改畫面時用，沒有就是空字串。 */
  readonly reason: string;

  constructor(userMessage: string, reason = '') {
    super(userMessage);
    this.name = 'UserFacingError';
    this.userMessage = userMessage;
    this.reason = reason;
  }
}

export function getUserFacingMessage(error: unknown): string | null {
  return error instanceof UserFacingError && error.userMessage ? error.userMessage : null;
}
