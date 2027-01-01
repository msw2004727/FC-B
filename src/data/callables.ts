// Cloud Functions Callable 型別化入口。
//
// - 名稱對應：透過 `CallableMap` 手動列出每個 `<PascalName>Request` / `<PascalName>Response`，
//   再以型別映射 `RequestOf<N>` / `ResponseOf<N>` 取得對應型別。
// - region：取自 `CALLABLES[name].region`。
// - `VITE_CALLABLE_MODE=mock` 時不連 Functions，改呼叫以 `registerMock(name, handler)`
//   註冊的假實作；未註冊者丟出 `Error('[callFn] 未註冊的 mock：' + name)`。
// - `startRecording()` / `stopRecording()`：mock 與正式模式皆記錄每次呼叫，
//   供測試與 golden payload 比對。
// - FunctionsError → CallableError 轉換：保留 code / message / details，不吞錯（R-CF-002 精神）。

import type { Functions } from 'firebase/functions';

import { tallyCall } from '@/core/tally';

import type {
  AccountDeletionAdminRequest,
  AccountDeletionAdminResponse,
  AccountDeletionSelfRequest,
  AccountDeletionSelfResponse,
  AccountDeletionStatusLookupRequest,
  AccountDeletionStatusLookupResponse,
  AdjustEventCapacityRequest,
  AdjustEventCapacityResponse,
  AdjustExpRequest,
  AdjustExpResponse,
  AdjustTeamReservationRequest,
  AdjustTeamReservationResponse,
  AdminManageUserRequest,
  AdminManageUserResponse,
  ApproveCourseEnrollmentRequest,
  ApproveCourseEnrollmentResponse,
  AutoPromoteTeamRoleRequest,
  AutoPromoteTeamRoleResponse,
  BackfillAutoExpRequest,
  BackfillAutoExpResponse,
  CalcNoShowCountsManualRequest,
  CalcNoShowCountsManualResponse,
  CancelCourseEnrollmentRequest,
  CancelCourseEnrollmentResponse,
  CancelRegistrationRequest,
  CancelRegistrationResponse,
  CheckPublicTextRequest,
  CheckPublicTextResponse,
  ClearLateCancelRedRequest,
  ClearLateCancelRedResponse,
  CommitIdentitySettingsRequest,
  CommitIdentitySettingsResponse,
  CommitMainIdentityAvatarRequest,
  CommitMainIdentityAvatarResponse,
  CommitSecondaryIdentityAvatarRequest,
  CommitSecondaryIdentityAvatarResponse,
  ConfirmEventAttendanceRequest,
  ConfirmEventAttendanceResponse,
  CreateCustomTokenRequest,
  CreateCustomTokenResponse,
  CreateEventFromCourseLessonRequest,
  CreateEventFromCourseLessonResponse,
  CreateUserTeamRequest,
  CreateUserTeamResponse,
  DeleteEventRequest,
  DeleteEventResponse,
  DeleteTeamRequest,
  DeleteTeamResponse,
  DeliverToInboxRequest,
  DeliverToInboxResponse,
  EditPrivateMessageRequest,
  EditPrivateMessageResponse,
  EnqueuePrivilegedLineNotificationRequest,
  EnqueuePrivilegedLineNotificationResponse,
  EnsureNotificationTemplatesRequest,
  EnsureNotificationTemplatesResponse,
  FetchUsageMetricsManualRequest,
  FetchUsageMetricsManualResponse,
  ForceDemoteToWaitlistRequest,
  ForceDemoteToWaitlistResponse,
  ForcePromoteWaitlistRequest,
  ForcePromoteWaitlistResponse,
  GetDashboardRangeRequest,
  GetDashboardRangeResponse,
  GetEduStudentAttendanceOverviewRequest,
  GetEduStudentAttendanceOverviewResponse,
  GetPmAuditConversationRequest,
  GetPmAuditConversationResponse,
  GetPmAuditLogsRequest,
  GetPmAuditLogsResponse,
  GetPrivateMessageSettingsRequest,
  GetPrivateMessageSettingsResponse,
  IncrementEventViewCountRequest,
  IncrementEventViewCountResponse,
  IosAppConsentRequest,
  IosAppConsentResponse,
  IosPushDeviceRequest,
  IosPushDeviceResponse,
  IssueQaTestTokenRequest,
  IssueQaTestTokenResponse,
  IssueReviewerTokenRequest,
  IssueReviewerTokenResponse,
  ListEduCourseEnrollmentSummariesRequest,
  ListEduCourseEnrollmentSummariesResponse,
  ListEduCourseEnrollmentsRequest,
  ListEduCourseEnrollmentsResponse,
  ListEduCoursePublicRosterRequest,
  ListEduCoursePublicRosterResponse,
  ListPmAuditThreadsRequest,
  ListPmAuditThreadsResponse,
  ListReportsRequest,
  ListReportsResponse,
  ListUserDirectoryRequest,
  ListUserDirectoryResponse,
  LineLoginHandoffRequest,
  LineLoginHandoffResponse,
  ManageCourseLinkedRegistrationStatusRequest,
  ManageCourseLinkedRegistrationStatusResponse,
  MarkPrivateConversationReadRequest,
  MarkPrivateConversationReadResponse,
  MigrateEduCourseAutoEnrollmentsRequest,
  MigrateEduCourseAutoEnrollmentsResponse,
  MigrateUidFieldsRequest,
  MigrateUidFieldsResponse,
  RecallPrivateMessageRequest,
  RecallPrivateMessageResponse,
  RecountTeamMembersRequest,
  RecountTeamMembersResponse,
  RecordProfileViewRequest,
  RecordProfileViewResponse,
  RecordUserLoginIpRequest,
  RecordUserLoginIpResponse,
  RefreshMyActivityRecordsRequest,
  RefreshMyActivityRecordsResponse,
  RegisterForEduCoursePlanRequest,
  RegisterForEduCoursePlanResponse,
  RegisterForEventRequest,
  RegisterForEventResponse,
  RemoveTeamMemberRequest,
  RemoveTeamMemberResponse,
  RepairActivityRecordsManualRequest,
  RepairActivityRecordsManualResponse,
  RepairCompanionAttendanceRecordsRequest,
  RepairCompanionAttendanceRecordsResponse,
  ResetReportedProfileRequest,
  ResetReportedProfileResponse,
  ResolveReportRequest,
  ResolveReportResponse,
  ReviewTeamJoinRequest,
  ReviewTeamJoinResponse,
  RunUidHealthCheckRequest,
  RunUidHealthCheckResponse,
  SaveEduCourseSelfAttendanceRequest,
  SaveEduCourseSelfAttendanceResponse,
  SaveEduCourseSelfLeaveRequest,
  SaveEduCourseSelfLeaveResponse,
  SaveEduSessionAttendanceChangesRequest,
  SaveEduSessionAttendanceChangesResponse,
  SavePermissionConfigRequest,
  SavePermissionConfigResponse,
  SaveRealtimeConfigRequest,
  SaveRealtimeConfigResponse,
  SearchPmAuditUsersRequest,
  SearchPmAuditUsersResponse,
  SendPrivateMessageRequest,
  PmGroupActionRequest,
  PmGroupActionResponse,
  ReactPrivateMessageRequest,
  ReactPrivateMessageResponse,
  SendPrivateMessageResponse,
  GetPushStatusRequest,
  GetPushStatusResponse,
  SaveSportPrefsRequest,
  SaveSportPrefsResponse,
  SocialActionRequest,
  SocialActionResponse,
  SubgroupInviteRequest,
  SubgroupInviteResponse,
  SubmitContactMessageRequest,
  SubmitContactMessageResponse,
  SubmitReportRequest,
  SubmitReportResponse,
  SyncGroupActionStatusRequest,
  SyncGroupActionStatusResponse,
  SyncUserRoleRequest,
  SyncUserRoleResponse,
  TranslateTextsRequest,
  TranslateTextsResponse,
  TransferUserTeamRequest,
  TransferUserTeamResponse,
  UpdateCourseLinkedEventRequest,
  UpdateCourseLinkedEventResponse,
  UpdateEduCourseSessionRequest,
  UpdateEduCourseSessionResponse,
  UpdateMyTeamMatchDataRequest,
  UpdateMyTeamMatchDataResponse,
  UpdatePrivateMessageSettingsRequest,
  UpdatePrivateMessageSettingsResponse,
  VerifyDataSyncPasswordRequest,
  VerifyDataSyncPasswordResponse,
  WriteAuditLogRequest,
  WriteAuditLogResponse,
} from './contract/callables';
import { CALLABLES, type CallableName } from './contract/callables';
import { getFirebase, shouldUseEmulator } from './firebase';
import { moduleLoadFailedError } from '@/core/module-load-error';

// ── 名稱 → request/response 型別映射 ─────────────────

export interface CallableMap {
  accountDeletionAdmin: { req: AccountDeletionAdminRequest; res: AccountDeletionAdminResponse };
  accountDeletionSelf: { req: AccountDeletionSelfRequest; res: AccountDeletionSelfResponse };
  accountDeletionStatusLookup: { req: AccountDeletionStatusLookupRequest; res: AccountDeletionStatusLookupResponse };
  adjustEventCapacity: { req: AdjustEventCapacityRequest; res: AdjustEventCapacityResponse };
  adjustExp: { req: AdjustExpRequest; res: AdjustExpResponse };
  adjustTeamReservation: { req: AdjustTeamReservationRequest; res: AdjustTeamReservationResponse };
  adminManageUser: { req: AdminManageUserRequest; res: AdminManageUserResponse };
  approveCourseEnrollment: { req: ApproveCourseEnrollmentRequest; res: ApproveCourseEnrollmentResponse };
  autoPromoteTeamRole: { req: AutoPromoteTeamRoleRequest; res: AutoPromoteTeamRoleResponse };
  backfillAutoExp: { req: BackfillAutoExpRequest; res: BackfillAutoExpResponse };
  calcNoShowCountsManual: { req: CalcNoShowCountsManualRequest; res: CalcNoShowCountsManualResponse };
  cancelCourseEnrollment: { req: CancelCourseEnrollmentRequest; res: CancelCourseEnrollmentResponse };
  cancelRegistration: { req: CancelRegistrationRequest; res: CancelRegistrationResponse };
  checkPublicText: { req: CheckPublicTextRequest; res: CheckPublicTextResponse };
  clearLateCancelRed: { req: ClearLateCancelRedRequest; res: ClearLateCancelRedResponse };
  commitIdentitySettings: { req: CommitIdentitySettingsRequest; res: CommitIdentitySettingsResponse };
  confirmEventAttendance: {
    req: ConfirmEventAttendanceRequest;
    res: ConfirmEventAttendanceResponse;
  };
  commitMainIdentityAvatar: {
    req: CommitMainIdentityAvatarRequest;
    res: CommitMainIdentityAvatarResponse;
  };
  commitSecondaryIdentityAvatar: {
    req: CommitSecondaryIdentityAvatarRequest;
    res: CommitSecondaryIdentityAvatarResponse;
  };
  createCustomToken: { req: CreateCustomTokenRequest; res: CreateCustomTokenResponse };
  createEventFromCourseLesson: {
    req: CreateEventFromCourseLessonRequest;
    res: CreateEventFromCourseLessonResponse;
  };
  createUserTeam: { req: CreateUserTeamRequest; res: CreateUserTeamResponse };
  deleteEvent: { req: DeleteEventRequest; res: DeleteEventResponse };
  deleteTeam: { req: DeleteTeamRequest; res: DeleteTeamResponse };
  deliverToInbox: { req: DeliverToInboxRequest; res: DeliverToInboxResponse };
  editPrivateMessage: { req: EditPrivateMessageRequest; res: EditPrivateMessageResponse };
  enqueuePrivilegedLineNotification: {
    req: EnqueuePrivilegedLineNotificationRequest;
    res: EnqueuePrivilegedLineNotificationResponse;
  };
  ensureNotificationTemplates: {
    req: EnsureNotificationTemplatesRequest;
    res: EnsureNotificationTemplatesResponse;
  };
  fetchUsageMetricsManual: {
    req: FetchUsageMetricsManualRequest;
    res: FetchUsageMetricsManualResponse;
  };
  forceDemoteToWaitlist: { req: ForceDemoteToWaitlistRequest; res: ForceDemoteToWaitlistResponse };
  forcePromoteWaitlist: { req: ForcePromoteWaitlistRequest; res: ForcePromoteWaitlistResponse };
  getDashboardRange: { req: GetDashboardRangeRequest; res: GetDashboardRangeResponse };
  getEduStudentAttendanceOverview: {
    req: GetEduStudentAttendanceOverviewRequest;
    res: GetEduStudentAttendanceOverviewResponse;
  };
  getPmAuditConversation: { req: GetPmAuditConversationRequest; res: GetPmAuditConversationResponse };
  getPmAuditLogs: { req: GetPmAuditLogsRequest; res: GetPmAuditLogsResponse };
  getPrivateMessageSettings: {
    req: GetPrivateMessageSettingsRequest;
    res: GetPrivateMessageSettingsResponse;
  };
  incrementEventViewCount: {
    req: IncrementEventViewCountRequest;
    res: IncrementEventViewCountResponse;
  };
  iosAppConsent: { req: IosAppConsentRequest; res: IosAppConsentResponse };
  iosPushDevice: { req: IosPushDeviceRequest; res: IosPushDeviceResponse };
  issueQaTestToken: { req: IssueQaTestTokenRequest; res: IssueQaTestTokenResponse };
  issueReviewerToken: { req: IssueReviewerTokenRequest; res: IssueReviewerTokenResponse };
  lineLoginHandoff: { req: LineLoginHandoffRequest; res: LineLoginHandoffResponse };
  listEduCourseEnrollmentSummaries: {
    req: ListEduCourseEnrollmentSummariesRequest;
    res: ListEduCourseEnrollmentSummariesResponse;
  };
  listEduCourseEnrollments: {
    req: ListEduCourseEnrollmentsRequest;
    res: ListEduCourseEnrollmentsResponse;
  };
  listEduCoursePublicRoster: {
    req: ListEduCoursePublicRosterRequest;
    res: ListEduCoursePublicRosterResponse;
  };
  listPmAuditThreads: { req: ListPmAuditThreadsRequest; res: ListPmAuditThreadsResponse };
  listReports: { req: ListReportsRequest; res: ListReportsResponse };
  listUserDirectory: { req: ListUserDirectoryRequest; res: ListUserDirectoryResponse };
  manageCourseLinkedRegistrationStatus: {
    req: ManageCourseLinkedRegistrationStatusRequest;
    res: ManageCourseLinkedRegistrationStatusResponse;
  };
  markPrivateConversationRead: {
    req: MarkPrivateConversationReadRequest;
    res: MarkPrivateConversationReadResponse;
  };
  migrateEduCourseAutoEnrollments: {
    req: MigrateEduCourseAutoEnrollmentsRequest;
    res: MigrateEduCourseAutoEnrollmentsResponse;
  };
  migrateUidFields: { req: MigrateUidFieldsRequest; res: MigrateUidFieldsResponse };
  pmGroupAction: { req: PmGroupActionRequest; res: PmGroupActionResponse };
  reactPrivateMessage: { req: ReactPrivateMessageRequest; res: ReactPrivateMessageResponse };
  recallPrivateMessage: { req: RecallPrivateMessageRequest; res: RecallPrivateMessageResponse };
  recountTeamMembers: { req: RecountTeamMembersRequest; res: RecountTeamMembersResponse };
  recordProfileView: { req: RecordProfileViewRequest; res: RecordProfileViewResponse };
  recordUserLoginIp: { req: RecordUserLoginIpRequest; res: RecordUserLoginIpResponse };
  refreshMyActivityRecords: {
    req: RefreshMyActivityRecordsRequest;
    res: RefreshMyActivityRecordsResponse;
  };
  registerForEduCoursePlan: {
    req: RegisterForEduCoursePlanRequest;
    res: RegisterForEduCoursePlanResponse;
  };
  registerForEvent: { req: RegisterForEventRequest; res: RegisterForEventResponse };
  removeTeamMember: { req: RemoveTeamMemberRequest; res: RemoveTeamMemberResponse };
  repairActivityRecordsManual: {
    req: RepairActivityRecordsManualRequest;
    res: RepairActivityRecordsManualResponse;
  };
  repairCompanionAttendanceRecords: {
    req: RepairCompanionAttendanceRecordsRequest;
    res: RepairCompanionAttendanceRecordsResponse;
  };
  resetReportedProfile: { req: ResetReportedProfileRequest; res: ResetReportedProfileResponse };
  resolveReport: { req: ResolveReportRequest; res: ResolveReportResponse };
  reviewTeamJoin: { req: ReviewTeamJoinRequest; res: ReviewTeamJoinResponse };
  runUidHealthCheck: { req: RunUidHealthCheckRequest; res: RunUidHealthCheckResponse };
  saveEduCourseSelfAttendance: {
    req: SaveEduCourseSelfAttendanceRequest;
    res: SaveEduCourseSelfAttendanceResponse;
  };
  saveEduCourseSelfLeave: { req: SaveEduCourseSelfLeaveRequest; res: SaveEduCourseSelfLeaveResponse };
  saveEduSessionAttendanceChanges: {
    req: SaveEduSessionAttendanceChangesRequest;
    res: SaveEduSessionAttendanceChangesResponse;
  };
  savePermissionConfig: { req: SavePermissionConfigRequest; res: SavePermissionConfigResponse };
  saveRealtimeConfig: { req: SaveRealtimeConfigRequest; res: SaveRealtimeConfigResponse };
  getPushStatus: { req: GetPushStatusRequest; res: GetPushStatusResponse };
  saveSportPrefs: { req: SaveSportPrefsRequest; res: SaveSportPrefsResponse };
  searchPmAuditUsers: { req: SearchPmAuditUsersRequest; res: SearchPmAuditUsersResponse };
  sendPrivateMessage: { req: SendPrivateMessageRequest; res: SendPrivateMessageResponse };
  socialAction: { req: SocialActionRequest; res: SocialActionResponse };
  subgroupInvite: { req: SubgroupInviteRequest; res: SubgroupInviteResponse };
  submitContactMessage: { req: SubmitContactMessageRequest; res: SubmitContactMessageResponse };
  submitReport: { req: SubmitReportRequest; res: SubmitReportResponse };
  syncGroupActionStatus: { req: SyncGroupActionStatusRequest; res: SyncGroupActionStatusResponse };
  syncUserRole: { req: SyncUserRoleRequest; res: SyncUserRoleResponse };
  translateTexts: { req: TranslateTextsRequest; res: TranslateTextsResponse };
  transferUserTeam: { req: TransferUserTeamRequest; res: TransferUserTeamResponse };
  updateCourseLinkedEvent: {
    req: UpdateCourseLinkedEventRequest;
    res: UpdateCourseLinkedEventResponse;
  };
  updateEduCourseSession: {
    req: UpdateEduCourseSessionRequest;
    res: UpdateEduCourseSessionResponse;
  };
  updateMyTeamMatchData: { req: UpdateMyTeamMatchDataRequest; res: UpdateMyTeamMatchDataResponse };
  updatePrivateMessageSettings: {
    req: UpdatePrivateMessageSettingsRequest;
    res: UpdatePrivateMessageSettingsResponse;
  };
  verifyDataSyncPassword: {
    req: VerifyDataSyncPasswordRequest;
    res: VerifyDataSyncPasswordResponse;
  };
  writeAuditLog: { req: WriteAuditLogRequest; res: WriteAuditLogResponse };
}

export type RequestOf<N extends CallableName> = CallableMap[N]['req'];
export type ResponseOf<N extends CallableName> = CallableMap[N]['res'];

// ── CallableError ─────────────────────────────────────

export class CallableError extends Error {
  readonly code: string;
  readonly details: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'CallableError';
    this.code = code;
    this.details = details;
  }
}

/**
 * firebase/functions（0.14.0）的 HTTP 錯誤，message 結尾會多「 [HTTP 狀態碼]」（例如 `PROFILE_INCOMPLETE [400]`），
 * 各功能拿 message 整串比對伺服器代碼就會認不得。只去掉結尾這一段；去掉後是空字串就保留原訊息。
 */
function stripHttpStatusSuffix(message: string): string {
  return message.replace(/ \[\d{3}\]$/, '') || message;
}

function toCallableError(err: unknown): CallableError {
  if (err instanceof CallableError) return err;
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; message?: unknown; details?: unknown };
    const code = typeof e.code === 'string' ? e.code : 'unknown';
    const message =
      typeof e.message === 'string' && e.message.length > 0 ? stripHttpStatusSuffix(e.message) : String(err);
    return new CallableError(code, message, e.details);
  }
  return new CallableError('unknown', String(err));
}

/** 動態 import 結果為空（chunk-reload 守門 preventDefault 後 Vite 回 undefined）時丟出載入失敗標記錯誤。 */
export function requireLoadedModule<T>(mod: T | null | undefined, what: string): T {
  if (mod == null) throw moduleLoadFailedError(what);
  return mod;
}

// ── Mock 註冊表 ───────────────────────────────────────

type AnyMockHandler = (req: unknown) => unknown | Promise<unknown>;
const mocks = new Map<string, AnyMockHandler>();

export type MockHandler<N extends CallableName> = (
  req: RequestOf<N>,
) => ResponseOf<N> | Promise<ResponseOf<N>>;

export function registerMock<N extends CallableName>(name: N, handler: MockHandler<N>): void {
  mocks.set(name, handler as unknown as AnyMockHandler);
}

export function clearMocks(): void {
  mocks.clear();
}

// ── Request recorder ─────────────────────────────────

export interface RecordedCall {
  name: CallableName;
  request: unknown;
  at: number;
}

let _recording = false;
let _buffer: RecordedCall[] = [];

export function startRecording(): void {
  _recording = true;
  _buffer = [];
}

export function stopRecording(): RecordedCall[] {
  _recording = false;
  const out = _buffer;
  _buffer = [];
  return out;
}

function recordCall(name: CallableName, request: unknown): void {
  if (!_recording) return;
  _buffer.push({ name, request, at: Date.now() });
}

// ── 主入口 ───────────────────────────────────────────

function isMockMode(): boolean {
  return import.meta.env.VITE_CALLABLE_MODE === 'mock';
}

const DEFAULT_FUNCTIONS_REGION = 'asia-east1';
const functionsByRegion = new Map<string, Functions>();

async function getFunctionsForRegion(region: string): Promise<Functions> {
  const cached = functionsByRegion.get(region);
  if (cached) return cached;

  const { getFunctions } = await import('firebase/functions');
  const functions = getFunctions(undefined, region);
  functionsByRegion.set(region, functions);
  return functions;
}

/** 呼叫選項；timeout 照 Firebase httpsCallable（毫秒，SDK 預設 70 秒），只給伺服器跑得比預設久的 Callable 用。 */
export interface CallFnOptions {
  readonly timeout?: number;
}

export async function callFn<N extends CallableName>(
  name: N,
  request: RequestOf<N>,
  options?: CallFnOptions,
): Promise<ResponseOf<N>> {
  // ASSUMPTION: 為滿足密碼不落地與 emulator 同路徑，須補此分支，超出原列兩處型別登錄。
  // QA request 不得進 recorder，原始錯誤也不得進 CallableError.details。
  // 審查登入（issueReviewerToken，3b）同樣帶密碼，走同一條（錯誤一律收成同一句，與伺服器「不透露原因」一致）。
  if (name === 'issueQaTestToken' || name === 'issueReviewerToken') {
    const failure = name === 'issueQaTestToken' ? '[auth] QA login failed' : '[auth] reviewer login failed';
    try {
      if (isMockMode()) {
        const handler = mocks.get(name);
        if (!handler) throw new Error(failure);
        const response = await handler(request);
        return response as ResponseOf<N>;
      }

      // firebase.ts 已連接 Functions emulator；沿用 ctx.functions 才不會繞過該連線。
      const [{ httpsCallable }, ctx] = await Promise.all([
        import('firebase/functions'),
        getFirebase(),
      ]);
      const callable = httpsCallable<RequestOf<N>, ResponseOf<N>>(ctx.functions, name);
      const result = await callable(request);
      return result.data;
    } catch {
      throw new Error(failure);
    }
  }

  recordCall(name, request);

  if (isMockMode()) {
    const handler = mocks.get(name);
    if (!handler) {
      throw new Error('[callFn] 未註冊的 mock：' + name);
    }
    try {
      const response = await handler(request);
      return response as ResponseOf<N>;
    } catch (err) {
      throw toCallableError(err);
    }
  }

  // 資料庫與登入指向本機 emulator 時，Callable 不得打到正式環境的 Functions（開發不連正式環境）。
  // 需要時改用 VITE_CALLABLE_MODE=mock，或另外接上 Functions emulator 後再放寬這裡。
  if (shouldUseEmulator()) {
    throw new Error(`[callFn] emulator 模式下禁止呼叫正式環境的 Functions：${name}（請改用 VITE_CALLABLE_MODE=mock）`);
  }

  // 使用次數統計：只記成功／被拒／系統錯誤，不改變結果與錯誤（core/tally.ts）。
  return tallyCall(name, request, async () => {
    const [functionsMod, ctx] = await Promise.all([
      import('firebase/functions'),
      getFirebase(),
    ]);
    // 守門吞掉原錯誤時 Vite 回 undefined：在載入點標成載入失敗，免得解構變成看不出原因的 TypeError（顧問 §3.260）。
    const { httpsCallable } = requireLoadedModule(functionsMod, 'firebase/functions');

    const region = CALLABLES[name].region;
    const functions =
      region === DEFAULT_FUNCTIONS_REGION
        ? ctx.functions
        : await getFunctionsForRegion(region);

    const callable = httpsCallable<RequestOf<N>, ResponseOf<N>>(
      functions,
      name,
      options?.timeout ? { timeout: options.timeout } : undefined,
    );

    try {
      const result = await callable(request);
      return result.data;
    } catch (err) {
      throw toCallableError(err);
    }
  });
}
