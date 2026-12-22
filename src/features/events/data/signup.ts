/**
 * 活動報名／取消資料層；僅呼叫既有 Callable，沒有 Firestore 寫入或 fallback。
 *
 * 核實依據：
 * - A07：本人報名、早鳥、開始時間、本人重複報名守衛。
 * - A09：依選取順序送出 participants，可只選同行者；不支援早鳥。
 * - A08：本人取消有狀態／開始時間守衛，目標去空值後最多 20 筆。
 * - A10：直接送出 checked；沒有 A08 的時間守衛或 slice(0, 20)。
 * - Functions：報名 1～10 人，首筆 userId 必須是 caller；
 *   只有「第一筆且沒有 companionId」會被判為本人。
 *
 * 整合契約：
 * - 保留既有函式名稱、必要參數及回傳型別；新參數全部 optional。
 * - 正式操作入口必須提供 context，省略時拒絕，避免沿用無守衛的寫入路徑。
 * - context.load 必須在每次操作讀取最新資料，完成 A 的有效狀態、早鳥、
 *   個人資料、性別／年齡及隊伍選擇判定；不得把 UI 開頁時的結果直接重用。
 *   T-086a 例外：呼叫端在按下後剛讀、3 秒內、同世代同組 participants 的快照可沿用
 *   （見 RegisterForEventInput.snapshot），送出前仍至少有這一次最新讀取。
 * - getAuth 必須讀取即時認證狀態；generation 在每次認證身分切換時遞增，
 *   包括 A → B → A，不能只使用 UID。
 * - context 的介面在本檔定義；沒有臆造附件未提供的 Firebase／profile API。
 *
 * 驗證狀態：依附件靜態核對；工作區命令工具無法啟動，未執行 TS／vitest。
 */

import { CallableError, callFn } from '@/data/callables';
import type {
  CancelRegistrationRequest,
  CancelRegistrationResponse,
  RegisterForEventRequest,
  RegisterForEventResponse,
} from '@/data/contract/callables';
import { reportClientError } from '@/core/error-report';
import { isModuleLoadFailure } from '@/core/module-load-error';
import { emit } from '@/core/events';
import { parseEventStartMs } from '@/core/event-time';
import { beginSubmitting } from '@/core/submit-guard';
import { tally } from '@/core/tally';

import type { EventDoc, RegistrationDoc, ViewerContext } from './types';
import { isEventVisibleToUser } from './visibility';
import { invalidateViewerRegistrations } from './viewer-registrations-cache';

export type SignupParticipant =
  | { type: 'self' }
  | { type: 'companion'; companionId: string; companionName: string };

export interface BuildRegisterPayloadInput {
  eventId: string;
  user: { uid: string; displayName?: string | null; name?: string | null };
  /** 舊介面：省略 participants 時，維持「本人 + companions」。 */
  companions?: { companionId: string; companionName: string }[];
  /**
   * A09 實際選取內容及順序；可只有同行者。
   * 不得同時提供 companions。
   * Functions 只有第一筆可判為本人，因此本人若有選取，必須位於第一筆。
   */
  participants?: readonly SignupParticipant[];
  earlyBirdAccepted?: boolean;
  earlyBirdExpectedCost?: number;
  teamKey?: string;
  preferredTeamReservationTeamId?: string;
  /** 照 A _confirmCompanionRegisterUnlocked 的 requestId 與名稱 fallback。 */
  companionToggle?: boolean;
  now?: number;
  randomSuffix?: string;
}

export interface BuildCancelPayloadInput {
  eventId: string;
  userId: string;
  registrationIds: string[];
  kind: 'self' | 'companion';
  /** 照 A _confirmCompanionRegisterUnlocked 的 reason 與 requestId。 */
  companionToggle?: boolean;
  now?: number;
  randomSuffix?: string;
}

export class SignupError extends Error {
  readonly code: string;
  readonly originalCode: string;
  readonly messageKey: string;

  constructor(params: {
    code: string;
    originalCode: string;
    messageKey: string;
    message: string;
  }) {
    super(params.message);
    this.name = 'SignupError';
    this.code = params.code;
    this.originalCode = params.originalCode;
    this.messageKey = params.messageKey;
  }
}

function operationError(
  scope: 'signup' | 'cancel',
  originalCode: string,
  message: string,
  code = 'failed-precondition',
): SignupError {
  return new SignupError({
    code,
    originalCode,
    messageKey: `event.${scope}.error.${originalCode.toLowerCase()}`,
    message,
  });
}

function requireIdentifier(value: string, field: string, scope: 'signup' | 'cancel'): void {
  if (typeof value !== 'string' || !value.trim()) {
    throw operationError(scope, 'INVALID_ARGUMENT', `${field} is required`, 'invalid-argument');
  }
}

function selectParticipants(input: BuildRegisterPayloadInput): SignupParticipant[] {
  if (input.participants !== undefined && input.companions !== undefined) {
    throw operationError(
      'signup',
      'INVALID_ARGUMENT',
      'participants 與 companions 不得同時提供',
      'invalid-argument',
    );
  }

  const selected: SignupParticipant[] = input.participants !== undefined
    ? input.participants.map((participant) => ({ ...participant }))
    : [
        { type: 'self' },
        ...(input.companions ?? []).map((companion): SignupParticipant => ({
          type: 'companion',
          companionId: companion.companionId,
          companionName: companion.companionName,
        })),
      ];

  if (selected.length === 0 || selected.length > 10) {
    throw operationError(
      'signup',
      'INVALID_ARGUMENT',
      'participants must be an array (1-10)',
      'invalid-argument',
    );
  }

  selected.forEach((participant, index) => {
    if (participant.type === 'self') {
      if (index !== 0) {
        throw operationError(
          'signup',
          'INVALID_ARGUMENT',
          'Functions 僅將第一筆且沒有 companionId 的參與者視為本人',
          'invalid-argument',
        );
      }
      return;
    }
    if (participant.type !== 'companion') {
      throw operationError('signup', 'INVALID_ARGUMENT', 'Unknown participant type', 'invalid-argument');
    }
    requireIdentifier(participant.companionId, 'companionId', 'signup');
    if (typeof participant.companionName !== 'string') {
      throw operationError('signup', 'INVALID_ARGUMENT', 'Invalid companionName', 'invalid-argument');
    }
  });

  return selected;
}

export function buildRegisterPayload(input: BuildRegisterPayloadInput): RegisterForEventRequest {
  requireIdentifier(input.eventId, 'eventId', 'signup');
  requireIdentifier(input.user.uid, 'user.uid', 'signup');

  const selected = selectParticipants(input);
  // A07/A09 使用 ||，不得自行 trim 顯示名稱。
  const userName = input.user.displayName || input.user.name
    || (input.companionToggle ? '使用者' : '用戶');
  const participants = selected.map((participant) => {
    const operator = { userId: input.user.uid, userName };
    return participant.type === 'self'
      ? operator
      : {
          ...operator,
          companionId: participant.companionId,
          companionName: participant.companionName,
        };
  });

  const payload: RegisterForEventRequest & { teamKey?: string } = {
    eventId: input.eventId,
    participants,
    requestId: `${input.user.uid}_${input.eventId}_${input.companionToggle ? 'companions_' : ''}${input.now ?? Date.now()}_${input.randomSuffix ?? Math.random().toString(36).slice(2, 5)}`,
  };

  if (input.earlyBirdAccepted === true) {
    payload.earlyBirdAccepted = true;
    payload.earlyBirdExpectedCost = input.earlyBirdExpectedCost ?? 0;
  }
  if (input.teamKey) payload.teamKey = input.teamKey;

  // A07 reservationChoice.teamId / A09 opts.preferredTeamReservationTeamId。
  const reservationTeamId = input.preferredTeamReservationTeamId?.trim();
  if (reservationTeamId) payload.preferredTeamReservationTeamId = reservationTeamId;

  return payload;
}

export function buildCancelPayload(input: BuildCancelPayloadInput): CancelRegistrationRequest {
  requireIdentifier(input.eventId, 'eventId', 'cancel');
  requireIdentifier(input.userId, 'userId', 'cancel');

  // A08 已選定 primary + extras；此處接受選取結果，不猜測其他報名目標。
  // A10 checked 原樣送出，超過後端限制時拒絕，不能默默取消其中一部分。
  const registrationIds = input.kind === 'self'
    ? input.registrationIds.filter(Boolean).slice(0, 20)
    : [...input.registrationIds];

  if (registrationIds.length === 0 || registrationIds.length > 20) {
    throw operationError(
      'cancel',
      'INVALID_ARGUMENT',
      'registrationIds must be an array (1-20)',
      'invalid-argument',
    );
  }
  for (const id of registrationIds) requireIdentifier(id, 'registrationId', 'cancel');

  const timestamp = input.now ?? Date.now();
  const requestId = input.kind === 'companion'
    ? `cancel_companion_${input.companionToggle ? 'toggle_' : ''}${input.userId}_${input.eventId}_${timestamp}`
    : `cancel_${input.userId}_${input.eventId}_${timestamp}_${input.randomSuffix ?? Math.random().toString(36).slice(2, 5)}`;

  return {
    eventId: input.eventId,
    registrationIds,
    reason: input.kind === 'companion' && input.companionToggle
      ? 'companion_toggle' : 'user_cancel',
    requestId,
  };
}

export type SignupPrecheckReason =
  | 'login_required'
  | 'profile_incomplete'
  | 'event_unavailable'
  | 'event_ended'
  | 'event_started'
  | 'event_not_open'
  | 'event_team_only_restricted'
  | 'team_selection_required'
  | 'gender_restricted'
  | 'age_restricted'
  | 'early_bird_confirm_required'
  | 'early_bird_self_only'
  | 'already_registered';

export type SignupPrecheckResult =
  | { ok: true }
  | { ok: false; reason: SignupPrecheckReason; messageKey: string; message?: string };

export interface SignupPrecheckOptions {
  /** 省略代表 A07 本人報名；提供代表 A09 選人流程。 */
  participants?: readonly SignupParticipant[];
  earlyBirdWindow?: boolean;
  earlyBirdAccepted?: boolean;
  profileComplete?: boolean;
  /** 由最新使用者及選取同行者資料計算；包含 A07/A09 的性別／年齡檢查。 */
  participantCheck?: SignupPrecheckResult;
  /** A _canSignupTeamOnlyEvent 的已核實結果；不能拿可見性權限充當報名資格。 */
  teamSignupAllowed?: boolean;
  requiresTeamSelection?: boolean;
  teamKey?: string;
}

const PRECHECK_MESSAGES: Record<SignupPrecheckReason, string> = {
  login_required: '請先登入',
  profile_incomplete: '請先完善個人資料後再報名',
  event_unavailable: '此活動目前無法報名',
  event_ended: '活動已開始，報名已結束',
  event_started: '活動已於開始時間結束，無法報名',
  event_not_open: '報名尚未開放，請稍後再試',
  event_team_only_restricted: '俱樂部限定活動，僅限該隊成員報名',
  team_selection_required: '請先選擇隊伍',
  gender_restricted: '此活動不符合目前性別限制',
  age_restricted: '此活動有年齡限制',
  early_bird_confirm_required: '請先確認早鳥報名扣點說明',
  early_bird_self_only: '早鳥報名僅支援本人報名',
  already_registered: '你已經報名這場活動',
};

function rejected(reason: SignupPrecheckReason, messageKey: string): SignupPrecheckResult {
  return { ok: false, reason, messageKey };
}

function hasStarted(event: EventDoc, now: Date): boolean {
  // 保留報名端只收斜線 date 的限制，不使用 startAt/startTime fallback。
  if (typeof event.date !== 'string' || (event.date.split(' ')[0] ?? '').split('/').length < 3) return false;
  const start = parseEventStartMs(event.date);
  return start !== null && start <= now.getTime();
}

function hasActiveSelfRegistration(
  registrations: readonly RegistrationDoc[],
  eventId: string | undefined,
  uid: string,
): boolean {
  if (!eventId) return false;
  return registrations.some((registration) => {
    if (registration.eventId !== eventId) return false;
    if (registration.status === 'cancelled' || registration.status === 'removed') return false;
    // 歷史資料可能只有 companionId，沒有 participantType。
    const companionId: unknown = (
      registration as RegistrationDoc & { companionId?: unknown }
    ).companionId;
    if (registration.participantType === 'companion' || companionId) return false;
    return (registration.userId ?? registration.uid) === uid;
  });
}

export function precheckSignup(
  event: EventDoc,
  viewer: ViewerContext,
  viewerRegistrations: readonly RegistrationDoc[],
  now: Date,
  options: SignupPrecheckOptions = {},
): SignupPrecheckResult {
  if (!viewer.uid) return rejected('login_required', 'event.signup.loginRequired');
  if (options.profileComplete === false) {
    return rejected('profile_incomplete', 'event.signup.error.profileIncomplete');
  }

  const eventRegistrations = viewerRegistrations.filter((registration) => (
    !!event.id && registration.eventId === event.id
  ));
  if (!isEventVisibleToUser(event, viewer, eventRegistrations)) {
    return rejected('event_unavailable', 'event.signup.unavailable');
  }
  if (event.status === 'ended' || event.status === 'cancelled') {
    return rejected('event_ended', 'event.signup.ended');
  }

  const selected = options.participants ?? [{ type: 'self' as const }];
  const companionFlow = options.participants !== undefined;
  const selfOnly = selected.length === 1 && selected[0]?.type === 'self';

  // A09 即使只勾本人仍是選人流程，不提供 A07 的早鳥入口。
  if (event.status === 'upcoming') {
    if (companionFlow || options.earlyBirdWindow !== true) {
      return rejected('event_not_open', 'event.signup.notOpen');
    }
    if (options.earlyBirdAccepted !== true) {
      return rejected('early_bird_confirm_required', 'event.signup.error.earlyBirdConfirmRequired');
    }
  }
  if (options.earlyBirdAccepted === true && (companionFlow || !selfOnly)) {
    return rejected('early_bird_self_only', 'event.signup.error.earlyBirdSelfOnly');
  }

  // 附件未提供 A helper 實作；缺少核實結果時不能自行授予 owner/admin 豁免。
  if (event.teamOnly && options.teamSignupAllowed !== true) {
    return rejected('event_team_only_restricted', 'event.signup.teamOnlyRestricted');
  }

  if (options.participantCheck?.ok === false) return options.participantCheck;

  if (hasStarted(event, now)) {
    return rejected('event_started', 'event.signup.started');
  }
  if (options.requiresTeamSelection && !options.teamKey) {
    return rejected('team_selection_required', 'teamSplit.select.required');
  }

  if (
    selected.some((participant) => participant.type === 'self')
    && hasActiveSelfRegistration(eventRegistrations, event.id, viewer.uid)
  ) {
    return rejected('already_registered', 'event.signup.alreadyRegistered');
  }
  return { ok: true };
}

export interface OperationAuth {
  uid: string | null;
  /** 認證事件世代；同一 UID 重新登入仍須改變。 */
  generation: number;
}

export interface SignupSnapshot {
  /** 已依 A _syncEventEffectiveStatus 同步的最新活動；id 必須是 public eventId。 */
  event: EventDoc;
  viewer: ViewerContext;
  registrations: readonly RegistrationDoc[];
  profileComplete: boolean;
  /** 依此次 participants 檢查 operator 及參與者；同行者黑名單不在此檢查。 */
  participantCheck: SignupPrecheckResult;
  earlyBirdWindow: boolean;
  teamSignupAllowed: boolean;
  requiresTeamSelection: boolean;
}

export interface SignupOperationContext {
  getAuth(): OperationAuth;
  load(eventId: string, participants: readonly SignupParticipant[]): Promise<SignupSnapshot>;
}

export interface CancelOperationContext {
  getAuth(): OperationAuth;
  /** 回傳最新且已同步有效狀態的活動。 */
  load(eventId: string): Promise<{ event: EventDoc }>;
}

export interface RegisterForEventInput extends BuildRegisterPayloadInput {
  context?: SignupOperationContext;
  /**
   * T-086a：呼叫端剛以 context.load 讀到的快照，可省掉函式內的重讀。
   * 只有讀取時間（毫秒，取讀取開始時）在 SIGNUP_SNAPSHOT_REUSE_MS 內、認證世代相同、
   * viewer.uid／event.id 與本次一致、且載入時的 participants 與本次相同才重用；
   * 任一條件不成立照舊重讀。早鳥確認視窗之後呼叫端不得傳入。
   */
  snapshot?: SignupSnapshot;
  snapshotLoadedAt?: number;
  snapshotGeneration?: number;
  snapshotParticipants?: readonly SignupParticipant[];
}

export interface CancelRegistrationInput extends BuildCancelPayloadInput {
  context?: CancelOperationContext;
}

const REGISTER_ERROR_MESSAGE_KEYS: Record<string, string> = {
  ALREADY_REGISTERED: 'event.signup.error.alreadyRegistered',
  EVENT_NOT_FOUND: 'event.signup.error.eventNotFound',
  EVENT_ENDED: 'event.signup.error.eventEnded',
  EVENT_CANCELLED: 'event.signup.error.eventCancelled',
  REG_NOT_OPEN: 'event.signup.error.regNotOpen',
  EARLY_BIRD_NOT_AVAILABLE: 'event.signup.error.earlyBirdNotAvailable',
  EARLY_BIRD_CONFIRM_REQUIRED: 'event.signup.error.earlyBirdConfirmRequired',
  EARLY_BIRD_SELF_ONLY: 'event.signup.error.earlyBirdSelfOnly',
  EARLY_BIRD_COST_CHANGED: 'event.signup.error.earlyBirdCostChanged',
  EARLY_BIRD_INSUFFICIENT_EXP: 'event.signup.error.earlyBirdInsufficientExp',
  EARLY_BIRD_FULL: 'event.signup.error.earlyBirdFull',
  GENDER_RESTRICTED: 'event.signup.error.genderRestricted',
  TEAM_RESTRICTED: 'event.signup.error.teamRestricted',
  COURSE_LINKED_EVENT_PRIVATE_REGISTRATION: 'event.signup.error.courseLinkedPrivate',
  COURSE_LINKED_EVENT_MANAGED_BY_COURSE: 'event.signup.error.courseLinkedManaged',
  COURSE_LINKED_REGISTRATION_MANAGED_BY_COURSE: 'event.signup.error.courseLinkedManaged',
  PROFILE_INCOMPLETE: 'event.signup.error.profileIncomplete',
  TEAM_RESERVATION_TEAM_DENIED: 'event.signup.error.teamReservationDenied',
  TEAM_RESERVATION_TEAM_NOT_AVAILABLE: 'event.signup.error.teamReservationUnavailable',
  // T-087a 伺服器檢查（details 代碼）
  EVENT_UNAVAILABLE: 'event.signup.error.eventUnavailable',
  AGE_RESTRICTED: 'event.signup.error.ageRestricted',
  BIRTHDAY_REQUIRED: 'event.signup.error.birthdayRequired',
  REQUEST_ID_CONFLICT: 'event.signup.error.requestIdConflict',
  PARTICIPANT_NOT_ALLOWED: 'event.signup.error.participantNotAllowed',
};

const CANCEL_ERROR_MESSAGE_KEYS: Record<string, string> = {
  ALREADY_CANCELLED: 'event.cancel.error.alreadyCancelled',
  REG_NOT_FOUND: 'event.cancel.error.regNotFound',
  EVENT_NOT_FOUND: 'event.cancel.error.eventNotFound',
  PERMISSION_DENIED: 'event.cancel.error.permissionDenied',
  // T-087a 伺服器取消時限與去重衝突（details 代碼）
  EVENT_ENDED: 'event.cancel.error.eventEnded',
  EVENT_STARTED: 'event.cancel.error.eventStarted',
  REQUEST_ID_CONFLICT: 'event.cancel.error.requestIdConflict',
};

function extractOriginalCode(error: CallableError): string {
  if (typeof error.details === 'string' && error.details.length > 0) return error.details;
  if (typeof error.message === 'string' && error.message.length > 0) return error.message;
  return error.code;
}

/** 同一頁（同一次頁面載入）最多上報幾筆通用失敗；報名與取消共用，避免單頁洗版（顧問 §3.267：限流）。 */
const UNKNOWN_REPORT_LIMIT = 3;
let unknownReports = 0;
const unknownReportKeys = new Set<string>();

/** 伺服器業務錯誤碼：全大寫底線常數（例如 PROFILE_INCOMPLETE），至少一個字母；純數字電話、英文姓名都不會過。 */
const SERVER_CODE = /^(?=[A-Z0-9_]*[A-Z])[A-Z][A-Z0-9_]{2,63}$/;
/** Firebase Functions 傳輸層代碼（官方列舉，可帶 functions/ 前綴）。 */
const TRANSPORT_CODES = new Set([
  'ok', 'cancelled', 'unknown', 'invalid-argument', 'deadline-exceeded', 'not-found', 'already-exists',
  'permission-denied', 'resource-exhausted', 'failed-precondition', 'aborted', 'out-of-range',
  'unimplemented', 'internal', 'unavailable', 'data-loss', 'unauthenticated',
]);
function transportCode(code: string): string {
  const bare = code.replace(/^functions\//, '');
  return TRANSPORT_CODES.has(bare) ? bare : 'unknown';
}
/** 非 Callable 錯誤的類型名稱：只認已知的錯誤類型，其餘一律 unknown（Flash 複審 P2：不放行像英文姓名的字串）。 */
const ERROR_NAMES = new Set([
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'EvalError', 'URIError', 'AggregateError',
  'FirebaseError', 'AbortError', 'NetworkError', 'SecurityError', 'TimeoutError', 'QuotaExceededError',
]);

/**
 * 非 Callable 錯誤的訊息（瀏覽器／程式丟的英文訊息）：含非 ASCII 字元（例如中文姓名、地址）就整段不送；
 * 否則遮掉 email、含分隔線或 7 位以上的數字串後只留前 120 字（憑證類由上報器的 scrubSecrets 再遮一次）。
 */
function redactFreeText(text: string): string {
  if (/[^\x20-\x7E]/.test(text)) return 'message-omitted';
  return text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\+?\d[\d\s-]{5,}\d/g, '[num]')
    .slice(0, 120);
}

/** 測試用。 */
export const _redactFreeTextForTest = redactFreeText;

/**
 * 落到通用文案（「報名失敗／取消失敗，請稍後重試」）時上報一筆（顧問 §3.267）：類別 register-unknown／cancel-unknown，
 * 帶錯誤碼、是否逾時，以及白名單過的訊息（Callable 只送像錯誤碼的原始碼；其他錯誤送錯誤類型與遮罩後的前段）；
 * 版號、時間與 uid 由上報器照常帶，不另帶其他個資。同內容重複不扣額度（上報器本來就會去重）。
 * 已知錯誤（對照表內）與載入失敗（signup-module-load）不走這裡。只加上報，不改文案、交易、重試與送出守門。
 * 取代：原本通用失敗被畫面接住後不寫錯誤日誌，後台看不到原因。
 */
function reportUnknownFailure(scope: 'register' | 'cancel', code: string, detail: string, timeout: boolean): void {
  // 隱私優先：伺服器自由文字一律不送，不同的自由文字錯誤會得到同一個去重 key、只報第一筆（Flash 複審 P3，接受）。
  const safeCode = SERVER_CODE.test(code) || TRANSPORT_CODES.has(code.replace(/^functions\//, '')) || ERROR_NAMES.has(code) ? code : 'unknown';
  const key = `${scope}|${safeCode}|${detail}|${timeout ? 1 : 0}`;
  if (unknownReportKeys.has(key) || unknownReports >= UNKNOWN_REPORT_LIMIT) return;
  unknownReportKeys.add(key);
  unknownReports += 1;
  const err = new Error(`${scope} unknown: code=${safeCode} timeout=${timeout ? 1 : 0} detail=${detail}`) as Error & { code: string };
  err.code = safeCode;
  reportClientError(`${scope}-unknown`, err);
}

export function _resetUnknownFailureReportsForTest(): void {
  unknownReports = 0;
  unknownReportKeys.clear();
}

function toSignupError(
  error: unknown,
  map: Record<string, string>,
  scope: 'register' | 'cancel',
): SignupError {
  if (error instanceof SignupError) return error;
  const fallbackKey = scope === 'register' ? 'event.signup.error.unknown' : 'event.cancel.error.unknown';
  const message = error instanceof Error ? error.message : String(error);
  // 報名／取消途中程式檔載入失敗（例如按下才載入的 firebase/functions；iOS LINE 常見）：
  // 改用專屬文案，並上報（上報器會附載入診斷 diag）。只改分類與顯示，不重試、不改送出守門。
  // 認三種原生訊息（原始 TypeError 或被包成 CallableError），以及載入點回空值時的 MODULE_LOAD_FAILED 標記（§3.260）。
  // 取代：原本一律「報名失敗，請稍後重試」，而且畫面接住後不寫錯誤日誌（顧問 §3.259）。
  if (isModuleLoadFailure(error)) {
    reportClientError(scope === 'register' ? 'signup-module-load' : 'cancel-module-load', error);
    return new SignupError({
      code: 'unknown',
      originalCode: 'MODULE_LOAD_FAILED',
      messageKey: scope === 'register' ? 'event.signup.error.loadFailed' : 'event.cancel.error.loadFailed',
      message,
    });
  }
  if (error instanceof CallableError) {
    const originalCode = extractOriginalCode(error);
    const known = map[originalCode];
    if (!known) {
      // 結構化錯誤碼優先用伺服器的原始碼（像錯誤碼才用），傳輸層代碼放在 detail；伺服器自由文字不送。
      const serverCode = SERVER_CODE.test(originalCode) ? originalCode : '';
      reportUnknownFailure(scope, serverCode || transportCode(error.code), `transport=${transportCode(error.code)}${serverCode ? '' : ' message-omitted'}`, false);
    }
    return new SignupError({
      code: error.code,
      originalCode,
      messageKey: known ?? fallbackKey,
      message: error.message,
    });
  }
  const name = error instanceof Error && ERROR_NAMES.has(error.name) ? error.name : 'unknown';
  reportUnknownFailure(scope, name, redactFreeText(message), false);
  return new SignupError({
    code: 'unknown',
    originalCode: '',
    messageKey: fallbackKey,
    message,
  });
}

function assertPrecheck(result: SignupPrecheckResult): void {
  if (result.ok) return;
  tally('fx_signup_blocked');
  throw new SignupError({
    code: 'failed-precondition',
    originalCode: result.reason,
    messageKey: result.messageKey,
    message: result.message ?? PRECHECK_MESSAGES[result.reason],
  });
}

type AuthContext = Pick<SignupOperationContext, 'getAuth'>;

function captureAuth(context: AuthContext, uid: string, scope: 'signup' | 'cancel'): OperationAuth {
  const auth = context.getAuth();
  if (!auth.uid) {
    throw operationError(scope, 'LOGIN_REQUIRED', '請先登入', 'unauthenticated');
  }
  if (auth.uid !== uid || !Number.isSafeInteger(auth.generation)) {
    throw operationError(scope, 'AUTH_CHANGED', '登入狀態已變更，請重新操作');
  }
  return { uid: auth.uid, generation: auth.generation };
}

function assertCurrentAuth(context: AuthContext, captured: OperationAuth, scope: 'signup' | 'cancel'): void {
  const current = context.getAuth();
  if (current.uid !== captured.uid || current.generation !== captured.generation) {
    throw operationError(scope, 'AUTH_CHANGED', '登入狀態已變更，請重新操作');
  }
}

function assertEventId(event: EventDoc, eventId: string, scope: 'signup' | 'cancel'): void {
  if (event.id !== eventId) {
    throw operationError(scope, 'EVENT_CONTEXT_MISMATCH', '活動資料已變更，請重新載入');
  }
}

function assertSnapshot(snapshot: SignupSnapshot): void {
  if (
    typeof snapshot.profileComplete !== 'boolean'
    || typeof snapshot.earlyBirdWindow !== 'boolean'
    || typeof snapshot.teamSignupAllowed !== 'boolean'
    || typeof snapshot.requiresTeamSelection !== 'boolean'
    || typeof snapshot.participantCheck?.ok !== 'boolean'
  ) {
    throw operationError('signup', 'CONTEXT_INCOMPLETE', '報名前檢查資料尚未完整，請重新載入');
  }
}

function assertSelfCancellationTime(event: EventDoc, now: Date): void {
  if (event.status === 'ended' || event.status === 'cancelled') {
    throw new SignupError({
      code: 'failed-precondition',
      originalCode: 'EVENT_ENDED',
      messageKey: 'event.cancel.ended',
      message: '活動已開始，無法再取消報名',
    });
  }
  if (hasStarted(event, now)) {
    throw new SignupError({
      code: 'failed-precondition',
      originalCode: 'EVENT_STARTED',
      messageKey: 'event.cancel.started',
      message: '活動已於開始時間結束，無法取消報名',
    });
  }
}

/** T-086a：頁面前置檢查的快照在此時間內可直接沿用（顧問規則 1：送出前仍保留這一次最新讀取）。 */
export const SIGNUP_SNAPSHOT_REUSE_MS = 3000;
/** T-086a：報名／取消 Callable 前端逾時，與舊站 A 同值；逾時不自動重送。 */
export const SIGNUP_CALLABLE_TIMEOUT_MS = 15_000;

function participantKey(participants: readonly SignupParticipant[]): string {
  return JSON.stringify(participants.map(participant => (participant.type === 'self'
    ? ['self']
    : [participant.type, participant.companionId, participant.companionName])));
}

/** 回傳可重用的快照；任一條件不成立回 null，由呼叫端照舊重讀。 */
function reusableSnapshot(
  input: RegisterForEventInput,
  captured: OperationAuth,
  selected: readonly SignupParticipant[],
): SignupSnapshot | null {
  const { snapshot, snapshotLoadedAt, snapshotGeneration, snapshotParticipants } = input;
  if (!snapshot || typeof snapshotLoadedAt !== 'number' || !snapshotParticipants) return null;
  // 早鳥要扣點：確認視窗之後一律重讀，不靠呼叫端不傳快照來守。
  if (input.earlyBirdAccepted === true) return null;
  const age = Date.now() - snapshotLoadedAt;
  if (!(age >= 0 && age <= SIGNUP_SNAPSHOT_REUSE_MS)) return null;
  if (snapshotGeneration !== captured.generation) return null;
  if (snapshot.viewer?.uid !== captured.uid || snapshot.event?.id !== input.eventId) return null;
  if (participantKey(snapshotParticipants) !== participantKey(selected)) return null;
  return snapshot;
}

/** 只包本檔兩個 Callable；逾時＝結果未知，拒絕為 SignupError，不重送，計時器一定清掉。 */
async function withCallableTimeout<T>(call: Promise<T>, scope: 'signup' | 'cancel'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reportUnknownFailure(scope === 'signup' ? 'register' : 'cancel', 'deadline-exceeded', 'CALLABLE_TIMEOUT', true);
      reject(new SignupError({
        code: 'deadline-exceeded',
        originalCode: 'CALLABLE_TIMEOUT',
        messageKey: scope === 'signup' ? 'event.signup.error.unknown' : 'event.cancel.error.unknown',
        message: '連線逾時，請檢查網路後重新整理再試',
      }));
    }, SIGNUP_CALLABLE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([call, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const inflightRegister = new Map<string, Promise<RegisterForEventResponse>>();
const inflightCancel = new Map<string, Promise<CancelRegistrationResponse>>();
const contextIds = new WeakMap<object, number>();
let nextContextId = 0;

function contextId(context: object): number {
  const existing = contextIds.get(context);
  if (existing !== undefined) return existing;
  nextContextId += 1;
  contextIds.set(context, nextContextId);
  return nextContextId;
}

/**
 * A10 requestId 沒有 random 尾碼；不同操作若同毫秒送出，後端會誤判重複。
 * 保留 A 的格式，在本模組內為每個已送出操作配置單調遞增的毫秒值。
 * 純 payload builder 仍完全遵守傳入的 now。
 */
let lastRequestTimestamp = Number.NEGATIVE_INFINITY;

function requestTimestamp(now: number): number {
  const timestamp = Math.max(now, lastRequestTimestamp + 1);
  if (!Number.isSafeInteger(timestamp)) {
    throw new Error('Invalid request timestamp');
  }
  lastRequestTimestamp = timestamp;
  return timestamp;
}

function operationNow(now: number | undefined): number {
  const value = now ?? Date.now();
  if (!Number.isFinite(value) || Number.isNaN(new Date(value).getTime())) {
    throw new Error('Invalid operation time');
  }
  return value;
}

/**
 * 不把 requestId／測試時鐘放入防連點鍵。
 * 同內容、同身分世代、同資料來源的進行中操作才共用 Promise。
 */
export function registerForEvent(input: RegisterForEventInput): Promise<RegisterForEventResponse> {
  try {
    const context = input.context;
    if (!context) {
      throw operationError('signup', 'CONTEXT_REQUIRED', '報名需要最新活動、使用者及認證資料');
    }

    const captured = captureAuth(context, input.user.uid, 'signup');
    const selected = selectParticipants(input);
    const companionFlow = input.participants !== undefined || (input.companions?.length ?? 0) > 0;

    // 在 await 前複製操作內容，避免呼叫端修改陣列造成 key 與實際送出內容不同。
    const frozenInput: BuildRegisterPayloadInput = {
      ...input,
      user: { ...input.user },
      companions: undefined,
      participants: selected,
    };
    const semanticPayload = buildRegisterPayload({ ...frozenInput, now: 0, randomSuffix: '' });
    const key = JSON.stringify([
      contextId(context),
      captured.uid,
      captured.generation,
      companionFlow,
      semanticPayload,
    ]);
    const existing = inflightRegister.get(key);
    if (existing !== undefined) return existing;

    // 延到 microtask 才執行 load，確保 Map 已先保存 Promise。
    const inner = Promise.resolve().then(async (): Promise<RegisterForEventResponse> => {
      assertCurrentAuth(context, captured, 'signup');
      // T-086a：頁面剛讀的同組快照可沿用；否則照舊在送出前重讀最新資料。
      const snapshot = reusableSnapshot(input, captured, selected) ?? await context.load(
        frozenInput.eventId,
        selected.map((participant) => ({ ...participant })),
      );
      assertCurrentAuth(context, captured, 'signup');
      assertEventId(snapshot.event, frozenInput.eventId, 'signup');
      assertSnapshot(snapshot);
      if (snapshot.viewer.uid !== captured.uid) {
        throw operationError('signup', 'AUTH_CHANGED', '使用者資料與登入身分不符');
      }

      assertPrecheck(precheckSignup(
        snapshot.event,
        snapshot.viewer,
        snapshot.registrations,
        new Date(operationNow(frozenInput.now)),
        {
          participants: companionFlow ? selected : undefined,
          earlyBirdAccepted: frozenInput.earlyBirdAccepted,
          earlyBirdWindow: snapshot.earlyBirdWindow,
          profileComplete: snapshot.profileComplete,
          participantCheck: snapshot.participantCheck,
          teamSignupAllowed: snapshot.teamSignupAllowed,
          requiresTeamSelection: snapshot.requiresTeamSelection,
          teamKey: frozenInput.teamKey,
        },
      ));

      assertCurrentAuth(context, captured, 'signup');
      const payload = buildRegisterPayload({
        ...frozenInput,
        now: requestTimestamp(operationNow(frozenInput.now)),
      });
      tally('fl_signup_3');
      let response: RegisterForEventResponse;
      try {
        response = await withCallableTimeout(callFn('registerForEvent', payload), 'signup');
      } finally {
        // 寫入呼叫一結束就失效（成功、失敗、逾時都算）：伺服器可能已寫入。
        invalidateViewerRegistrations();
      }

      // Callable 可能已在伺服器完成；身分改變時拒絕沿用結果，也不發布舊身分事件。
      assertCurrentAuth(context, captured, 'signup');
      if (!response.deduplicated) {
        emit('registration:created', { eventId: frozenInput.eventId, userId: frozenInput.user.uid });
      }
      return response;
    });

    const release = beginSubmitting('signup');
    let tracked: Promise<RegisterForEventResponse>;
    tracked = inner
      .catch((error: unknown) => {
        throw toSignupError(error, REGISTER_ERROR_MESSAGE_KEYS, 'register');
      })
      .finally(() => {
        if (inflightRegister.get(key) === tracked) inflightRegister.delete(key);
        release();
      });
    inflightRegister.set(key, tracked);
    return tracked;
  } catch (error) {
    return Promise.reject(toSignupError(error, REGISTER_ERROR_MESSAGE_KEYS, 'register'));
  }
}

export function cancelRegistration(input: CancelRegistrationInput): Promise<CancelRegistrationResponse> {
  try {
    const context = input.context;
    if (!context) {
      throw operationError('cancel', 'CONTEXT_REQUIRED', '取消需要最新活動及認證資料');
    }
    const captured = captureAuth(context, input.userId, 'cancel');
    const frozenInput: BuildCancelPayloadInput = {
      ...input,
      registrationIds: [...input.registrationIds],
    };
    const semanticPayload = buildCancelPayload({ ...frozenInput, now: 0, randomSuffix: '' });
    const key = JSON.stringify([
      contextId(context),
      captured.uid,
      captured.generation,
      frozenInput.kind,
      semanticPayload,
    ]);
    const existing = inflightCancel.get(key);
    if (existing !== undefined) return existing;

    const inner = Promise.resolve().then(async (): Promise<CancelRegistrationResponse> => {
      assertCurrentAuth(context, captured, 'cancel');
      const snapshot = await context.load(frozenInput.eventId);
      assertCurrentAuth(context, captured, 'cancel');
      assertEventId(snapshot.event, frozenInput.eventId, 'cancel');

      // A08 有此守衛；A10 沒有，不能以審查建議代替來源契約。
      if (frozenInput.kind === 'self') {
        assertSelfCancellationTime(snapshot.event, new Date(operationNow(frozenInput.now)));
      }

      assertCurrentAuth(context, captured, 'cancel');
      const payload = buildCancelPayload({
        ...frozenInput,
        now: requestTimestamp(operationNow(frozenInput.now)),
      });
      let response: CancelRegistrationResponse;
      try {
        response = await withCallableTimeout(callFn('cancelRegistration', payload), 'cancel');
      } finally {
        // 寫入呼叫一結束就失效（成功、失敗、逾時都算）：伺服器可能已寫入。
        invalidateViewerRegistrations();
      }
      assertCurrentAuth(context, captured, 'cancel');
      if (!response.deduplicated) {
        emit('registration:cancelled', { eventId: frozenInput.eventId, userId: frozenInput.userId });
      }
      return response;
    });

    const release = beginSubmitting('cancel');
    let tracked: Promise<CancelRegistrationResponse>;
    tracked = inner
      .catch((error: unknown) => {
        throw toSignupError(error, CANCEL_ERROR_MESSAGE_KEYS, 'cancel');
      })
      .finally(() => {
        if (inflightCancel.get(key) === tracked) inflightCancel.delete(key);
        release();
      });
    inflightCancel.set(key, tracked);
    return tracked;
  } catch (error) {
    return Promise.reject(toSignupError(error, CANCEL_ERROR_MESSAGE_KEYS, 'cancel'));
  }
}
