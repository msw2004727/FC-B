import { maskAppOnly } from '../data/app-only';
import { AppOnlyDetail } from '../components/AppOnlyDetail';
import type { JSX } from 'preact';
import { lazy, Suspense } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { tally } from '@/core/tally';
import { useLocation } from 'preact-iso';
import type { EventCommentsSectionProps } from '../components/legacy/EventCommentsSection';
import {
  EventDetailHeaderActions,
  canEditDetailActivity,
} from '../components/legacy/EventDetailHeaderActions';
import {
  canCancelOwnActivity,
  canDeleteActivity,
  canManageTeamSplit,
  canViewEventOperationLog,
} from '../data/operate-permissions';
import { DeleteEventConfirmDialog } from '../components/legacy/DeleteEventConfirmDialog';
import {
  DELETE_EVENT_MESSAGES,
  deleteEventViaCallable,
  getDeleteEventErrorMessage,
  waitOverlayReleased,
} from '../data/event-delete';
import {
  getSplitTeams,
  getTeamSplit,
  type TeamBatchAction,
  type TeamRegistration,
} from '../data/team-split';
import {
  TeamSplitPanel,
  TeamSelectUI,
} from '../components/legacy/TeamSplitSection';
import { getEventLimitedTeamIds, loadEventStaffTeamIds } from '../data/team-staff';
import { incrementEventViewCount, mergeViewCount } from '../data/event-view-count';
import type { RegLogRegistration } from '../data/event-reg-log';
import { readAuthHint } from '@/data/auth-hint';
import { getLastKnownAuthUid } from '@/data/auth';
import { readEventsSnapshot } from '../data/events-snapshot-cache';
import { isIosApp } from '@/core/android-app';
import { IosPushPromptSlot, willAskIosPush } from '@/features/ios-push/IosPushSlot';
import { HISTORY_IDX_KEY, isHistoryRoot, normalizeRoutePath, useGoBack, visitedPaths } from '@/core/back-guard';
import { SHOW_FAVORITES } from '@/core/hidden-features';
import { lt, useT } from '@/i18n/i18n';
import { useEventFormT } from '../components/event-form/form-i18n';
import { Toast, toast } from '@/ui/Toast';
import { appAlert, appConfirm } from '@/ui/AppConfirm';
import { useActionRingControl, type ActionRingControl } from '@/ui/action-ring';
import { useViewer, type ViewerView } from '@/features/profile/data/viewer';
import { getCachedUserGender, useUserRoles } from '@/data/user-roles';
import {
  buildCompanionLateCancelNote,
  isLateCancelRegistration,
  isWithinLateCancelWindow,
  lateCancelHint,
  withLateCancelMarked,
} from '../data/late-cancel';
import { loadLateCancelUser, useLateCancelTags } from '../data/use-late-cancel-tags';
import { CALLABLES_DEPLOYED } from '@/data/callables-deployed';
import { settleAttendance } from '../data/attendance-settle';
import { isCourseLinkedLifecycleLocked, resolveOperator } from '../data/event-lifecycle';
import { loadEventAttendance, type EventAttendanceEntry } from '@/features/checkin/data/attendance';
import { loadEventDetail, loadEventRegistrations, type LoadedEventDetail } from '../data/event-detail';
import {
  loadEventDetailThroughSessionCache,
  type SessionDetailCacheEntry,
} from '../data/event-detail-session-cache';
import { markEarlyEventDetailAdopted, readEarlyEventDetail, readEarlyEventPromise } from '../data/early-event-shell';
import { loadViewerRegistrations } from '../data/viewer-registrations';
import { isEventVisibleToUser } from '../data/visibility';
import { precheckSignup, registerForEvent, cancelRegistration, SignupError } from '../data/signup';
import { registerSelection } from '../data/signup-selection';
import { loadSignupCompanions, type SignupCompanion } from '../data/companions';
import { getSignupButtonState, syncIssueButtonState } from '../data/signup-state';
import { missingSignupProfile, pickSignupGate, type SignupProfileGap } from '../data/signup-gate';
import { loadSignupProfile, type SignupProfile } from '../data/signup-profile';
import type { UserProfile } from '@/features/profile/data/profile-model';
import {
  canDetailCompanionSignup,
  createDetailSignupContexts,
  detailCompanionGenderMessage,
} from '../data/signup-context';
import { getEventEarlyBirdCost } from '../data/signup-restrictions';
import { localizeSignupMessage } from '../data/signup-message-i18n';
import { effectiveEventStatus, filterManageableEvents } from '../data/my-activities-model';
import { parseTaipei } from '@/core/taipei-time';
import { drawerOwnActivityManage } from '@/core/drawer-access';
import { getEventParticipantStats, presetCountOf } from '../data/participant-stats';
import { PresetRosterNote } from '../components/legacy/PresetRosterNote';
import { eventStartMs } from '../data/terminal';
import {
  EventDetailPrimaryButton,
  type SignupSettle,
} from '../components/legacy/EventDetailPrimaryButton';
import type { CompanionSelectItem } from '../components/legacy/CompanionSelectModal';
import { useCancelRegistration } from '../components/legacy/use-cancel-registration';
import { OnlinePayButton } from '../components/legacy/OnlinePayButton';
import { getOnlinePaySummary } from '../data/online-pay';
import { operateContextFromViewer } from '../data/event-create-context';
import {
  canOperateEventSite,
  canRemoveConfirmedParticipant,
} from '../data/operate-permissions';
import { managerRemoveRegistration } from '../data/roster-remove';
import {
  actualConfirmedCount,
  count,
  guestConfirmedCount,
  guestEventPeople,
  isActiveRegistration,
  isCompanion,
  registrationId,
  registrationOwner,
  sortRegistrations,
  type DetailEvent,
  type DetailRegistration,
} from '../data/detail-model';
import {
  buildConfirmedRoster,
  type ConfirmedRosterPerson,
} from '../data/attendance-roster-model';
import { AttendanceRosterTable } from '../components/AttendanceRosterTable';
import { useRosterNoShow } from '../components/useRosterNoShow';
import { NO_SHOW_FEATURE_ENABLED } from '../data/noshow-roster';
import { UnregRosterTable, buildUnregPeopleList } from '../components/UnregRosterTable';
import { useAttendanceInstantSave } from '../components/useAttendanceInstantSave';
import { useRosterStatusActions } from '../components/useRosterStatusActions';
import { WaitlistRosterTable } from '../components/WaitlistRosterTable';
import {
  DetailAttendanceLoading,
  DetailAttendanceSummary,
} from '../components/legacy/DetailAttendanceSummary';
import { GuestRosterSections } from '../components/legacy/GuestRosterSections';
import {
  EventDetailCover,
  EventDetailInfoSection,
  type LegacyDetailEvent,
} from '../components/legacy/EventDetailMainView';
import {
  EventDetailLoadingShell,
  EventDetailMissing,
  EventDetailToolbarActions,
} from '../components/legacy/EventDetailLoadingShell';
import type { RegistrationDoc } from '../data/types';
import { useTeamReservation, type ReservationSuccess } from '../components/legacy/use-team-reservation';
import { canReleaseOtherTeamReservation } from '../data/team-reservation';
import { HostTeamReservationList } from '../components/legacy/HostTeamReservationList';
import { applyReservationPromotions } from '../components/legacy/team-reservation-sync';
import '../legacy/activity.css';
import '../legacy/tournament-td-img-placeholder.css';
import { EventFormPostSaveBoundary } from '../components/event-form/use-event-form-post-save';

// 照 A _renderDetailCommentsLoadFailure，chunk 失敗只影響留言區。
const EventCommentsSection = lazy(() =>
  import('../components/legacy/EventCommentsSection')
    .catch(() => ({ default: EventCommentsChunkRetry })),
);

function EventCommentsChunkRetry(props: EventCommentsSectionProps): JSX.Element {
  const ft = useEventFormT();
  const [Loaded, setLoaded] = useState<
    typeof import('../components/legacy/EventCommentsSection').default | null
  >(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  const pending = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  if (Loaded) return <Loaded {...props} />;
  return (
    <div class="detail-section event-comments-section">
      <div class="detail-section-title">{ft('detail.comments.title')}</div>
      <div class="event-comments-empty event-comments-load-state">
        <div class="event-comments-load-title">
          {loading ? ft('detail.comments.reloading') : ft('detail.comments.failedTitle')}
        </div>
        <div class="event-comments-load-note">
          {ft('detail.comments.failedNote')}
        </div>
        <div class="event-comments-load-actions">
          <button
            type="button"
            class="event-comment-retry-btn"
            disabled={loading}
            onClick={() => {
              if (pending.current) return;
              pending.current = true;
              setLoading(true);
              import('../components/legacy/EventCommentsSection').then(
                (module) => {
                  if (alive.current) setLoaded(() => module.default);
                },
                () => {
                  if (alive.current) setLoading(false);
                },
              ).catch(() => {
                if (alive.current) setLoading(false);
              }).finally(() => { pending.current = false; });
            }}
          >
            {ft('detail.comments.retry')}
          </button>
        </div>
      </div>
    </div>
  );
}

// 照 A 編輯與 Log 入口；穩定 lazy 型別，只在開啟時下載。
const DetailEventFormModal = lazy(() => import('../components/EventFormModal')
  .then(module => ({ default: module.EventFormModal })));
const DetailEventRegLogModal = lazy(() => import('../components/legacy/EventRegLogModal')
  .then(module => ({ default: module.EventRegLogModal })));

interface Snapshot {
  event: DetailEvent;
  eventDocId: string;
  viewerRegistrations: RegistrationDoc[];
  registrations: DetailRegistration[];
  attendanceRecords: EventAttendanceEntry[];
  /** 簽到紀錄真的讀到過。false 時 attendanceRecords 的空陣列是「不知道」，不可編輯、不可結算（會軟刪除既有簽到）。 */
  attendanceLoaded: boolean;
}

type AttendanceState = Pick<Snapshot, 'attendanceRecords' | 'attendanceLoaded'>;
const NO_ATTENDANCE: AttendanceState = { attendanceRecords: [], attendanceLoaded: false };

/** 讀取失敗回 null（＝沿用快照原本的紀錄與載入狀態），不得換成空陣列。 */
async function readAttendance(eventDocId: string): Promise<AttendanceState | null> {
  try {
    return { attendanceRecords: await loadEventAttendance(eventDocId), attendanceLoaded: true };
  } catch {
    return null;
  }
}

interface Notice {
  key: string;
  params?: Record<string, string | number>;
  serial: number;
}

// 與 publishTeamRows 同一套對應：缺 _docId 的列不參與；teamKey 空值寫成 null。
function teamKeysByDoc(rows: readonly TeamRegistration[]): Map<string, string | null> {
  const teamByDoc = new Map<string, string | null>();
  for (const row of rows) {
    if (!row._docId) continue;
    teamByDoc.set(row._docId, row.teamKey ?? null);
  }
  return teamByDoc;
}

function applyTeamKeyMap<T extends { _docId?: string }>(
  registrations: readonly T[],
  teamByDoc: ReadonlyMap<string, string | null>,
): T[] {
  let changed = false;
  const next = registrations.map(reg => {
    if (!reg._docId || !teamByDoc.has(reg._docId)) return reg;
    const teamKey = teamByDoc.get(reg._docId) ?? null;
    if ((reg as TeamRegistration).teamKey === teamKey) return reg;
    changed = true;
    return { ...reg, teamKey } as T;
  });
  return changed ? next : registrations as T[];
}

const DetailCompanionSelectModal = lazy(() =>
  import('../components/legacy/CompanionSelectModal')
    .then(module => ({ default: module.CompanionSelectModal })));
// 線上支付預留彈窗（站長 12-02）：按下入口鈕才下載。
const DetailOnlinePayModal = lazy(() =>
  import('../components/legacy/OnlinePayModal')
    .then(module => ({ default: module.OnlinePayModal })));
const DetailLineNotifyPrompt = lazy(() =>
  import('../components/legacy/LineNotifyPrompt')
    .then(module => ({ default: module.LineNotifyPrompt })));

let nextSignupGeneration = 0;
// 報名鈕就緒鎖的等待上限（顧問 §3.268 條件 2：不得永久鎖住，逾時放行交給伺服器裁定）。
// 登入還原本身在 viewer.ts 有 10 秒上限，這裡多留 2 秒當保險。
const SIGNUP_AUTH_WAIT_MS = 12_000;
const SIGNUP_PROFILE_WAIT_MS = 8_000;

type ProfileEditors = typeof import('@/features/profile/ui/editors');

/**
 * 錯誤提示裡的「代碼」：只顯示伺服器原因碼（大寫底線）或傳輸類別（小寫連字號），
 * 伺服器自由文字一律顯示 unknown（與 signup.ts 通用失敗上報同一口徑：自由文字不外露）。
 */
function displayErrorCode(error: SignupError): string {
  const original = String(error.originalCode || '');
  if (/^[A-Z][A-Z0-9_]{1,39}$/.test(original)) return original;
  const transport = String(error.code || '').replace(/^functions\//, '');
  return /^[a-z][a-z-]{1,29}$/.test(transport) ? transport : 'unknown';
}
export const _displayErrorCodeForTest = displayErrorCode;
type RosterPhase = 'idle' | 'loading' | 'ready' | 'error';
// T-074：展開與讀取共用一份狀態；已展開不可能仍是 idle。
type RosterState =
  | { expanded: false; phase: RosterPhase }
  | { expanded: true; phase: Exclude<RosterPhase, 'idle'> };

const UNAVAILABLE_MSG = '此功能尚未開放，請先使用舊版';
const FLIP_MIN_MS = 750;
const FLIP_MAX_MS = 15_000;
// 報名逾時後補查本人本場報名的時間點（從逾時起算）；只查、不重送。
const LATE_SIGNUP_CHECK_MS = [5_000, 15_000, 30_000];

function findOwnSignup<T extends DetailRegistration>(rows: readonly T[], eventId: string, uid: string): T | undefined {
  return rows.find(reg => reg.eventId === eventId && isActiveRegistration(reg)
    && !isCompanion(reg) && registrationOwner(reg) === uid);
}

/**
 * 照舊版 A `event-detail.js#_canManageDetailAttendanceRecords`（第 129～134 行）。
 */
function canManageDetailAttendanceRecords(
  viewer: ViewerView,
  event: DetailEvent | null | undefined,
): boolean {
  if (!event) return false;
  return canOperateEventSite(operateContextFromViewer(viewer), event) === true;
}

/**
 * 照舊版 A `event-detail.js#_canViewDetailAttendanceRecordDetails`（第 136～140 行）。
 */
function canViewDetailAttendanceRecordDetails(
  viewer: ViewerView,
  event: DetailEvent | null | undefined,
): boolean {
  if (canManageDetailAttendanceRecords(viewer, event)) return true;
  return (
    viewer.hasPermission('activity.view_noshow')
    || viewer.hasPermission('admin.repair.no_show_adjust')
  );
}

/**
 * 登入線索為真、uid 還沒到、黑名單非空：先不拿早取文件畫首屏。
 * 沒有 uid 時可見性會放行；外殼同一條也先不畫標題。改走原本的 SDK 讀取，不永久停住。
 */
function earlyAuthWithheld(event: { blockedUids?: unknown }, uid: string | null): boolean {
  if (uid || !readAuthHint()) return false;
  const blocked = event.blockedUids;
  return Array.isArray(blocked) && blocked.length > 0;
}

/** 列表快取先畫後，伺服器活動文件與本場報名最多等這麼久；逾時走 historyFailed 的重試，按鈕不放開。 */
export const PROVISIONAL_DETAIL_TIMEOUT_MS = 8_000;

/**
 * 回訪時先用列表快取畫詳情（只顯示，顧問 §3.230）：同帳號且在有效期內的列表快取有這場、有 docId、
 * 通過可見性（無報名證據）且不涉黑名單才用。報名、取消、管理一律等伺服器資料到齊；不拿快取決定任何寫入。
 * 取代：原本每次進詳情都停在載入外殼，等 getDoc 經伺服器確認（Firestore 閒置 60 秒關連線後要重新握手）。
 */
function readCachedDetail(
  publicId: string,
  viewer: ReturnType<typeof useViewer>,
): LoadedEventDetail | null {
  const uid = viewer.uid ?? null;
  if (getLastKnownAuthUid() !== uid) return null;
  const cached = readEventsSnapshot(uid)?.find((event) => event.id === publicId);
  const docId = cached?._docId;
  if (!cached || typeof docId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(docId)) return null;
  if (earlyAuthWithheld(cached, uid)) return null;
  if (uid && Array.isArray(cached.blockedUids) && cached.blockedUids.includes(uid)) return null;
  if (!isEventVisibleToUser(cached, viewer, [])) return null;
  return { event: cached, eventDocId: docId };
}

/**
 * 封面快速鈕（站長 11-24）：已結束／已取消是刪除，其餘是取消活動。條件與「我的活動」相同三層：
 * 進得了頁（drawerOwnActivityManage）→ 清單看得到（filterManageableEvents：edit_all 或 owner／delegate、私密可見）
 * → 卡片按鈕（effectiveEventStatus 分流、canDeleteActivity／canCancelOwnActivity）。課程連結活動一律不顯示。
 * nowMs 用頁面的 now，畫面上的按鈕與點擊時重算的結果才會一致。
 */
function quickActionOf(
  viewer: ViewerView,
  event: LegacyDetailEvent | null | undefined,
  nowMs: number,
): 'delete' | 'cancel' | null {
  if (!event || isCourseLinkedLifecycleLocked(event)) return null;
  const context = operateContextFromViewer(viewer);
  const status = effectiveEventStatus(event, nowMs);
  const kind = status === 'ended' || status === 'cancelled'
    ? (canDeleteActivity(context, event) ? 'delete' : null)
    : (canCancelOwnActivity(context, event) ? 'cancel' : null);
  // 三層都要成立；先算按鈕權限，沒有就不必再算頁面入口與清單過濾。
  if (!kind || !drawerOwnActivityManage(viewer) || filterManageableEvents([event], viewer).length === 0) return null;
  return kind;
}

export default function EventDetailPage({ id }: { id?: string }): JSX.Element {
  const location = useLocation();
  const routeId = id ?? location.path.split('/')[2] ?? '';
  const viewer = useViewer();
  // 快取活在 session 外面。訪客 → 第一次登入不重掛；換帳號或登出才清。頁面卸載就丟。
  const detailCache = useRef(new Map<string, SessionDetailCacheEntry<LoadedEventDetail>>());
  // 換活動就清：preact-iso 同一路由元件不重掛，A → B → 返回 A 不能拿 A 的舊讀取（Opus 終審 P2-2）。
  const cacheRouteId = useRef(routeId);
  if (cacheRouteId.current !== routeId) {
    detailCache.current.clear();
    cacheRouteId.current = routeId;
  }
  // 只有「訪客 → 登入」（登入確認那一次）沿用；換帳號或登出都重讀，保留帳號隔離。
  const cacheUid = useRef(viewer.uid ?? null);
  if (cacheUid.current !== (viewer.uid ?? null)) {
    if (cacheUid.current !== null) detailCache.current.clear();
    cacheUid.current = viewer.uid ?? null;
  }

  // 換活動才重掛。訪客 → 第一次登入不重掛；換帳號或登出由上面清快取，session effect 整頁重讀（L-43）。
  return (
    <EventDetailSession
      key={routeId}
      publicId={routeId}
      viewer={viewer}
      detailCache={detailCache.current}
    />
  );
}

function EventDetailSession({
  publicId,
  viewer,
  detailCache,
}: {
  publicId: string;
  viewer: ReturnType<typeof useViewer>;
  detailCache: Map<string, SessionDetailCacheEntry<LoadedEventDetail>>;
}): JSX.Element {
  const t = useT();
  const ft = useEventFormT();
  const location = useLocation();
  // M-045：共用返回（前面有本站頁就退回，否則回活動列表）。
  const goBack = useGoBack('/activities');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  // 畫面上的快照來自列表快取、伺服器資料還沒到齊（只顯示）。provisionalUid 記先畫時的帳號，換帳號這一幀就改畫載入外殼。
  // 注意：先畫期間 phase 已是 'ready'。新增只看 phase／snapshot 的 effect 或 handler 時，必須同時看 visible（先畫時為 false）或 rosterAutoHold。
  const [provisional, setProvisional] = useState(false);
  const provisionalUid = useRef<string | null>(null);
  const [rosterState, setRosterState] = useState<RosterState>({ expanded: false, phase: 'idle' });
  const { phase: rosterPhase, expanded: rosterExpanded } = rosterState;
  function setRosterPhase(update: RosterPhase | ((phase: RosterPhase) => RosterPhase)): void {
    setRosterState(current => {
      const phase = typeof update === 'function' ? update(current.phase) : update;
      return phase === 'idle' ? { expanded: false, phase } : { ...current, phase };
    });
  }
  const [historyFailed, setHistoryFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [companions, setCompanions] = useState<SignupCompanion[]>([]);
  const [companionOpen, setCompanionOpen] = useState(false);
  const [companionBusy, setCompanionBusy] = useState(false);
  const [onlinePayOpen, setOnlinePayOpen] = useState(false);
  const [signupProfile, setSignupProfile] = useState<SignupProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(Boolean(viewer.uid));
  const [authWaitExpired, setAuthWaitExpired] = useState(false);
  // 「完善個人資料」彈窗（現有元件，動態載入）；存好後留在本活動頁。
  const [profileEditor, setProfileEditor] = useState<{
    uid: string;
    profile: UserProfile;
    needs: readonly SignupProfileGap[];
    editors: ProfileEditors;
  } | null>(null);
  const profileEditorOpening = useRef(false);
  const [settle, setSettle] = useState<SignupSettle>({ serial: 0, pending: false });
  // 主按鈕自己的動作進行中（進度環只跟這個走；幫夥伴報名等其他忙碌不變形）。
  const [primaryBusy, setPrimaryBusy] = useState(false);
  const [teamDoneSerial, setTeamDoneSerial] = useState(0);
  const [linePromptOpen, setLinePromptOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [rosterEditing, setRosterEditing] = useState(false);
  const [rosterSubmitting, setRosterSubmitting] = useState(false);
  // 幫夥伴報名「確認」與名單「完成」的進度環（只在真正送出時轉、成功才打勾）。
  const companionRing = useActionRingControl();
  const rosterRing = useActionRingControl();
  const [selectedTeamKey, setSelectedTeamKey] = useState<string | null>(null);
  const [teamRegistrations, setTeamRegistrations] = useState<TeamRegistration[] | null>(null);
  const teamRowsRef = useRef<TeamRegistration[] | null>(null);
  const teamLoadRef = useRef<Promise<TeamRegistration[]> | null>(null);
  const teamLoadSequence = useRef(0);
  const teamBatchPending = useRef(false);
  // 站長 12-14：分隊寫入中批次鈕停用（整批顯示「處理中」）；鎖仍以 teamBatchPending 為準，這個 state 只管畫面。
  const [teamBusyAction, setTeamBusyAction] = useState<TeamBatchAction | 'pick' | null>(null);
  const alive = useRef(true);
  const sequence = useRef(0);
  const rosterSequence = useRef(0);
  const attendanceReloadSeq = useRef(0);
  // T-088：出席重讀「真正寫入快照」時才加一；讀取失敗或被較新重讀作廢時不加，晚到的整包讀取才不會誤丟新資料。
  const attendanceCommitSeq = useRef(0);
  // T-088：publishTeamRows 每次加一。讀取開始時記下，提交時若已變就重套 teamKey。
  const teamPublishSeq = useRef(0);
  const rosterPending = useRef(false);
  // 每個活動只自動展開一次；載入 effect 在交出新快照前會重置。不寫入持久化。
  const rosterAutoOpened = useRef(false);
  const rosterAutoHold = useRef(true);
  // T-086a：背景名單重讀的序號（0＝無）；完成時以 tick 觸發自動展開 effect 重新判斷。
  const backgroundRefreshSeq = useRef(0);
  const [backgroundRefreshTick, setBackgroundRefreshTick] = useState(0);
  const operation = useRef(false);
  const noticeSequence = useRef(0);
  const currentViewer = useRef(viewer);
  currentViewer.current = viewer;
  const profileRef = useRef(signupProfile);
  profileRef.current = signupProfile;
  const companionsRef = useRef(companions);
  companionsRef.current = companions;
  const profileSequence = useRef(0);
  const flipSequence = useRef(0);
  const flipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ringStartedAt = useRef(0);
  const lineAbort = useRef<AbortController | null>(null);
  const generation = useRef(0);
  if (!generation.current) generation.current = ++nextSignupGeneration;
  // undefined＝還沒交出過畫面；null＝以訪客交出。換帳號比對這個，不靠整頁重掛。
  const paintedUid = useRef<string | null | undefined>(undefined);
  const keepForUid = useRef<string | null>(null);
  const snapshotNow = useRef(snapshot);
  snapshotNow.current = snapshot;
  const phaseNow = useRef(phase);
  phaseNow.current = phase;
  const rosterPhaseNow = useRef(rosterPhase);
  rosterPhaseNow.current = rosterPhase;
  // 逾時補查：序號一變，還沒跑的計時器與讀到一半的結果全部作廢。
  const lateSignupSeq = useRef(0);
  const lateSignupTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const signupContexts = useRef<ReturnType<typeof createDetailSignupContexts> | null>(null);
  if (!signupContexts.current) {
    signupContexts.current = createDetailSignupContexts({
      getViewer: () => alive.current ? currentViewer.current : null,
      generation: generation.current,
      getProfile: () => profileRef.current,
      getCompanionGender: id => companionsRef.current.find(item => item.id === id)?.gender,
      getEventDocId: id => snapshotNow.current?.event.id === id ? snapshotNow.current.eventDocId : undefined,
    });
  }
  const contexts = signupContexts.current;

  useEffect(() => {
    const request = ++profileSequence.current;
    const uid = viewer.uid;
    setProfileLoading(Boolean(uid));
    setSignupProfile(null);
    profileRef.current = null;
    if (!uid) return;
    // 逾時放行：按鈕不再等，交給伺服器裁定；晚到的結果照樣套用（顧問 §3.268 條件 2）。
    const waitTimer = setTimeout(() => {
      if (alive.current && request === profileSequence.current) setProfileLoading(false);
    }, SIGNUP_PROFILE_WAIT_MS);
    loadSignupProfile(uid).then(
      value => {
        if (!alive.current || request !== profileSequence.current) return;
        profileRef.current = value;
        setSignupProfile(value);
      },
      () => {
        if (!alive.current || request !== profileSequence.current) return;
        profileRef.current = null;
        setSignupProfile(null);
      },
    ).finally(() => {
      clearTimeout(waitTimer);
      if (alive.current && request === profileSequence.current) setProfileLoading(false);
    });
    return () => {
      clearTimeout(waitTimer);
      profileSequence.current += 1;
    };
  }, [viewer.uid]);

  // 登入還原中鎖「LINE 登入中…」，逾時後當作已判定（訪客按鈕可按、走登入）。
  useEffect(() => {
    setAuthWaitExpired(false);
    if (viewer.authPending !== true) return;
    const timer = setTimeout(() => setAuthWaitExpired(true), SIGNUP_AUTH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [viewer.authPending]);

  // 打開「完善個人資料」彈窗（與個人頁同一個 FirstLoginEditor），帶著這次缺的項目。
  // rejected：送出後被擋下。先重讀活動與本人資料再判斷；重讀後看不出缺哪欄回 'unclear'，不開彈窗，免得填完又重來。
  // expectedUid：送出當下的 uid；送出途中換了帳號就不替新帳號開彈窗（Opus 終審 P3／後續卡 2）。
  async function openProfileEditor(
    { includesSelf = true, rejected = false, expectedUid }: {
      includesSelf?: boolean; rejected?: boolean; expectedUid?: string | null;
    } = {},
  ): Promise<'opened' | 'unclear' | 'skipped'> {
    const uid = currentViewer.current.uid;
    if (expectedUid !== undefined && expectedUid !== uid) return 'skipped';
    if (!uid || profileEditorOpening.current || !alive.current) return 'skipped';
    profileEditorOpening.current = true;
    try {
      const [editors, model] = await Promise.all([
        import('@/features/profile/ui/editors'),
        import('@/features/profile/data/profile-model'),
      ]);
      if (!editors?.FirstLoginEditor || !model?.loadUserProfile) throw new Error('profile editor not loaded');
      // 等待上限同報名鈕；讀不到或逾時就用手上的欄位開表單，不讓「請先完善資料」按了沒反應（Grok 初審 P3）。
      let waitTimer: ReturnType<typeof setTimeout> | undefined;
      const [loaded, freshEvent] = await Promise.race([
        Promise.all([
          model.loadUserProfile(uid).catch(() => null),
          rejected
            ? contexts.cancel.load(snapshotNow.current?.event.id ?? publicId).then(value => value.event, () => null)
            : null,
        ]),
        new Promise<[null, null]>((resolve) => {
          waitTimer = setTimeout(() => resolve([null, null]), SIGNUP_PROFILE_WAIT_MS);
        }),
      ]).finally(() => clearTimeout(waitTimer));
      if (!alive.current || currentViewer.current.uid !== uid) return 'skipped';
      const known = profileRef.current;
      const needs = rejected && !(loaded && freshEvent)
        ? []
        : missingSignupProfile(loaded ?? known?.gate, freshEvent ?? snapshotNow.current?.event, includesSelf);
      // 剛讀到的比手上的新：一併更新按鈕（例如別的裝置剛填好）。
      if (loaded) adoptSignupGate(pickSignupGate(loaded));
      if (!needs.length) return 'unclear';
      setProfileEditor({
        uid,
        profile: loaded ?? {
          ...known?.gate,
          uid,
          name: '',
          displayName: currentViewer.current.displayName ?? '',
          _docId: uid,
          lastActive: null,
        },
        needs,
        editors,
      });
      return 'opened';
    } catch {
      if (alive.current) toast.show({ message: lt('完善資料畫面載入失敗，請重新整理後再試') });
      return 'skipped';
    } finally {
      profileEditorOpening.current = false;
    }
  }

  /** 送出後（或送出前檢查）因資料不足被擋下：開彈窗並提示；看不出缺什麼就請使用者重新整理。 */
  async function profileRejected(uid: string | null, includesSelf: boolean, remind: () => void): Promise<void> {
    const outcome = await openProfileEditor({ includesSelf, rejected: true, expectedUid: uid });
    if (outcome === 'opened') remind();
    else if (outcome === 'unclear') toast.show({ message: ft('detail.signupErr.profileRecheck') });
  }

  /** 把剛讀到或剛存好的欄位併進手上的報名資料。 */
  function adoptSignupGate(data: Record<string, unknown>): void {
    const base = profileRef.current ?? { gender: '', birthday: '', exp: 0, lineNotifyBound: false };
    const gate = pickSignupGate({ ...base.gate, ...data });
    const next: SignupProfile = {
      ...base,
      gender: typeof gate.gender === 'string' ? gate.gender : '',
      birthday: typeof gate.birthday === 'string' ? gate.birthday : '',
      gate,
    };
    profileRef.current = next;
    setSignupProfile(next);
  }

  function afterProfileSaved(uid: string, patch: Record<string, unknown>): void {
    if (!alive.current || currentViewer.current.uid !== uid) return;
    adoptSignupGate(patch);
    // 存檔會讓初次載入的序號失效，它的逾時／finally 就不會再清載入旗標：這裡直接結束載入（Grok 初審 P2）。
    setProfileLoading(false);
    // 背景重讀一次對齊伺服器資料；失敗保留上面的值，送出時由伺服器裁定。
    const request = ++profileSequence.current;
    loadSignupProfile(uid).then(value => {
      if (!alive.current || request !== profileSequence.current) return;
      profileRef.current = value;
      setSignupProfile(value);
    }, () => {});
  }

  useEffect(() => {
    alive.current = true;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      alive.current = false;
      stopLateSignupCheck();
      sequence.current += 1;
      rosterSequence.current += 1;
      profileSequence.current += 1;
      if (flipTimer.current !== null) clearTimeout(flipTimer.current);
      lineAbort.current?.abort();
      window.clearInterval(timer);
    };
  }, []);

  function show(key: string, params?: Record<string, string | number>): void {
    if (alive.current) setNotice({ key, params, serial: ++noticeSequence.current });
  }

  function handleUnavailable(e?: MouseEvent): void {
    if (e) e.stopPropagation();
    // 下一批補：瀏覽次數、重新整理、報名紀錄、公開切換、分享、行事曆、留言、收藏、聯繫主辦
    toast.show({ message: UNAVAILABLE_MSG });
  }

  /**
   * 落到通用「報名／取消失敗」時改成看得懂的提示（站長 11-18）：網路不穩、登入過期分開講，
   * 其餘附錯誤代碼方便回報。只改顯示，不改送出、重試與上報（上報在 signup.ts）。
   */
  function genericFailureNotice(
    error: unknown,
  ): { key: string; params?: Record<string, string> } | null {
    if (!(error instanceof SignupError)) return null;
    const scope = error.messageKey === 'event.signup.error.unknown' ? 'signup'
      : error.messageKey === 'event.cancel.error.unknown' ? 'cancel' : null;
    if (!scope) return null;
    const code = String(error.code || '').replace(/^functions\//, '');
    if (code === 'unavailable' || code === 'deadline-exceeded'
      || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return { key: `events.${scope}.error.network` };
    }
    if (code === 'unauthenticated') return { key: 'events.signup.error.loginExpired' };
    return { key: `events.${scope}.error.unknown`, params: { code: displayErrorCode(error) } };
  }

  function errorKey(error: unknown, fallback: string): string {
    if (!(error instanceof SignupError)) return fallback;
    return error.messageKey.startsWith('event.')
      ? `events.${error.messageKey.slice('event.'.length)}`
      : error.messageKey;
  }

  useEffect(() => {
    const request = ++sequence.current;
    stopLateSignupCheck();
    rosterSequence.current += 1;
    rosterPending.current = false;
    rosterAutoHold.current = true;
    let disposed = false;
    const current = (): boolean =>
      !disposed && alive.current && request === sequence.current;

    const uid = viewer.uid ?? null;
    const painted = snapshotNow.current;
    // 訪客已畫出、第一次 uid 到位：不把 phase 打回載入中，只補本場報名。換帳號或尚未畫出則整頁重讀。
    const keep =
      paintedUid.current === null
      && uid !== null
      && phaseNow.current === 'ready'
      && painted !== null
      && (painted.event.id ?? publicId) === publicId
      && (keepForUid.current === null || keepForUid.current === uid);

    if (!keep) {
      paintedUid.current = undefined;
      keepForUid.current = null;
      setPhase('loading');
      setProvisional(false);
      provisionalUid.current = null;
      setRosterState({ expanded: false, phase: 'idle' });
      setHistoryFailed(false);
      setSnapshot(null);
    } else {
      keepForUid.current = uid;
      setRosterState({ expanded: false, phase: 'idle' });
      rosterAutoOpened.current = false;
      setHistoryFailed(false);
    }

    async function loadKept(paintedSnapshot: Snapshot, nextUid: string): Promise<void> {
      let history: RegistrationDoc[] = [];
      let failedHistory = false;
      try {
        history = await loadViewerRegistrations(nextUid, paintedSnapshot.eventDocId);
      } catch {
        failedHistory = true;
      }
      if (!current()) return;
      paintedUid.current = nextUid;
      keepForUid.current = null;
      if (!isEventVisibleToUser(paintedSnapshot.event, currentViewer.current, history)) {
        setSnapshot(null);
        setPhase('missing');
        return;
      }
      setSnapshot((prev) => (prev ? { ...prev, viewerRegistrations: history } : prev));
      setHistoryFailed(failedHistory);
      rosterAutoOpened.current = false;
      rosterAutoHold.current = false;
    }

    // 列表快取先畫的那份；伺服器結果出來（成功、找不到、不可見、失敗）一律收掉，不留快取內容。
    let cached: LoadedEventDetail | null = null;
    let provisionalTimer: ReturnType<typeof setTimeout> | null = null;
    function endProvisional(): void {
      if (provisionalTimer !== null) clearTimeout(provisionalTimer);
      provisionalTimer = null;
      if (!cached) return;
      cached = null;
      provisionalUid.current = null;
      setProvisional(false);
      setSnapshot(null);
    }

    async function load(): Promise<void> {
      if (keep && painted && uid) {
        await loadKept(painted, uid);
        return;
      }

      if (!/^[A-Za-z0-9_-]{1,120}$/.test(publicId)) {
        if (current()) {
          paintedUid.current = uid;
          setPhase('missing');
        }
        return;
      }

      // 本場報名與活動文件並行：只在先畫時已知 docId 才提早讀；docId 相同就共用這一次。
      // 例外（Opus 終審 P3-1，接受）：伺服器回活動已不存在，或 docId 與快取不同時，會比原本多讀一次本場報名。
      let historyTask: Promise<RegistrationDoc[]> | null = null;
      let historyDocId = '';
      if (reload === 0) cached = readCachedDetail(publicId, currentViewer.current);
      if (cached) {
        provisionalUid.current = uid;
        setSnapshot({
          event: { ...cached.event, id: cached.event.id ?? publicId },
          eventDocId: cached.eventDocId,
          viewerRegistrations: [],
          registrations: [],
          ...NO_ATTENDANCE,
        });
        setProvisional(true);
        setPhase('ready');
        if (uid) {
          historyDocId = cached.eventDocId;
          historyTask = loadViewerRegistrations(uid, historyDocId);
          historyTask.catch(() => undefined);
        }
        // 逾時只標成同步失敗（出現既有的重試），快照仍是先畫的那份、按鈕不放開；晚到的結果照常收尾。
        provisionalTimer = setTimeout(() => {
          provisionalTimer = null;
          if (current()) setHistoryFailed(true);
        }, PROVISIONAL_DETAIL_TIMEOUT_MS);
      }

      let detail: LoadedEventDetail | null = null;
      try {
        // 沒有提早 Promise 時同步開 SDK，不先空等一個微任務。
        if (reload === 0 && readEarlyEventPromise()) {
          const early = await readEarlyEventDetail(publicId);
          if (!current()) return;
          if (early && !earlyAuthWithheld(early.event, uid)) {
            markEarlyEventDetailAdopted();
            detail = early;
            if (!detailCache.has(publicId)) {
              detailCache.set(publicId, { at: Date.now(), promise: Promise.resolve(early) });
            }
          }
        }
        if (!detail) {
          detail = await loadEventDetailThroughSessionCache(
            detailCache, publicId, reload, loadEventDetail,
          );
        }
      } catch {
        if (current()) {
          endProvisional();
          setPhase('error');
        }
        return;
      }
      if (!current()) return;
      if (!detail) {
        endProvisional();
        paintedUid.current = uid;
        setPhase('missing');
        return;
      }

      let history: RegistrationDoc[] = [];
      let failedHistory = false;
      if (uid) {
        try {
          history = await (historyTask && historyDocId === detail.eventDocId
            ? historyTask
            : loadViewerRegistrations(uid, detail.eventDocId));
        } catch {
          failedHistory = true;
        }
        if (!current()) return;
      }

      if (!isEventVisibleToUser(detail.event, currentViewer.current, history)) {
        endProvisional();
        paintedUid.current = uid;
        setPhase('missing');
        return;
      }
      endProvisional();

      const next: Snapshot = {
        event: { ...detail.event, id: detail.event.id ?? publicId },
        eventDocId: detail.eventDocId,
        viewerRegistrations: history,
        registrations: [],
        ...NO_ATTENDANCE,
      };
      setSnapshot(next);
      setHistoryFailed(failedHistory);
      rosterAutoOpened.current = false;
      rosterAutoHold.current = false;
      setPhase('ready');
      paintedUid.current = uid;

      if (!uid) {
        setRosterPhase('ready');
      }
    }

    load().catch(() => {
      if (!current()) return;
      if (keep) {
        paintedUid.current = uid;
        keepForUid.current = null;
        setHistoryFailed(true);
        return;
      }
      endProvisional();
      setPhase('error');
    });
    return () => {
      disposed = true;
      if (provisionalTimer !== null) clearTimeout(provisionalTimer);
    };
  }, [publicId, viewer.uid, reload, detailCache]);

  async function fetchRosterForSnapshot(current: Snapshot, expand = false): Promise<void> {
    // 讀取與展開在同一入口准入；被重讀鎖擋下時不改 UI 狀態。
    if (
      !alive.current
      || !currentViewer.current.uid
      || reservation.isPending()
      || operation.current
      || refreshFailed
      || !isEventVisibleToUser(current.event, currentViewer.current, current.viewerRegistrations)
    ) {
      return;
    }
    const canViewDetails = canViewDetailAttendanceRecordDetails(
      currentViewer.current,
      current.event,
    );
    // 該看得到簽到紀錄卻還沒讀到（預讀失敗、權限晚到）：不算完整，展開時再讀一次。
    const complete = rosterPhase === 'ready' && (!canViewDetails || current.attendanceLoaded);
    if (expand && (complete || rosterPending.current)) {
      // 已有完整資料直接顯示；預讀仍在進行則接手同一個 Promise。
      setRosterState({ expanded: true, phase: complete ? 'ready' : 'loading' });
      return;
    }
    if (rosterPending.current) return;
    rosterPending.current = true;
    const request = ++rosterSequence.current;
    const attendanceSeq = attendanceCommitSeq.current;
    const teamSeq = teamPublishSeq.current;
    setRosterState(previous => ({ expanded: expand || previous.expanded, phase: 'loading' }));
    try {
      const [registrations, attendance] = await Promise.all([
        loadEventRegistrations(current.eventDocId),
        canViewDetails ? readAttendance(current.eventDocId) : NO_ATTENDANCE,
      ]);
      if (!alive.current || request !== rosterSequence.current) return;
      setSnapshot((previous) => {
        if (!previous) return null;
        return adoptLoadedSnapshot(
          previous, { ...previous, registrations }, attendance, attendanceSeq, teamSeq,
        );
      });
      setRosterPhase('ready');
    } catch {
      if (alive.current && request === rosterSequence.current) {
        setRosterPhase('error');
      }
    } finally {
      rosterPending.current = false;
    }
  }

  function handleOpenDetailAttendanceRecords(): void {
    const current = snapshot;
    if (!current || !currentViewer.current.uid) return;
    fetchRosterForSnapshot(current, true).catch(() => {});
  }

  function prefetchDetailAttendanceRecords(): void {
    const current = snapshot;
    if (!current || !currentViewer.current.uid) return;
    if (rosterPhase === 'ready' || rosterPending.current) return;
    fetchRosterForSnapshot(current).catch(() => {});
  }

  async function retryRoster(): Promise<void> {
    const current = snapshot;
    if (!current) return;
    await fetchRosterForSnapshot(current);
  }

  async function run(work: () => Promise<void>): Promise<void> {
    if (operation.current || reservation.isPending() || !alive.current) return;
    operation.current = true;
    setBusy(true);
    // 送出當下的帳號；錯誤回來時已換帳號就不顯示資料不完整提示、不開彈窗。
    const startUid = currentViewer.current.uid;
    try {
      await work();
    } catch (error) {
      if (alive.current) {
        if (error instanceof SignupError && [
          'gender_restricted', 'age_restricted', 'event_unavailable',
          'event_ended', 'event_started', 'event_not_open',
          'event_team_only_restricted', 'already_registered',
          'EVENT_ENDED', 'EVENT_STARTED',
        ].includes(error.originalCode)) {
          toast.show({ message: localizeSignupMessage(error.message, ft) });
        } else if (error instanceof SignupError
          // 大寫＝伺服器拒絕；小寫＝signup.ts 送出前預檢（profileComplete 不再寫死 true 後會觸發）（Opus 終審 P3）。
          && (error.originalCode === 'PROFILE_INCOMPLETE' || error.originalCode === 'profile_incomplete')) {
          // 伺服器仍判定資料不完整（例如別的裝置剛改過）：提示並直達完善資料（顧問 §3.268 條件 3）。
          if (currentViewer.current.uid === startUid) {
            await profileRejected(startUid, true, () => show('events.signup.error.profileIncomplete'));
          }
        } else {
          const generic = genericFailureNotice(error);
          if (generic) show(generic.key, generic.params);
          else show(errorKey(error, 'events.detailPage.actionError'));
        }
      }
    } finally {
      operation.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function start(work: () => Promise<void>, keepLateSignupCheck = false): void {
    if (!keepLateSignupCheck) stopLateSignupCheck();
    run(work).catch(() => show('events.detailPage.actionError'));
  }

  // 主按鈕的報名／候補／早鳥／取消：同 start，另標記進度環起點（比照 startCompanion）。
  function startPrimary(work: () => Promise<void>): void {
    start(async () => {
      ringStartedAt.current = Date.now();
      setPrimaryBusy(true);
      try {
        await work();
      } finally {
        if (alive.current) setPrimaryBusy(false);
      }
    });
  }

  async function login(): Promise<void> {
    const auth = await import('@/data/auth');
    if (alive.current) await auth.signIn();
  }

  // outcomeUnknown：寫入結果未知（deduplicated／逾時／無投影）時一併重讀活動文件，
  // 改用伺服器重算過的 current（R-REG-002）；正常成功路徑不多讀。
  async function refresh(current: Snapshot, outcomeUnknown = false): Promise<void> {
    const uid = currentViewer.current.uid;
    if (!uid) return;
    const request = ++rosterSequence.current;
    // 收起中的預讀被序號作廢後，未結束的那一輪不能繼續占著鎖，否則展開會永遠跳過。
    if (!rosterExpanded) rosterPending.current = false;
    const attendanceSeq = attendanceCommitSeq.current;
    const teamSeq = teamPublishSeq.current;
    const canViewDetails = canViewDetailAttendanceRecordDetails(
      currentViewer.current,
      current.event,
    );
    try {
      const [registrations, history, attendance, fresh] = await Promise.all([
        loadEventRegistrations(current.eventDocId),
        // O5：只查本場（與首次載入同一查詢），不讀全歷史；操作後永遠即時。
        loadViewerRegistrations(uid, current.eventDocId),
        rosterExpanded && canViewDetails ? readAttendance(current.eventDocId) : null,
        outcomeUnknown
          ? loadEventDetail(current.event.id ?? publicId).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!alive.current || request !== rosterSequence.current) return;
      const active = registrations.filter(isActiveRegistration);
      // 活動文件重讀失敗或不符時沿用原投影，不讓名單重讀失敗。
      const baseEvent = fresh && fresh.eventDocId === current.eventDocId
        ? {
          ...current.event,
          ...fresh.event,
          id: fresh.event.id ?? current.event.id,
          viewCount: mergeViewCount(
            (fresh.event as LegacyDetailEvent).viewCount,
            (current.event as LegacyDetailEvent).viewCount,
          ),
        }
        : current.event;
      const next: Snapshot = {
        ...current,
        event: {
          ...baseEvent,
          // R-REG-002：current 沿用佔位重算的權威投影（含團隊剩餘預留），不可改成正取筆數。
          waitlist: active.filter((reg) => reg.status === 'waitlisted').length,
        },
        registrations,
        viewerRegistrations: history,
      };
      setSnapshot((previous) => adoptLoadedSnapshot(previous, next, attendance, attendanceSeq, teamSeq));
      if (rosterExpanded) {
        setRosterPhase('ready');
      }
      setHistoryFailed(false);
      setRefreshFailed(false);
    } catch (error) {
      if (!alive.current || request !== rosterSequence.current) return;
      if (rosterExpanded) {
        setRosterPhase('error');
      }
      setRefreshFailed(true);
      show(errorKey(error, 'events.detailPage.refreshError'));
    }
  }

  // 補查在好幾次 render 之後才跑，要用最新一次 render 的 refresh（名單是否展開、是否送出中）。
  const lateRefresh = useRef<(current: Snapshot) => Promise<void>>(async () => {});
  lateRefresh.current = current => refresh(current, true);
  const lateBlocked = useRef(false);
  lateBlocked.current = rosterSubmitting;

  function stopLateSignupCheck(): void {
    lateSignupSeq.current += 1;
    lateSignupTimers.current.forEach(clearTimeout);
    lateSignupTimers.current = [];
  }

  /** 逾時＝結果未知：晚到的成功要補反映。每次只讀本人本場，命中正取或候補才完整重讀並停止。 */
  function startLateSignupCheck(uid: string): void {
    stopLateSignupCheck();
    const seq = lateSignupSeq.current;
    const ready = (): boolean => alive.current && seq === lateSignupSeq.current && currentViewer.current.uid === uid
      && !operation.current && !lateBlocked.current && !reservation.isPending();
    const check = async (): Promise<void> => {
      const target = snapshotNow.current;
      if (!target || !ready()) return;
      const id = target.event.id ?? publicId;
      if (findOwnSignup(target.viewerRegistrations, id, uid)) return stopLateSignupCheck();
      const rows = await loadViewerRegistrations(uid, target.eventDocId);
      if (!ready() || !snapshotNow.current || !findOwnSignup(rows, id, uid)) return;
      stopLateSignupCheck();
      await lateRefresh.current(snapshotNow.current);
    };
    // 單次讀取失敗就等下一個時間點。
    lateSignupTimers.current = LATE_SIGNUP_CHECK_MS.map(ms => setTimeout(() => { check().catch(() => {}); }, ms));
  }

  // T-086a：伺服器已確認寫入後的名單重讀改背景，不占 busy；錯誤沿用 refresh 內的 refreshFailed／提示。
  // 進行中暫停管理者自動展開，避免自動展開的讀取以序號作廢這次重讀；較新的讀取仍可作廢它。
  async function refreshInBackground(current: Snapshot): Promise<void> {
    const pending = refresh(current);
    // refresh 在第一個 await 前已同步取號。
    const request = rosterSequence.current;
    backgroundRefreshSeq.current = request;
    try {
      await pending;
    } catch (error) {
      if (alive.current && request === rosterSequence.current) {
        setRefreshFailed(true);
        show(errorKey(error, 'events.detailPage.refreshError'));
      }
    } finally {
      if (backgroundRefreshSeq.current === request) {
        backgroundRefreshSeq.current = 0;
        if (alive.current) setBackgroundRefreshTick(value => value + 1);
      }
    }
  }

  const uidNow = viewer.uid ?? null;
  // 訪客頁已畫出、本場報名還沒回來：按鈕維持同步中，且先不要因空報名把黑名單打成找不到。
  const regsPending =
    paintedUid.current === null
    && uidNow !== null
    && phase === 'ready'
    && snapshot !== null
    && (snapshot.event.id ?? publicId) === publicId;
  // 已畫出的登入者換人或登出：這一幀就改畫載入外殼，不等 effect 清掉舊畫面。
  const accountReset =
    paintedUid.current !== undefined
    && paintedUid.current !== null
    && paintedUid.current !== uidNow;
  // 只有 uid 在黑名單時，結論才需要等本場報名；這段期間畫載入外殼，不讓任何以 visible 為條件的 effect 觸發。
  const blockedPending = regsPending && uidNow !== null && snapshot !== null
    && Array.isArray(snapshot.event.blockedUids) && snapshot.event.blockedUids.includes(uidNow);
  // 列表快取先畫時 visible 一律為 false：所有以 visible 為條件的讀寫與 effect 都等伺服器資料到齊。
  const visible = snapshot !== null && !blockedPending && !provisional
    && isEventVisibleToUser(snapshot.event, viewer, snapshot.viewerRegistrations);
  // 先畫的那份只給同一個帳號、且當下仍通過可見性時顯示；否則改畫載入外殼（不閃找不到）。
  const provisionalReady = provisional && snapshot !== null && provisionalUid.current === uidNow
    && isEventVisibleToUser(snapshot.event, viewer, []);
  const event = snapshot?.event as LegacyDetailEvent | undefined;
  const active = sortRegistrations(snapshot?.registrations ?? []);

  // 停在頁面等開放：時間到了文件仍是 upcoming（伺服器只看時間），畫面改用有效狀態，不重讀活動。
  const regOpenMs = event?.status === 'upcoming' ? parseTaipei(event.regOpenTime) : null;
  const openedEvent = event && regOpenMs !== null && regOpenMs <= now
    ? { ...event, status: effectiveEventStatus(event, now) } : event;
  useEffect(() => {
    if (regOpenMs === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 準點切換，不等 30 秒的 now；setTimeout 上限約 24.8 天，超過就分段等；回前景再對一次時間。
    const arm = (): void => {
      clearTimeout(timer);
      const left = regOpenMs - Date.now();
      if (left > 0) timer = setTimeout(arm, Math.min(left, 2_147_483_647));
      else setNow(Date.now());
    };
    arm();
    document.addEventListener('visibilitychange', arm);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', arm);
    };
  }, [regOpenMs]);

  // 收集頁面上會出現的所有 UserTag uid，一次查角色（R-ID-002：只用 UID）。
  const roleUids: string[] = [];
  if (event) {
    if (event.creatorUid) roleUids.push(event.creatorUid);
    if (Array.isArray(event.delegates)) {
      for (const d of event.delegates as unknown[]) {
        if (d && typeof d === 'object' && 'uid' in d && typeof d.uid === 'string' && d.uid) {
          roleUids.push(d.uid);
        }
      }
    }
    for (const person of guestEventPeople(event, 'participants')) roleUids.push(person.uid);
    for (const person of guestEventPeople(event, 'waitlistNames')) roleUids.push(person.uid);
  }
  for (const reg of active) {
    if (isCompanion(reg)) continue;
    const owner = registrationOwner(reg);
    if (owner) roleUids.push(owner);
  }

  const [staffState, setStaffState] = useState<{
    key: string;
    ids: ReadonlySet<string>;
  }>({ key: '', ids: new Set<string>() });
  const [detailViewCount, setDetailViewCount] = useState(0);
  const [editingDetail, setEditingDetail] = useState(false);
  const [detailLogOpen, setDetailLogOpen] = useState(false);
  const headerRefreshPending = useRef(false);
  const headerState = useRef({ snapshot, visible });
  headerState.current = { snapshot, visible };
  const staffKey = JSON.stringify([
    viewer.uid, snapshot?.eventDocId, !!event?.teamOnly, getEventLimitedTeamIds(event),
  ]);
  const staffTeamIds: ReadonlySet<string> = staffState.key === staffKey
    ? staffState.ids : new Set<string>();
  const canEditCover = visible
    && canEditDetailActivity(operateContextFromViewer(viewer), event);
  // 站長 11-24：封面快速鈕。已結束／已取消（effectiveEventStatus，與「我的活動」同一個判斷）是刪除，
  // 其餘是取消活動；權限分別用 canDeleteActivity／canCancelOwnActivity（同「我的活動」），課程連結活動不顯示。
  const coverQuickAction = quickActionOf(viewer, visible ? event : null, now);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const lifecycleBusy = useRef(new Set<string>());
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleteBusyRef = useRef(false);
  const canShowDetailLog = visible && !!viewer.uid
    && canViewEventOperationLog(operateContextFromViewer(viewer), event);

  // R-REG-002：current 只來自 Callable 回傳的佔位重算投影；名單重讀不再以正取筆數覆寫，
  // 寫入成功後先套用回傳投影再重讀名單。
  function adoptEventProjection(base: Snapshot, raw: unknown): Snapshot {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
    const projection = raw as Partial<Snapshot['event']>;
    setSnapshot(previous => previous && ({ ...previous, event: { ...previous.event, ...projection } }));
    return { ...base, event: { ...base.event, ...projection } };
  }

  // 僅供完整重讀完成前的即時顯示；重讀後不再重播 promoted 或推測其他會員歸屬。
  function applyReservationResult(current: Snapshot, result: ReservationSuccess): Snapshot {
    const eventId = current.event.id ?? publicId;
    return {
      ...current,
      event: { ...current.event, ...result.eventPatch },
      registrations: applyReservationPromotions(current.registrations, result.promoted, eventId, result.eventPatch.participantsWithUid),
      viewerRegistrations: applyReservationPromotions(current.viewerRegistrations, result.promoted, eventId, result.eventPatch.participantsWithUid),
    };
  }

  const reservation = useTeamReservation({
    event: openedEvent ? {
      ...openedEvent,
      status: openedEvent.status === 'upcoming' ? 'upcoming' : effectiveEventStatus(openedEvent, now),
    } : null,
    viewer,
    loading: phase !== 'ready' || !visible || profileLoading || historyFailed || regsPending
      || refreshFailed || rosterPhase === 'loading',
    blocked: busy || rosterSubmitting,
    // 釋出他隊名額：與後端 adjustTeamReservation 一致，只認管理員、活動主辦、委託人（顧問 §3.1302 條件 2）。
    canManageEvent: snapshot ? canReleaseOtherTeamReservation(snapshot.event, viewer) : false,
    now,
    sessionKey: reload,
    onSuccess: async result => {
      // 團隊報名按鈕的進度環：寫入成功才打勾（名單重讀仍在 busy 內，結束後才展開）。
      if (alive.current) setTeamDoneSerial(value => value + 1);
      const current = headerState.current.snapshot;
      const uid = currentViewer.current.uid;
      if (!alive.current || !current || !uid || !headerState.current.visible) return;
      // 完整重讀取代補丁重播：先作廢寫入前開始的名單／分隊讀取，避免晚到舊資料覆蓋。
      const request = ++rosterSequence.current;
      const session = sequence.current;
      const teamSeq = teamPublishSeq.current;
      teamLoadSequence.current += 1;
      teamLoadRef.current = null;
      const isCurrent = () => alive.current && request === rosterSequence.current
        && session === sequence.current && currentViewer.current.uid === uid
        && headerState.current.snapshot?.eventDocId === current.eventDocId
        && headerState.current.visible;
      headerState.current = {
        ...headerState.current,
        snapshot: applyReservationResult(current, result),
      };
      setSnapshot(previous => previous ? applyReservationResult(previous, result) : previous);
      if (teamRowsRef.current) {
        const rows = applyReservationPromotions(teamRowsRef.current, result.promoted, publicId, result.eventPatch.participantsWithUid);
        teamRowsRef.current = rows;
        setTeamRegistrations(rows);
      }
      try {
        // 職員每次成功只重讀這個活動的 registrations 一次；不加活動、會員或出席查詢。
        const loaded = await loadEventRegistrations(current.eventDocId);
        if (!isCurrent()) return;
        const registrations = registrationsWithPublishedTeams(loaded, teamSeq);
        const eventId = current.event.id ?? publicId;
        teamRowsRef.current = registrations;
        setTeamRegistrations(registrations);
        setSnapshot(previous => previous ? {
          ...previous,
          registrations,
          viewerRegistrations: [
            ...previous.viewerRegistrations.filter(row => row.eventId !== eventId),
            ...registrations.filter(row => registrationOwner(row) === uid),
          ],
        } : previous);
        // 這次只載入報名；有出席查看權時保留原狀態，首次展開仍須補讀出席紀錄。
        // 無出席查看權則報名資料已完整，可沿用這次重讀，避免首次展開重複查詢。
        if (!canViewDetailAttendanceRecordDetails(currentViewer.current, current.event)) {
          setRosterPhase('ready');
        }
      } catch {
        if (!isCurrent()) return;
        // Callable 結果與已載入的名單仍保留；尚無名單時提供既有重試入口。
        setRosterPhase(phase => phase === 'ready' ? phase : 'error');
        throw new Error('reservation-roster-refresh-failed');
      }
    },
  });

  const teamSplitEnabled = getTeamSplit(event)?.enabled === true;
  // ASSUMPTION: 訪客不讀 registrations，分隊人數照本單顯示 0。
  const teamDisplayRegistrations: readonly TeamRegistration[] = viewer.uid
    ? teamRegistrations ?? snapshot?.registrations ?? []
    : [];

  // T-088：讀取期間若出席重讀或分隊發布跑過，提交時保留較新的出席與 teamKey。
  // previous 為 null（已切走）維持 null，不憑空建快照。teamRowsRef 尚未載入則不改 registrations。
  function registrationsWithPublishedTeams<T extends { _docId?: string }>(
    registrations: readonly T[],
    teamSeq: number,
  ): T[] {
    const rows = teamRowsRef.current;
    if (rows === null || teamPublishSeq.current === teamSeq) return registrations as T[];
    return applyTeamKeyMap(registrations, teamKeysByDoc(rows));
  }

  function adoptLoadedSnapshot(
    previous: Snapshot | null,
    next: Omit<Snapshot, keyof AttendanceState>,
    attendance: AttendanceState | null,
    attendanceSeq: number,
    teamSeq: number,
  ): Snapshot | null {
    if (!previous) return null;
    const registrations = registrationsWithPublishedTeams(next.registrations, teamSeq);
    // 沒讀到（null）或期間有較新的出席重讀：沿用畫面上的紀錄與載入狀態。
    const { attendanceRecords, attendanceLoaded } = attendance && attendanceCommitSeq.current === attendanceSeq
      ? attendance : previous;
    return { ...next, registrations, attendanceRecords, attendanceLoaded };
  }

  // countAsPublish=false：只是把快照自己的名單同步回來（沒有新資料），不能讓進行中的讀取誤判「期間有發布」。
  function publishTeamRows(rows: TeamRegistration[], countAsPublish = true): void {
    if (!alive.current) return;
    if (countAsPublish) teamPublishSeq.current += 1;
    teamRowsRef.current = rows;
    setTeamRegistrations(rows);
    // 照 A _tsApplyTeamAssignments＋_tsRefreshTeamSplitUi：已載入的名單也同步隊伍（含失敗還原）（Gemini 審查 P2）。
    const teamByDoc = teamKeysByDoc(rows);
    setSnapshot(prev => {
      if (!prev || prev.registrations.length === 0) return prev;
      const registrations = applyTeamKeyMap(prev.registrations, teamByDoc);
      return registrations === prev.registrations ? prev : { ...prev, registrations };
    });
  }

  // 照 A _tsLoadWritableRegistrations；成功才快取，失敗清除 inflight。
  function loadTeamRows(eventDocId: string): Promise<TeamRegistration[]> {
    if (teamRowsRef.current !== null) return Promise.resolve(teamRowsRef.current);
    if (teamLoadRef.current) return teamLoadRef.current;
    const request = ++teamLoadSequence.current;
    const task = loadEventRegistrations(eventDocId).then(rows => {
      if (alive.current && request === teamLoadSequence.current
        && headerState.current.snapshot?.eventDocId === eventDocId
        && headerState.current.visible) {
        publishTeamRows(rows);
      }
      return rows;
    }).finally(() => {
      if (teamLoadRef.current === task) teamLoadRef.current = null;
    });
    teamLoadRef.current = task;
    return task;
  }

  useEffect(() => {
    teamLoadSequence.current += 1;
    teamLoadRef.current = null;
    teamRowsRef.current = null;
    setTeamRegistrations(null);
    setSelectedTeamKey(null);
    if (visible && viewer.uid && teamSplitEnabled && snapshot?.eventDocId) {
      // 照 A _tsPreloadWritableRegistrations；不展開或改變名單載入狀態。
      loadTeamRows(snapshot.eventDocId).catch(() => {
        // 照 A：預載失敗不阻斷詳情；批次操作時重新讀取。
      });
    }
    return () => {
      teamLoadSequence.current += 1;
      teamLoadRef.current = null;
    };
  }, [snapshot?.eventDocId, visible, viewer.uid, teamSplitEnabled]);

  useEffect(() => {
    if (!viewer.uid || !snapshot || teamBatchPending.current) return;
    // 照 A 重讀名單後更新分隊快取；初始空陣列不能覆蓋預載結果。
    if (rosterPhase !== 'ready' && snapshot.registrations.length === 0) return;
    teamLoadSequence.current += 1;
    publishTeamRows(snapshot.registrations, false);
  }, [snapshot?.registrations, rosterPhase, viewer.uid]);

  async function runTeamBatch(action: TeamBatchAction): Promise<void> {
    const current = headerState.current;
    const target = current.snapshot;
    if (!target || !current.visible || !getTeamSplit(target.event)?.enabled) return;
    const permitted = (): boolean => canManageTeamSplit(
      operateContextFromViewer(currentViewer.current),
      headerState.current.snapshot?.event,
    );
    if (!permitted()) {
      toast.show({ message: lt('權限不足') });
      return;
    }
    if (teamBatchPending.current) {
      toast.show({ message: lt('分隊更新中，請稍候') });
      return;
    }
    teamBatchPending.current = true;
    setTeamBusyAction(action);
    const uid = currentViewer.current.uid;
    const session = sequence.current;
    // 樂觀更新會換新快照物件，比快照本身會讓失敗時不還原、不提示；改比 eventDocId＋session。
    const isCurrent = (): boolean => alive.current
      && session === sequence.current
      && currentViewer.current.uid === uid
      && headerState.current.visible
      && headerState.current.snapshot?.eventDocId === target.eventDocId;
    try {
      const { runTeamSplitBatch } = await import('../data/team-split-writes');
      if (!isCurrent()) return;
      await runTeamSplitBatch({
        eventDocId: target.eventDocId,
        action,
        teams: getSplitTeams(target.event),
        canManage: permitted,
        isCurrent,
        loadRegistrations: () => loadTeamRows(target.eventDocId),
        confirm: message => appConfirm(message),
        notify: message => {
          if (isCurrent()) toast.show({ message });
        },
        publish: rows => {
          if (isCurrent()) publishTeamRows(rows);
        },
      });
    } catch {
      if (isCurrent()) toast.show({ message: lt('分隊更新失敗，請稍後再試') });
    } finally {
      teamBatchPending.current = false;
      if (alive.current) setTeamBusyAction(null);
    }
  }

  // 照 A _tsPickTeam：名單球衣選單單筆分隊；與批次共用同一個進行中旗標。
  async function runTeamPickAction(regDocId: string, teamKey: string | null): Promise<void> {
    const current = headerState.current;
    const target = current.snapshot;
    if (!target || !current.visible || !getTeamSplit(target.event)?.enabled) return;
    const permitted = (): boolean => canManageTeamSplit(
      operateContextFromViewer(currentViewer.current),
      headerState.current.snapshot?.event,
    );
    if (!permitted()) {
      toast.show({ message: lt('權限不足') });
      return;
    }
    if (teamBatchPending.current) {
      toast.show({ message: lt('分隊更新中，請稍候') });
      return;
    }
    teamBatchPending.current = true;
    setTeamBusyAction('pick');
    const uid = currentViewer.current.uid;
    const session = sequence.current;
    // 樂觀更新會換新快照物件，所以比 eventDocId＋session，不比快照本身。
    const isCurrent = (): boolean => alive.current
      && session === sequence.current
      && currentViewer.current.uid === uid
      && headerState.current.visible
      && headerState.current.snapshot?.eventDocId === target.eventDocId;
    try {
      const { runTeamPick } = await import('../data/team-split-writes');
      if (!isCurrent()) return;
      await runTeamPick({
        eventDocId: target.eventDocId,
        regDocId,
        teamKey,
        teams: getSplitTeams(target.event),
        canManage: permitted,
        isCurrent,
        loadRegistrations: () => loadTeamRows(target.eventDocId),
        notify: message => {
          if (isCurrent()) toast.show({ message });
        },
        publish: rows => {
          if (isCurrent()) publishTeamRows(rows);
        },
      });
    } catch {
      if (isCurrent()) toast.show({ message: lt('分隊更新失敗，請稍後再試') });
    } finally {
      teamBatchPending.current = false;
      if (alive.current) setTeamBusyAction(null);
    }
  }

  useEffect(() => {
    let disposed = false;
    setStaffState({ key: staffKey, ids: new Set<string>() });
    if (visible && viewer.uid && event?.teamOnly) {
      loadEventStaffTeamIds(viewer.uid, event).then(ids => {
        if (!disposed && alive.current) setStaffState({ key: staffKey, ids });
      }).catch(() => {
        if (!disposed && alive.current) setStaffState({ key: staffKey, ids: new Set<string>() });
      });
    }
    return () => { disposed = true; };
  }, [staffKey, visible]);

  useEffect(() => {
    let disposed = false;
    if (visible && viewer.uid && event?.id && snapshot?.eventDocId) {
      incrementEventViewCount(viewer.uid, event.id, snapshot.eventDocId).then(result => {
        if (disposed || !alive.current || !result) return;
        setDetailViewCount(previous => mergeViewCount(
          previous, (headerState.current.snapshot?.event as LegacyDetailEvent | undefined)?.viewCount, result.viewCount,
        ));
      }).catch(() => {});
    }
    return () => { disposed = true; };
  }, [visible, viewer.uid, event?.id, snapshot?.eventDocId]);

  useEffect(() => {
    if (!canEditCover) setEditingDetail(false);
    if (!canShowDetailLog) setDetailLogOpen(false);
  }, [canEditCover, canShowDetailLog]);

  function editDetail(): void {
    const current = headerState.current;
    if (!current.visible || !canEditDetailActivity(
      operateContextFromViewer(currentViewer.current),
      current.snapshot?.event,
    )) {
      toast.show({ message: lt('權限不足') });
      return;
    }
    setEditingDetail(true);
  }

  /**
   * 封面快速鈕。刪除照「我的活動」：第一次確認 → 第二次確認（勾選才可刪）→ Callable deleteEvent；
   * 取消活動照「我的活動」共用的 runEventLifecycleAction（一次確認，可重新開放）；
   * 成功後彈窗告知，按確定退回活動列表；期間已離開這個活動的內頁就只彈窗、不換頁（站長 12-31）。
   */
  async function runQuickAction(ring: ActionRingControl): Promise<void> {
    if (deleteBusyRef.current || deleteOpen) return;
    const current = headerState.current;
    const target = current.snapshot?.event;
    const kind = quickActionOf(currentViewer.current, current.visible ? target : null, now);
    if (!current.visible || !target || !kind) {
      toast.show({ message: DELETE_EVENT_MESSAGES.denied, tone: 'error' });
      return;
    }
    const docEvent = { ...target, _docId: current.snapshot?.eventDocId, docId: current.snapshot?.eventDocId };
    if (kind === 'cancel') {
      // 動態載入：與「我的活動」共用的 chunk 不進活動詳情的靜態依賴（入口預載表不變）。
      const { runEventLifecycleAction } = await import('../components/legacy/event-lifecycle-action');
      const cancelled = await runEventLifecycleAction('cancel', docEvent, {
        viewer: currentViewer.current,
        operateCtx: operateContextFromViewer(currentViewer.current),
        busy: lifecycleBusy.current,
        ring,
        quietDone: true,
        onDone: () => {},
      });
      if (!cancelled) return;
      await appAlert('活動已成功取消');
      if (!alive.current) return;
      // 彈窗那筆同網址歷史紀錄退掉後才換頁（同刪除）。
      const released = await waitOverlayReleased();
      if (alive.current) returnToActivities(released);
      return;
    }
    if (!(await appConfirm(t('events.manage.delete.confirmFirst'), { danger: true }))) return;
    if (alive.current) setDeleteOpen(true);
  }

  /** 上一頁就是活動列表（或本頁是起點）時照返回鈕走，保留列表捲動位置；從別處進來則直接換成活動列表。 */
  function returnToActivities(released: boolean): void {
    const index = (history.state as Record<string, unknown> | null)?.[HISTORY_IDX_KEY];
    const previous = typeof index === 'number' ? visitedPaths[index - 1] : undefined;
    if (released && (isHistoryRoot() || (previous && normalizeRoutePath(previous) === '/activities'))) goBack();
    else location.route('/activities', true);
  }

  async function confirmDeleteDetail(): Promise<void> {
    const current = headerState.current.snapshot;
    if (!current || deleteBusyRef.current) return;
    deleteBusyRef.current = true;
    setDeleteBusy(true);
    try {
      await deleteEventViaCallable({ ...current.event, _docId: current.eventDocId, docId: current.eventDocId });
      toast.show({ message: DELETE_EVENT_MESSAGES.done, tone: 'success' });
      if (alive.current) {
        setDeleteOpen(false);
        // 確認框關閉後它那筆同網址歷史紀錄下一刻才退；先等退完再返回，否則 history.back 只退掉那筆、仍停在已刪除的活動。
        const released = await waitOverlayReleased();
        if (!alive.current) return;
        // 逾時（極慢的 WebView）時目前紀錄仍是確認框那筆，goBack 會退錯筆；直接取代成活動列表，
        // 取代後那筆不再是確認框紀錄，overlay-back 排好的退回也就不執行。
        if (released) goBack();
        else location.route('/activities', true);
      }
    } catch (err: unknown) {
      console.error('[EventDetailPage.delete]', err instanceof Error ? err.message : 'unknown');
      toast.show({ message: getDeleteEventErrorMessage(err), tone: 'error' });
      if (alive.current) setDeleteOpen(false);
    } finally {
      deleteBusyRef.current = false;
      if (alive.current) setDeleteBusy(false);
    }
  }

  function openDetailLog(): void {
    const current = headerState.current;
    if (!current.visible || !currentViewer.current.uid || !canViewEventOperationLog(
      operateContextFromViewer(currentViewer.current),
      current.snapshot?.event,
    )) {
      toast.show({ message: lt('權限不足') });
      return;
    }
    setDetailLogOpen(true);
  }

  // 照 A `_refreshEventDetail`：重讀活動與名單；原 refresh 會吞錯，這裡同批讀完才提交。
  async function refreshDetailHeader(): Promise<void> {
    const current = headerState.current.snapshot;
    const uid = currentViewer.current.uid;
    if (!current || !uid || !headerState.current.visible || headerRefreshPending.current
      || operation.current || reservation.isPending() || rosterSubmitting) return;
    headerRefreshPending.current = true;
    const request = sequence.current;
    const rosterRequest = ++rosterSequence.current;
    rosterPending.current = false;
    const attendanceSeq = attendanceCommitSeq.current;
    const teamSeq = teamPublishSeq.current;
    try {
      // 照 A `_refreshEventDetail`＋`_forceRefreshEventDetailRosterData`（Promise.allSettled）：
      // 名單／紀錄重讀失敗只保留舊資料，不讓整次重新整理失敗（Gemini 審查 P2）。
      let registrationsFailed = false;
      const [fresh, registrations, history, attendance] = await Promise.all([
        loadEventDetail(current.event.id ?? publicId),
        loadEventRegistrations(current.eventDocId).catch(() => {
          registrationsFailed = true;
          return current.registrations;
        }),
        loadViewerRegistrations(uid, current.eventDocId).catch(() => current.viewerRegistrations),
        canViewDetailAttendanceRecordDetails(currentViewer.current, current.event)
          ? readAttendance(current.eventDocId)
          : NO_ATTENDANCE,
      ]);
      if (!alive.current || request !== sequence.current
        || rosterRequest !== rosterSequence.current || currentViewer.current.uid !== uid) return;
      if (!fresh || fresh.eventDocId !== current.eventDocId) {
        // 照 A：找不到最新活動文件時的專用提示，不走一般失敗。
        toast.show({ message: lt('刷新失敗，找不到最新活動資料') });
        setRosterPhase((phase) => (phase === 'loading' ? 'error' : phase));
        return;
      }
      const nextEvent = {
        ...fresh.event,
        id: fresh.event.id ?? publicId,
        viewCount: mergeViewCount(
          (fresh.event as LegacyDetailEvent).viewCount,
          (headerState.current.snapshot?.event as LegacyDetailEvent | undefined)?.viewCount,
          detailViewCount,
        ),
      };
      if (!isEventVisibleToUser(nextEvent, currentViewer.current, history)) {
        setSnapshot(null);
        setPhase('missing');
        return;
      }
      setSnapshot((previous) => adoptLoadedSnapshot(previous, {
        event: nextEvent,
        eventDocId: fresh.eventDocId,
        viewerRegistrations: history,
        registrations,
      }, attendance, attendanceSeq, teamSeq));
      if (!registrationsFailed) setRosterPhase('ready');
      else setRosterPhase((phase) => (phase === 'loading' ? 'error' : phase));
      setHistoryFailed(false);
      setRefreshFailed(false);
    } finally {
      headerRefreshPending.current = false;
    }
  }

  const eventId = event?.id ?? publicId;
  const operateCtx = operateContextFromViewer(viewer);
  const canManageRoster = canManageDetailAttendanceRecords(viewer, event);

  useEffect(() => {
    if (rosterAutoHold.current || rosterAutoOpened.current) return;
    if (phase !== 'ready' || !snapshot || !canManageRoster) return;
    if (
      !currentViewer.current.uid
      || operation.current
      || reservation.isPending()
      || refreshFailed
      || rosterPending.current
      || (backgroundRefreshSeq.current !== 0
        && backgroundRefreshSeq.current === rosterSequence.current)
      || !isEventVisibleToUser(
        snapshot.event,
        currentViewer.current,
        snapshot.viewerRegistrations,
      )
    ) {
      return;
    }
    rosterAutoOpened.current = true;
    fetchRosterForSnapshot(snapshot, true).catch(() => {});
  }, [phase, snapshot, canManageRoster, refreshFailed, busy, viewer.uid, rosterPhase,
    backgroundRefreshTick, reservation.busy]);

  const canRemoveConfirmed = Boolean(
    event && canRemoveConfirmedParticipant(operateCtx, event) === true,
  );
  const canViewAttendanceDetails = canViewDetailAttendanceRecordDetails(viewer, event);
  // 簽到紀錄沒載入：名單照看，但收起簽到欄與管理入口，只留重試。
  const attendanceMissing = canViewAttendanceDetails && !snapshot?.attendanceLoaded;
  const publicRosterOnly = !canViewAttendanceDetails || attendanceMissing;
  const canViewNoShow = canViewAttendanceDetails;
  const noShowEnabled = Boolean(visible && rosterExpanded && rosterPhase === 'ready'
    && canViewNoShow && NO_SHOW_FEATURE_ENABLED && viewer.uid && snapshot?.eventDocId);
  // 展開跨過 TTL 時，仍由既有完整 UID 批次更新角色及統計，不另開 users 查詢。
  // 先畫期間不查角色（Opus 終審 P3-2）：名單來自快取，等伺服器資料到齊再讀。
  const roles = useUserRoles(viewer.uid && !provisional ? roleUids : [], noShowEnabled);
  // 臨時取消標籤：users 5 欄跟角色同批（零額外讀），黑標的人另讀出席場數（FC 契約 late-cancel §8）。
  const lateCancelTags = useLateCancelTags(viewer.uid && !provisional ? roleUids : [], roles);
  const noShowData = useRosterNoShow({
    viewerUid: viewer.uid,
    eventDocId: snapshot?.eventDocId,
    people: event ? buildConfirmedRoster(event, snapshot?.registrations ?? []).people : [],
    roles,
    canViewNoShow,
    enabled: noShowEnabled,
    // 管理名單（編輯模式）才讀 userAttendanceStats，一般瀏覽不讀（站長 11-06 放鴿子 v2）。
    managing: Boolean(canManageRoster && rosterEditing),
  });

  const reloadAttendanceOnly = async (): Promise<readonly EventAttendanceEntry[]> => {
    const docId = snapshot?.eventDocId;
    if (!docId || !canViewDetailAttendanceRecordDetails(currentViewer.current, snapshot?.event)) {
      return snapshot?.attendanceRecords ?? [];
    }
    const request = ++attendanceReloadSeq.current;
    const session = sequence.current;
    const records = await loadEventAttendance(docId);
    if (!alive.current || request !== attendanceReloadSeq.current || session !== sequence.current) {
      return records;
    }
    attendanceCommitSeq.current += 1;
    setSnapshot((prev) => (prev && prev.eventDocId === docId
      ? { ...prev, attendanceRecords: records, attendanceLoaded: true }
      : prev));
    return records;
  };

  const instantSave = useAttendanceInstantSave({
    event,
    eventDocId: snapshot?.eventDocId ?? '',
    publicEventId: eventId,
    operatorUid: viewer.uid,
    registrations: snapshot?.registrations ?? [],
    attendanceRecords: snapshot?.attendanceRecords ?? [],
    onReloadAttendance: reloadAttendanceOnly,
    onSaveFailed: (personName) => {
      show('events.roster.saveFailed', { name: personName });
    },
  });

  const rosterStatusActions = useRosterStatusActions({
    eventId,
    submitting: rosterSubmitting,
    setSubmitting: setRosterSubmitting,
    isCurrent: () => alive.current && headerState.current.snapshot?.eventDocId === snapshot?.eventDocId,
    getLatest: () => ({
      event: headerState.current.snapshot?.event ?? {},
      registrations: headerState.current.snapshot?.registrations ?? [],
      context: operateContextFromViewer(currentViewer.current),
      operatorName: resolveOperator(currentViewer.current),
    }),
    flush: instantSave.flushInstantSaves,
    adopt: (next) => {
      const current = headerState.current.snapshot;
      if (!current || !alive.current) return;
      // 先作廢寫入前開始的名單讀取（比照 reservation.onSuccess），避免舊讀取蓋回投影。
      rosterSequence.current += 1;
      const projected = adoptEventProjection(current, next.event);
      const registrations = next.registrations as DetailRegistration[];
      const updated: Snapshot = { ...projected, registrations };
      headerState.current = { snapshot: updated, visible: headerState.current.visible };
      setSnapshot((previous) => (
        previous && previous.eventDocId === current.eventDocId
          ? { ...previous, event: updated.event, registrations }
          : previous
      ));
    },
    reload: async () => {
      const current = headerState.current.snapshot;
      const uid = currentViewer.current.uid;
      if (!current || !uid) throw new Error('stale');
      const teamSeq = teamPublishSeq.current;
      const request = ++rosterSequence.current;
      const [fresh, registrations, history] = await Promise.all([
        loadEventDetail(current.event.id || eventId),
        loadEventRegistrations(current.eventDocId),
        loadViewerRegistrations(uid, current.eventDocId),
      ]);
      if (!alive.current || currentViewer.current.uid !== uid || request !== rosterSequence.current
        || headerState.current.snapshot?.eventDocId !== current.eventDocId) throw new Error('stale');
      if (!fresh || fresh.eventDocId !== current.eventDocId) throw new Error('EVENT_NOT_FOUND');
      if (!isEventVisibleToUser(fresh.event, currentViewer.current, history)) {
        setSnapshot(null);
        setPhase('missing');
        throw new Error('PERMISSION_DENIED');
      }
      // 直接採用伺服器活動投影，保留團隊席位；不以報名筆數覆蓋 current。
      const next: Snapshot = {
        ...(headerState.current.snapshot ?? current),
        event: { ...fresh.event, id: fresh.event.id || eventId },
        eventDocId: current.eventDocId,
        registrations: registrationsWithPublishedTeams(registrations, teamSeq),
        viewerRegistrations: history,
      };
      headerState.current = { snapshot: next, visible: true };
      setSnapshot(next);
      instantSave.resetInstantSave();
      setRosterPhase('ready');
      setRefreshFailed(false);
      setHistoryFailed(false);
      return {
        event: next.event, registrations: next.registrations,
        context: operateContextFromViewer(currentViewer.current),
        operatorName: resolveOperator(currentViewer.current),
      };
    },
  });

  function handleStartRosterEdit(): void {
    const curEvent = snapshot?.event;
    if (
      !curEvent
      || canOperateEventSite(operateContextFromViewer(currentViewer.current), curEvent) !== true
    ) {
      show('events.roster.noPermission');
      return;
    }
    if (!snapshot.attendanceLoaded) {
      show('events.detailPage.attendanceError');
      return;
    }
    instantSave.resetInstantSave();
    setRosterEditing(true);
  }

  async function handleCloseRosterEdit(): Promise<void> {
    if (rosterSubmitting || rosterStatusActions.busy() || !alive.current) return;
    // 結算以整份名單送出「目前狀態」；沒讀到簽到紀錄就送，會把既有簽到當成取消。
    if (!snapshot?.attendanceLoaded) {
      show('events.detailPage.attendanceError');
      return;
    }
    setRosterSubmitting(true);

    if (!CALLABLES_DEPLOYED) {
      try {
        await instantSave.flushInstantSaves();
      } finally {
        instantSave.resetInstantSave();
        if (alive.current) {
          setRosterSubmitting(false);
          setRosterEditing(false);
        }
      }
      return;
    }

    const curEvent = snapshot?.event;
    if (
      !snapshot
      || !curEvent
      || canOperateEventSite(operateContextFromViewer(currentViewer.current), curEvent) !== true
    ) {
      show('events.roster.noPermission');
      if (alive.current) setRosterSubmitting(false);
      return;
    }

    rosterRing.start();
    try {
      await instantSave.flushInstantSaves();
      if (!alive.current) return;

      const people = buildConfirmedRoster(curEvent, snapshot.registrations).people;
      const result = await settleAttendance({
        event: { id: curEvent.id || eventId, title: curEvent.title, date: curEvent.date },
        people,
        getSelection: instantSave.getRowSelection,
        operatorUid: currentViewer.current.uid ?? null,
        operatorName: resolveOperator(currentViewer.current),
      });
      if (!alive.current) return;

      if (result.ok === false) {
        show('events.roster.settleFailed');
        return;
      }

      // 等 ✓ 期間卸載（succeed 回 false）就不再跑後續的關窗、回填、提示。

      if (!(await rosterRing.succeed())) return;
      show('events.roster.settleSuccess');
      if (result.failed.length > 0) {
        toast.show({
          message: t('events.roster.expGrantFailed', { count: result.failed.length }),
        });
      }

      if (!alive.current) return;
      instantSave.resetInstantSave();
      setRosterEditing(false);
      // 成功提示與退出編輯不等待重讀。重讀失敗維持降級：不改成功結果、不標 refreshFailed。
      void reloadAttendanceOnly().catch(() => {
        // 結算已成功；重讀失敗不影響成功提示與退出編輯。
      });
    } catch {
      show('events.roster.settleFailed');
    } finally {
      rosterRing.fail();
      if (alive.current) setRosterSubmitting(false);
    }
  }

  async function handleKickParticipant(person: ConfirmedRosterPerson): Promise<void> {
    if (!snapshot || rosterSubmitting || rosterStatusActions.busy()) return;
    const targetName = person.name || person.displayName || '';
    const confirmed = await appConfirm(lt('確定要將 {name} 從報名名單中移除嗎？', undefined, { name: targetName }));
    if (!confirmed || !alive.current || rosterStatusActions.busy()) return;

    setRosterSubmitting(true);
    try {
      await instantSave.flushInstantSaves();
      if (!alive.current) return;

      const actionRegistrationId = person.courseLinkedRegistration ? (person.regDocId || '') : '';
      const result = await managerRemoveRegistration({
        eventId,
        event: snapshot.event,
        registration: {
          uid: person.uid,
          name: targetName,
          isCompanion: person.isCompanion,
          registrationId: actionRegistrationId,
        },
        registrations: snapshot.registrations,
        operatorUid: currentViewer.current.uid,
        operatorName: currentViewer.current.displayName || undefined,
        context: operateContextFromViewer(currentViewer.current),
      });

      if (!alive.current) return;
      if (result.toastMessage) {
        toast.show({
          message: result.toastMessage,
          tone: result.ok ? 'success' : 'error',
        });
      }
      if (result.ok) {
        // 按鈕加速①：已確認成功先顯示人數投影；名單重讀仍在鎖內做完，避免重讀前重複踢同一人（Opus／Gemini 審查）。
        const next = adoptEventProjection(snapshot, result.response.event);
        const outcomeUnknown = result.response.deduplicated === true || !result.response.event;
        await refresh(next, outcomeUnknown);
      }
    } finally {
      if (alive.current) {
        setRosterSubmitting(false);
      }
    }
  }

  const actionRegistrations = !viewer.uid ? [] : rosterPhase === 'ready'
    ? active
    : sortRegistrations(
      snapshot?.viewerRegistrations.filter((reg) => reg.eventId === eventId) ?? [],
    );
  const owned = actionRegistrations.filter((reg) => isActiveRegistration(reg) && registrationOwner(reg) === viewer.uid);
  const ownedCompanions = owned.filter((reg) => isActiveRegistration(reg) && isCompanion(reg));
  // 照 A handleSignup／handleCancelSignup 的完成時機。11-09 起翻牌改成進度環（站長核可「A＋B 變形加進度環」）：
  // 伺服器確認成功後環繼續爬，至少從按下起算 FLIP_MIN_MS、且 settled（背景重讀）完成，才放行補滿＋✓＋展開成新狀態，
  // 否則會先露出舊狀態再跳新狀態（0.20261108i 修的「多翻一次」）；重讀超過 FLIP_MAX_MS 仍未完成就直接放行，不卡在環上。
  // 最短時間改從按下起算（原本從翻牌起算）：環在按下時就開始，伺服器回來後不必再多等 0.75 秒。
  function showFlip(settled?: Promise<unknown>): void {
    if (!alive.current) return;
    if (flipTimer.current !== null) clearTimeout(flipTimer.current);
    const serial = ++flipSequence.current;
    setSettle({ serial, pending: true });
    let minElapsed = false;
    let dataSettled = !settled;
    const flipBack = (): void => {
      if (flipSequence.current !== serial) return;
      if (flipTimer.current !== null) clearTimeout(flipTimer.current);
      flipTimer.current = null;
      if (alive.current) setSettle({ serial, pending: false });
    };
    const minDelay = Math.max(0, FLIP_MIN_MS - (Date.now() - ringStartedAt.current));
    flipTimer.current = setTimeout(() => {
      minElapsed = true;
      if (dataSettled) flipBack();
      else flipTimer.current = setTimeout(flipBack, FLIP_MAX_MS - FLIP_MIN_MS);
    }, minDelay);
    if (settled) {
      void (async () => {
        await settled;
        dataSettled = true;
        if (minElapsed) flipBack();
      })();
    }
  }

  async function maybeShowLinePrompt(uid: string): Promise<void> {
    if (!alive.current || profileRef.current?.lineNotifyBound === true) return;
    // 主按鈕下方會出現「開啟手機通知」時不再跳這個，避免同時兩個要求。
    if (await willAskIosPush(uid)) return;
    if (!alive.current || currentViewer.current.uid !== uid) return;
    // Apple 會員沒有 LINE 可綁，不問。
    if (isIosApp() && await (await import('@/data/apple-member')).isAppleMember(uid)) return;
    const module = await import('../data/line-notify-bind');
    if (!alive.current || currentViewer.current.uid !== uid) return;
    const allowed = await module.shouldShowLineNotifyPrompt(uid);
    // await 後重讀 ref（TS 會沿用前面的窄化，改用函式讀最新值）。
    const boundNow = (): boolean => profileRef.current?.lineNotifyBound === true;
    if (alive.current && currentViewer.current.uid === uid && !boundNow() && allowed) {
      setLinePromptOpen(true);
    }
  }

  async function bindNotify(): Promise<void> {
    const uid = currentViewer.current.uid;
    if (!uid || !alive.current) return;
    const module = await import('../data/line-notify-bind');
    if (!alive.current || currentViewer.current.uid !== uid) return;
    lineAbort.current?.abort();
    const controller = new AbortController();
    lineAbort.current = controller;
    await module.bindLineNotify(uid, currentViewer.current.displayName || undefined, {
      signal: controller.signal,
      notify: message => {
        if (alive.current && currentViewer.current.uid === uid) toast.show({ message });
      },
    });
    if (!alive.current || currentViewer.current.uid !== uid) return;
    const next = {
      ...(profileRef.current ?? { gender: '', birthday: '', exp: 0 }),
      lineNotifyBound: true,
    };
    profileRef.current = next;
    setSignupProfile(next);
  }

  // 照 A handleSignup；本人報名不載入同行者，也不開選人彈窗。
  async function beginSelfSignup(opts: { earlyBird?: boolean }): Promise<void> {
    const current = snapshot;
    const uid = currentViewer.current.uid;
    if (!uid) {
      await login();
      return;
    }
    if (!current || refreshFailed || !alive.current) return;
    if (profileLoading || historyFailed || regsPending) return;

    // T-086a：讀取開始時間與世代（同 contexts 的 generation）交給 registerForEvent，3 秒內可省掉函式內的重讀。
    const latestLoadedAt = Date.now();
    const latestGeneration = generation.current;
    const latest = await contexts.signup.load(current.event.id ?? publicId, [{ type: 'self' }]);
    if (!alive.current || currentViewer.current.uid !== uid) return;
    const earlyBird = latest.earlyBirdWindow
      && (opts.earlyBird === true || latest.event.status === 'upcoming');
    // 照 A handleSignup：自選模式先選隊，使用重讀後的活動設定。
    const signupTeamSplit = getTeamSplit(latest.event);
    const requiresTeamSelection = signupTeamSplit?.enabled === true
      && signupTeamSplit.mode === 'self-select';
    const signupTeamKey = requiresTeamSelection ? selectedTeamKey : null;
    if (requiresTeamSelection && !signupTeamKey) {
      tally('fx_signup_blocked');
      toast.show({ message: lt('teamSplit.select.required', '請先選擇隊伍') });
      return;
    }
    const result = precheckSignup(
      latest.event, latest.viewer, latest.registrations, new Date(), {
        profileComplete: latest.profileComplete,
        participantCheck: latest.participantCheck,
        earlyBirdWindow: latest.earlyBirdWindow,
        earlyBirdAccepted: earlyBird,
        teamSignupAllowed: latest.teamSignupAllowed,
        // 照 A：本頁已檢查選隊；registerForEvent 的 context 仍要求 teamKey。
        requiresTeamSelection: requiresTeamSelection && !signupTeamKey,
      },
    );
    if (!result.ok) {
      tally('fx_signup_blocked');
      const messages: Record<string, string> = {
        event_unavailable: ft('detail.signupMsg.unavailable'),
        event_ended: ft('detail.signupMsg.ended'),
        event_started: ft('detail.signupMsg.started'),
        event_not_open: ft('detail.signupMsg.notOpen'),
        event_team_only_restricted: ft('detail.signupMsg.teamOnly'),
        already_registered: ft('detail.signupMsg.alreadyRegistered'),
      };
      if (result.reason === 'profile_incomplete') {
        await profileRejected(uid, true, () => show('events.signup.error.profileIncomplete'));
        return;
      }
      if (result.reason === 'already_registered') {
        // 採用剛查到的本人報名，按鈕切成已報名／候補；名單已載入時按鈕看名單，要一併更新。
        const eventId = current.event.id ?? publicId;
        const mine = latest.registrations.filter(reg => reg.eventId === eventId && registrationOwner(reg) === uid);
        setSnapshot(previous => previous && ({
          ...previous,
          viewerRegistrations: mine,
          registrations: rosterPhaseNow.current === 'ready'
            ? [...previous.registrations.filter(reg => registrationOwner(reg) !== uid), ...mine]
            : previous.registrations,
        }));
      }
      if (result.message || messages[result.reason]) {
        toast.show({ message: (result.message ? localizeSignupMessage(result.message, ft) : '') || messages[result.reason] || '' });
      } else {
        show(result.messageKey.replace(/^event\./, 'events.'));
      }
      return;
    }

    const signupEvent = latest.event as DetailEvent & {
      earlyBirdEnabled?: unknown;
      earlyBirdCost?: unknown;
    };
    const cost = getEventEarlyBirdCost(signupEvent);
    if (earlyBird) {
      if (getEventParticipantStats(latest.event, []).isCapacityFull) {
        tally('fx_signup_blocked');
        toast.show({ message: ft('detail.signupMsg.earlyBirdFull') });
        return;
      }
      // 讀不到個人資料時略過本地積分檢查，由伺服器裁定（EARLY_BIRD_INSUFFICIENT_EXP）（Grok 初審 P1）。
      if (profileRef.current !== null && profileRef.current.exp < cost) {
        tally('fx_signup_blocked');
        toast.show({ message: ft('detail.signupMsg.earlyBirdNoPoints') });
        return;
      }
      const accepted = await appConfirm(
        ft('detail.signupMsg.earlyBirdConfirmBody', {
          cost,
          title: latest.event.title || ft('detail.signupMsg.thisEvent'),
        }),
        { okText: ft('detail.signupMsg.confirmEarlyBird') },
      );
      if (!accepted || !alive.current || currentViewer.current.uid !== uid) return;
    }

    const reservationTeamId = await reservation.chooseSignupTeam(latest.event);
    if (reservationTeamId === null || !alive.current || currentViewer.current.uid !== uid) return;

    let response: Awaited<ReturnType<typeof registerForEvent>>;
    try {
      response = await registerForEvent({
        eventId: current.event.id ?? publicId,
        user: { uid, displayName: currentViewer.current.displayName },
        context: contexts.signup,
        ...(reservationTeamId ? { preferredTeamReservationTeamId: reservationTeamId } : {}),
        ...(signupTeamKey ? { teamKey: signupTeamKey } : {}),
        // T-086a：早鳥確認視窗之後不傳快照，確保確認後一定重讀。
        ...(earlyBird ? { earlyBirdAccepted: true, earlyBirdExpectedCost: cost } : {
          snapshot: latest,
          snapshotLoadedAt: latestLoadedAt,
          snapshotGeneration: latestGeneration,
          snapshotParticipants: [{ type: 'self' as const }],
        }),
      });
    } catch (error) {
      // T-086a：逾時＝結果未知，顯示既有錯誤訊息後重讀名單；不自動重送。
      if (error instanceof SignupError && error.originalCode === 'CALLABLE_TIMEOUT'
        && alive.current && currentViewer.current.uid === uid) {
        tally('fx_signup_timeout');
        toast.show({ message: localizeSignupMessage(error.message, ft) });
        startLateSignupCheck(uid);
        await refresh(current, true);
        return;
      }
      // 送出後才知道已報名（上一筆晚到的成功）：手上沒有那筆報名，重讀後按鈕才會切換。
      if (error instanceof SignupError && /^already_registered$/i.test(error.originalCode)
        && alive.current && currentViewer.current.uid === uid) await refresh(current, true);
      throw error;
    }
    if (!alive.current || currentViewer.current.uid !== uid) return;
    if (response.deduplicated) {
      toast.show({ message: ft('detail.signupMsg.processing') });
      await refresh(current, true);
      return;
    }

    const registrations: unknown[] = Array.isArray(response.registrations)
      ? response.registrations : [];
    const selfResult = registrations.find(value =>
      value !== null && typeof value === 'object'
      && 'participantType' in value && value.participantType === 'self')
      ?? registrations[0];
    const responseStatus = selfResult !== null && typeof selfResult === 'object'
      && 'status' in selfResult ? selfResult.status : undefined;
    const waitlisted = responseStatus === 'waitlisted'
      || (!selfResult && count(response.waitlisted) > 0);
    const charged = count(response.earlyBirdCost);
    if (response.earlyBirdCharged && profileRef.current) {
      const next = {
        ...profileRef.current,
        exp: Math.max(0, profileRef.current.exp - charged),
      };
      profileRef.current = next;
      setSignupProfile(next);
    }
    let signupMessage = waitlisted ? ft('detail.signupMsg.waitlisted')
      : response.earlyBirdCharged
        ? ft('detail.signupMsg.earlyBirdSuccess', { charged }) : ft('detail.signupMsg.success');
    // ASSUMPTION: B 批次 Callable 將 A registration 放在 registrations 的本人項目；
    // 同時接受 A 單筆 registration 回傳，兩者都只讀取 teamKey。
    const singleRegistration: unknown = (
      response as unknown as { registration?: unknown }
    ).registration;
    const assignedRegistration = selfResult ?? singleRegistration;
    const assignedKey = assignedRegistration !== null
      && typeof assignedRegistration === 'object'
      && 'teamKey' in assignedRegistration
      && typeof assignedRegistration.teamKey === 'string'
      ? assignedRegistration.teamKey : null;
    if (!waitlisted && signupTeamSplit?.enabled
      && signupTeamSplit.mode === 'random' && assignedKey) {
      const assignedTeam = getSplitTeams(latest.event).find(team => team.key === assignedKey);
      if (assignedTeam) {
        signupMessage += ` ${ft('detail.signupMsg.assignedTo', {
          team: assignedTeam.name || ft('detail.signupMsg.teamSuffix', { key: assignedTeam.key }),
        })}`;
      }
    }
    toast.show({ message: signupMessage });
    // T-086a：額滿相關欄位先用伺服器回傳的活動投影；名單與「我的報名」仍以背景重讀為準，
    // 不把 response.registrations 當名單渲染。
    const rawEvent: unknown = response.event;
    const responseEvent = rawEvent && typeof rawEvent === 'object' && !Array.isArray(rawEvent)
      ? rawEvent as Partial<Snapshot['event']> : null;
    const next: Snapshot = responseEvent
      ? { ...current, event: { ...current.event, ...responseEvent } }
      : current;
    if (responseEvent) {
      setSnapshot(previous => previous && ({
        ...previous,
        event: { ...previous.event, ...responseEvent },
      }));
    }
    showFlip(refreshInBackground(next));
    // 照 A _maybeShowLineNotifyPrompt；引導失敗不改寫報名成功結果。
    maybeShowLinePrompt(uid).catch(() => {});
  }

  // 照 A handleCancelSignup；抽成可重用 hook，行為與原 beginCancel／confirmCancel 相同。
  const cancelFlow = useCancelRegistration({
    getViewerUid: () => currentViewer.current.uid ?? null,
    isAlive: () => alive.current,
    canRun: () => visible && !refreshFailed && alive.current,
    login,
    cancelContext: contexts.cancel,
    // 詳情頁的快照是伺服器讀回的活動文件，可以寫臨時取消提示（FC 計畫書 §3.3 第 4 項）。
    getLateCancelUser: loadLateCancelUser,
    onIntegrityError: () => {
      show('events.detailPage.refreshError');
      setRefreshFailed(true);
    },
    onSelfCancelled: async ({ deduplicated, updatedEvent }) => {
      const current = snapshot;
      if (!current) return;
      // T-086a：結果未知（deduplicated／逾時）時等重讀完成（顧問規則 3）；已確認成功改背景重讀。
      if (deduplicated) {
        await refresh(current, true);
        return;
      }
      if (updatedEvent) {
        setSnapshot(previous => previous && ({ ...previous, event: updatedEvent }));
      }
      // 原本只在有投影時翻牌（背面文字要靠投影判斷額滿）；進度環不需要文字，一律等重讀完成才展開。
      showFlip(refreshInBackground(updatedEvent ? { ...current, event: updatedEvent } : current));
    },
    onBatchCancelled: async (result) => {
      const current = snapshot;
      if (!current) return;
      // 省略 result（ALREADY_CANCELLED）也沒有投影，同樣要重讀活動文件。
      if (!result || result.deduplicated) {
        await refresh(current, true);
        return;
      }
      void refreshInBackground(adoptEventProjection(current, result?.event));
    },
  });

  // 照 A _openCompanionSelectModal；只在工具列入口讀同行者。
  async function openCompanionSelect(): Promise<void> {
    const uid = currentViewer.current.uid;
    if (!uid) {
      await login();
      return;
    }
    const current = snapshot;
    if (!current || !visible || refreshFailed || !alive.current) return;
    const status = effectiveEventStatus(current.event);
    if (status === 'ended' || status === 'cancelled') {
      toast.show({ message: ft('detail.companionMsg.endedAdjust') });
      return;
    }
    if (status === 'upcoming') {
      toast.show({ message: ft('detail.signupMsg.notOpen') });
      return;
    }
    const available = await loadSignupCompanions(uid);
    if (!alive.current || currentViewer.current.uid !== uid) return;
    if (!available.length && !ownedCompanions.length) {
      toast.show({
        message: ft('detail.companionMsg.noPartner'),
        highlight: ft('detail.companionMsg.addPartnerHighlight'),
      });
      return;
    }
    companionsRef.current = available;
    setCompanions(available);
    setCompanionOpen(true);
  }

  async function confirmCompanions(selection: {
    addCompanionIds: string[];
    cancelRegistrationIds: string[];
  }): Promise<void> {
    const current = snapshot;
    const uid = currentViewer.current.uid;
    if (!current || !uid || !visible || refreshFailed || !alive.current) return;
    const { addCompanionIds, cancelRegistrationIds } = selection;
    if (!addCompanionIds.length && !cancelRegistrationIds.length) {
      toast.show({ message: ft('detail.companionMsg.nothingChanged') });
      return;
    }
    const chosen = companionsRef.current.filter(item => addCompanionIds.includes(item.id));
    const targets = owned.filter(reg =>
      isCompanion(reg) && cancelRegistrationIds.includes(registrationId(reg)));
    if (new Set(addCompanionIds).size !== addCompanionIds.length
      || chosen.length !== addCompanionIds.length
      || new Set(cancelRegistrationIds).size !== cancelRegistrationIds.length
      || targets.length !== cancelRegistrationIds.length) {
      show('events.detailPage.refreshError');
      return;
    }

    // 臨時取消（審查 P1-1）：夥伴報名窗取消同行者，後端同樣記點；時限內先警告，按「保留名額」整筆中止。
    const lateTargets = targets.filter(reg => isLateCancelRegistration(reg, current.event));
    if (lateTargets.length > 0 && isWithinLateCancelWindow(current.event, Date.now())) {
      const lateUser = await loadLateCancelUser(uid);
      if (!alive.current || currentViewer.current.uid !== uid) return;
      const note = buildCompanionLateCancelNote({
        event: current.event,
        nowMs: Date.now(),
        eligibleCount: lateTargets.length,
        confirmedCount: targets.filter(reg => reg.status === 'confirmed').length,
        waitlistCount: getEventParticipantStats(current.event, current.registrations).waitlistCount,
        user: lateUser,
        selfChecked: false,
      }, ft);
      if (note && !await cancelFlow.askLateConfirm({
        ...note,
        cancelText: ft('detail.companionMsg.keepSpot'),
        okText: ft('detail.companionMsg.cancelAnyway'),
      })) return;
      if (!alive.current || currentViewer.current.uid !== uid) return;
    }

    const participants = chosen.map(item => ({
      type: 'companion' as const,
      companionId: item.id,
      companionName: item.name,
    }));
    companionRing.start();
    const latest = await contexts.signup.load(current.event.id ?? publicId, participants);
    if (!alive.current || currentViewer.current.uid !== uid) return;
    if (!isEventVisibleToUser(latest.event, latest.viewer, latest.registrations)) {
      toast.show({ message: ft('detail.signupMsg.unavailable') });
      setCompanionOpen(false);
      return;
    }
    if (latest.event.status === 'ended' || latest.event.status === 'cancelled') {
      toast.show({ message: ft('detail.signupMsg.ended') });
      setCompanionOpen(false);
      return;
    }
    if (latest.event.status === 'upcoming') {
      toast.show({ message: ft('detail.signupMsg.notOpen') });
      return;
    }
    if (!latest.teamSignupAllowed) {
      toast.show({ message: ft('detail.signupMsg.teamOnly') });
      return;
    }
    const invalid = chosen.find(item =>
      !canDetailCompanionSignup(latest.event as LegacyDetailEvent, item.gender));
    if (invalid) {
      toast.show({
        message: localizeSignupMessage(detailCompanionGenderMessage(latest.event, invalid.name), ft),
      });
      return;
    }

    // 先完成俱樂部選擇再寫入，取消選擇不應先取消既有同行者報名。
    const reservationTeamId = chosen.length ? await reservation.chooseSignupTeam(latest.event) : '';
    if (reservationTeamId === null || !alive.current || currentViewer.current.uid !== uid) return;

    let confirmed = 0;
    let waitlisted = 0;
    let cancelled = 0;
    let lateCancelMarked = false;
    let writeAttempted = false;
    let projection: unknown = null;
    try {
      // 照 A _confirmCompanionRegisterUnlocked：先取消再加報（Gemini 審查 P1，原交件順序相反）。
      if (cancelRegistrationIds.length) {
        if (!alive.current || currentViewer.current.uid !== uid) return;
        writeAttempted = true;
        const response = await cancelRegistration({
          eventId: current.event.id ?? publicId,
          userId: uid,
          registrationIds: cancelRegistrationIds,
          kind: 'companion',
          companionToggle: true,
          context: contexts.cancel,
        });
        if (!alive.current) return;
        if (response.deduplicated) {
          toast.show({ message: ft('detail.companionMsg.cancelProcessing') });
          setCompanionOpen(false);
          await refresh(current, true);
          return;
        }
        cancelled = cancelRegistrationIds.length;
        lateCancelMarked = response.lateCancelMarked === true;
        projection = response.event;
      }
      if (chosen.length) {
        if (!alive.current || currentViewer.current.uid !== uid) return;
        writeAttempted = true;
        const response = await registerSelection({
          eventId: current.event.id ?? publicId,
          user: { uid, displayName: currentViewer.current.displayName },
          participants,
          companionToggle: true,
          ...(reservationTeamId ? { preferredTeamReservationTeamId: reservationTeamId } : {}),
        }, false);
        if (!alive.current) return;
        if (response.deduplicated) {
          toast.show({ message: ft('detail.signupMsg.processing') });
          setCompanionOpen(false);
          await refresh(adoptEventProjection(current, projection), true);
          return;
        }
        confirmed = count(response.confirmed);
        waitlisted = count(response.waitlisted);
        projection = response.event ?? projection;
      }
      // 等 ✓ 期間卸載（succeed 回 false）就不再跑後續的關窗、回填、提示。
      if (!(await companionRing.succeed())) return;
      const parts: string[] = [];
      if (confirmed + waitlisted > 0) parts.push(ft('detail.companionMsg.addedCount', { n: confirmed + waitlisted }));
      if (waitlisted > 0) parts.push(ft('detail.companionMsg.waitlistedCount', { n: waitlisted }));
      if (cancelled > 0) parts.push(ft('detail.companionMsg.cancelledCount', { n: cancelled }));
      toast.show({
        message: withLateCancelMarked(
          parts.length
            ? ft('detail.companionMsg.updatedWithParts', { parts: parts.join(ft('detail.companionMsg.partsSeparator')) })
            : ft('detail.companionMsg.updated'),
          lateCancelMarked,
          ft,
        ),
      });
      setCompanionOpen(false);
      await refresh(adoptEventProjection(current, projection));
    } catch (error) {
      companionRing.fail();
      if (!alive.current) return;
      const code = error instanceof SignupError ? error.originalCode : '';
      const messages: Record<string, string> = {
        ALREADY_REGISTERED: ft('detail.companionMsg.alreadyRegistered'),
        EVENT_NOT_FOUND: ft('detail.companionMsg.eventNotFound'),
        EVENT_ENDED: ft('detail.companionMsg.eventEnded'),
        EVENT_CANCELLED: ft('detail.companionMsg.eventCancelled'),
        REG_NOT_OPEN: ft('detail.companionMsg.regNotOpen'),
        GENDER_RESTRICTED: ft('detail.companionMsg.genderRestricted'),
        TEAM_RESTRICTED: ft('detail.companionMsg.teamRestricted'),
        PROFILE_INCOMPLETE: ft('detail.companionMsg.profileIncomplete'),
        ALREADY_CANCELLED: ft('detail.companionMsg.alreadyCancelled'),
        // T-087a 伺服器檢查；文案同伺服器 message（A 原文）
        EVENT_STARTED: ft('detail.companionMsg.eventStarted'),
        EVENT_UNAVAILABLE: ft('detail.signupMsg.unavailable'),
        REQUEST_ID_CONFLICT: ft('detail.companionMsg.requestIdConflict'),
        PARTICIPANT_NOT_ALLOWED: ft('detail.companionMsg.participantNotAllowed'),
        // T-074 同行者加報選隊被伺服器拒絕；沿用本人報名的 locale key。
        TEAM_RESERVATION_TEAM_DENIED: t('events.signup.error.teamReservationDenied'),
        TEAM_RESERVATION_TEAM_NOT_AVAILABLE: t('events.signup.error.teamReservationUnavailable'),
      };
      const errorCode = error instanceof SignupError ? String(error.code || '').replace(/^functions\//, '') : '';
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      // 站長 11-18：通用失敗改成講清楚原因；原「夥伴報名調整失敗，請稍後再試」。
      const fallback = errorCode === 'unavailable' || errorCode === 'deadline-exceeded' || offline
        ? ft('detail.companionMsg.networkError')
        : errorCode === 'unauthenticated'
          ? ft('detail.companionMsg.authExpired')
          : ft('detail.companionMsg.genericFailureWithCode', {
            code: error instanceof SignupError ? displayErrorCode(error) : 'unknown',
          });
      const profileIncomplete = code === 'PROFILE_INCOMPLETE' || code === 'profile_incomplete';
      // 資料不完整是舊帳號的事：送出途中已換人就不提示、不開彈窗（Grok 初審 P3）。其他錯誤照舊提示。
      if (profileIncomplete) {
        void profileRejected(uid, false, () => toast.show({ message: messages.PROFILE_INCOMPLETE || fallback }));
      } else {
        toast.show({ message: messages[code] || fallback });
      }
      // 照 A：部分成功後重讀，避免用舊勾選狀態重送已成功的加報。
      if (writeAttempted) {
        setCompanionOpen(false);
        await refresh(adoptEventProjection(current, projection), true);
      }
    }
  }

  function startCompanion(work: () => Promise<void>): void {
    start(async () => {
      setCompanionBusy(true);
      try {
        await work();
      } finally {
        companionRing.fail();
        if (alive.current) setCompanionBusy(false);
      }
    });
  }

  function profile(uid: string): void {
    if (uid) location.route(`/profile/${encodeURIComponent(uid)}`);
  }

  const noticeToast = notice && (
    <Toast
      key={notice.serial}
      message={t(notice.key, notice.params)}
      onClose={() => setNotice(null)}
    />
  );

  if (phase === 'loading' || accountReset || blockedPending || (provisional && !provisionalReady)) {
    return (
      <EventDetailLoadingShell publicId={publicId} viewer={viewer} goBack={goBack}>
        {noticeToast}
      </EventDetailLoadingShell>
    );
  }

  if (phase === 'error') {
    // ASSUMPTION: A 沒有錯誤頁；沿用 B 重試內容，套用首次載入外框。
    return (
      <EventDetailLoadingShell
        publicId={publicId}
        viewer={viewer}
        goBack={goBack}
        loading={false}
      >
            <h1>{t('events.detailPage.loadError')}</h1>
            <button
              type="button"
              class="outline-btn"
              onClick={() => setReload((value) => value + 1)}
            >
              {t('events.retry')}
            </button>
          {noticeToast}
      </EventDetailLoadingShell>
    );
  }

  if (phase === 'missing' || !snapshot || !event || !openedEvent || !(visible || provisionalReady)) {
    return <EventDetailMissing goBack={goBack} />;
  }


  const confirmedCount = viewer.uid ? count(event.current) : guestConfirmedCount(event);
  // 報名卡與訪客名單摘要顯示實際正取（照 A _getEventActualConfirmedCount）；confirmedCount 只給報名按鈕判斷。
  const displayConfirmedCount = actualConfirmedCount(event);
  const waitlistCount = !viewer.uid && Array.isArray(event.waitlistNames)
    ? event.waitlistNames.length : count(event.waitlist);

  // 照舊版 A `_getDetailAttendanceSummaryCounts`（第 103～123 行）：
  // 尚未展開讀取 registrations 時，`canUseRegistrationRows = false`，以權威計數與 `participantsWithUid` 取大者。
  const summaryConfirmedResult = buildConfirmedRoster(event, snapshot.registrations, {
    canUseRegistrationRows: rosterPhase === 'ready',
  });
  const summaryConfirmedCount = Number.isFinite(summaryConfirmedResult.count)
    ? summaryConfirmedResult.count
    : confirmedCount;
  const summaryWaitlistCount = Math.max(0, count(event.waitlist));

  const state = provisional ? syncIssueButtonState(ft) : getSignupButtonState({
    event: viewer.uid ? openedEvent : { ...openedEvent, current: confirmedCount },
    viewer,
    registrations: actionRegistrations,
    now: new Date(now),
    profile: signupProfile,
    profileLoading,
    historyFailed: historyFailed || regsPending,
    viewerTeamIds: viewer.teamIds,
    authPending: viewer.authPending === true && !authWaitExpired,
  }, ft);
  const maximum = count(event.max);
  const lateHint = provisional ? null : lateCancelHint(event, Date.now(), ft);
  const companionStats = getEventParticipantStats(
    event, rosterPhase === 'ready' ? snapshot.registrations : [],
  );
  const feeEnabled = event.feeEnabled ?? count(event.fee) > 0;
  const fee = feeEnabled ? count(event.fee) : 0;
  // 線上支付預留入口：本人正取＋有收費才出現；金額只算本人與正取同行者（純顯示）。
  const onlinePay = getOnlinePaySummary({
    stateKind: state.kind, fee, provisional, uid: viewer.uid, registrations: owned,
  });
  const allowedGender = event.genderRestrictionEnabled
    && (event.allowedGender === '男' || event.allowedGender === '女')
    ? event.allowedGender : '';
  // 僅代報：只幫夥伴報名、自己沒報名。主按鈕這時是「立即報名」，取消夥伴只能從這裡進去。
  const proxyOnly = ownedCompanions.length > 0
    && ownedCompanions.length === owned.filter(isActiveRegistration).length
    && !['ended', 'cancelled'].includes(effectiveEventStatus(event));
  const requestCancel = () => {
    const current = snapshot;
    if (!current || provisional) return;
    startPrimary(() => cancelFlow.beginCancel({
      event: current.event,
      publicId,
      owned,
      waitlistCount: companionStats.waitlistCount,
    }));
  };
  const cancelModal = cancelFlow.renderModal({
    busy,
    eventTitle: event.title || '',
    onConfirm: ids => {
      const current = snapshot;
      if (!current) return;
      start(() => cancelFlow.confirmCancel({
        event: current.event,
        publicId,
        owned,
      }, ids));
    },
  });
  const editModal = editingDetail && canEditCover && (
    <Suspense fallback={<div role="status">{ft('detail.page.loading')}</div>}>
      <EventFormPostSaveBoundary
        viewer={viewer}
        close={() => {
          if (alive.current) setEditingDetail(false);
        }}
        refresh={() => {
          if (alive.current) setReload(value => value + 1);
        }}
      >
        {(onSaved) => (
          <DetailEventFormModal
            open
            mode="edit"
            existing={{ ...event, _docId: snapshot.eventDocId, docId: snapshot.eventDocId }}
            viewer={viewer}
            onClose={() => setEditingDetail(false)}
            onSaved={onSaved}
          />
        )}
      </EventFormPostSaveBoundary>
    </Suspense>
  );
  if (maskAppOnly(event)) {
    const canCancel = state.action === 'cancel' || (proxyOnly && !provisional && !regsPending && !historyFailed);
    return (
      <>
        <AppOnlyDetail key={event.id} event={event} goBack={goBack}
          autoPrompt={!canCancel && !canEditCover && !provisional && !regsPending && !viewer.authPending}>
          {canCancel || canEditCover ? <>
            {canEditCover && <button type="button" onClick={editDetail}>{lt('編輯活動')}</button>}
            {canCancel && <button type="button" disabled={busy || reservation.busy || refreshFailed || (!proxyOnly && state.disabled)}
              onClick={requestCancel}>{proxyOnly ? ft('detail.signupBtn.cancel') : state.label}</button>}
            {canCancel && lateHint && <div class="detail-late-cancel-hint">{lateHint}</div>}
          </> : null}
        </AppOnlyDetail>
        {cancelModal}
        {editModal}
        {noticeToast}
      </>
    );
  }
  const shownRegistrationIds = new Set<string>();
  const companionItems: CompanionSelectItem[] = companions.map(item => {
    // 照 A regByCompanionId → regByCompanionName；名字只比對沒有 companionId 的舊紀錄（Gemini 審查 P1）。
    const cid = item.id.trim();
    const cname = item.name.trim();
    const reg = owned.find(value => isCompanion(value)
      && String(value.companionId || '').trim() === cid)
      ?? owned.find(value => isCompanion(value)
        && !String(value.companionId || '').trim()
        && cname !== ''
        && String(value.companionName || value.userName || '').trim() === cname);
    if (reg) shownRegistrationIds.add(registrationId(reg));
    return {
      ...item,
      registered: Boolean(reg),
      registrationId: reg ? registrationId(reg) : undefined,
      status: reg ? (reg.status === 'waitlisted' ? 'waitlisted' : 'confirmed') : undefined,
      genderAllowed: canDetailCompanionSignup(event, item.gender),
    };
  });
  // 已報名、但人已經不在「我的夥伴」名單裡：照樣列出來，否則沒有地方可以取消。
  for (const reg of ownedCompanions) {
    const id = registrationId(reg);
    if (shownRegistrationIds.has(id)) continue;
    companionItems.push({
      id: `registration:${id}`,
      name: String(reg.companionName || reg.userName || '').trim(),
      registered: true,
      registrationId: id,
      status: reg.status === 'waitlisted' ? 'waitlisted' : 'confirmed',
      genderAllowed: true,
    });
  }
  const viewCountNum = count(event.viewCount);
  const hasUnregRecords =
    rosterExpanded
    && rosterPhase === 'ready'
    && buildUnregPeopleList(snapshot.attendanceRecords).length > 0;

  return (
    <div class="legacy-ui">
      <section class="page active" id="page-activity-detail">
        <div class="page-header">
          <button
            type="button"
            class="back-btn"
            aria-label={lt('返回', '返回')}
            data-i18n-aria-label="返回"
            onClick={goBack}
          >
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                d="M15 6l-6 6 6 6"
                fill="none"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:.5rem;flex:1;min-width:0">
            <h2 id="detail-title" style="margin:0;min-width:0;flex:1" data-i18n="活動名稱">
              {event.title || t('events.card.untitled')}
              {' '}
              {SHOW_FAVORITES && (
                <>
                  {/* 下一批補：收藏愛心 */}
                  <button
                    type="button"
                    class="fav-heart"
                    data-fav-type="Event"
                    data-fav-id={eventId}
                    title={ft('detail.page.favorite')}
                    aria-label={ft('detail.page.favorite')}
                    onClick={handleUnavailable}
                  >
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="var(--text-muted)"
                      stroke-width="2"
                    >
                      <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z" />
                    </svg>
                  </button>
                </>
              )}
            </h2>
            {!provisional && <EventDetailHeaderActions context={operateCtx} event={event} eventDocId={snapshot.eventDocId} staffTeamIds={staffTeamIds} viewCount={mergeViewCount(viewCountNum, detailViewCount)} onReload={() => setReload(value => value + 1)} onRefresh={refreshDetailHeader} onOpenLog={openDetailLog} />}
          </div>
        </div>

        <EventDetailCover
          event={event}
          canEdit={canEditCover}
          onEdit={editDetail}
          quickAction={coverQuickAction}
          onQuickAction={(ring) => {
            void runQuickAction(ring);
          }}
        />

        <div class="detail-body" id="detail-body">
          <EventDetailInfoSection
            event={openedEvent}
            confirmedCount={displayConfirmedCount}
            waitlistCount={waitlistCount}
            nowMs={now}
            roles={roles}
            teamSplitSlot={provisional ? null : (
              <TeamSplitPanel
                event={event}
                registrations={teamDisplayRegistrations}
                showCounts={Boolean(viewer.uid)}
                busyAction={teamBusyAction}
                context={operateCtx}
                onAction={action => { runTeamBatch(action).catch(() => {}); }}
              />
            )}
            teamReservationReleaseSlot={provisional ? null : <HostTeamReservationList teams={reservation.releasable} disabled={busy || reservation.busy || refreshFailed} onRelease={reservation.openRelease} />}
            onOpenProfile={profile}
            onContactHost={() => {
              // 照 A contactEventOrganizer；身分只認 UID。
              const uid = (event.creatorUid || '').trim();
              if (uid) profile(uid);
              else toast.show({ message: ft('detail.page.hostNotFound') });
            }}
            onOpenTeam={(teamId) => {
              location.route(`/teams/${encodeURIComponent(teamId)}`);
            }}
          />

          <div class="detail-action-zone">
            {/* 列表快取先畫時只留主按鈕（同步中）與重試；夥伴、分享、掃碼、選隊、名單、管理等伺服器資料到齊才出現。 */}
            {!provisional && <div class="detail-action-toolbar">
              <div
                class={`signup-glow-wrap${companionBusy ? ' loading' : ''}`}
                style="--glow-c:#2563eb;--glow-c-light:#60a5fa"
              >
                <div class="signup-glow-border" />
                <div class="signup-glow-shadow" />
                <div class="signup-flipper">
                  <button
                    type="button"
                    class={`detail-toolbar-btn companion-signup-toolbar-action${proxyOnly ? ' is-edit' : ''}`}
                    disabled={busy || refreshFailed}
                    aria-busy={companionBusy ? 'true' : undefined}
                    aria-disabled={companionBusy ? 'true' : undefined}
                    onClick={() => {
                      // 伺服器同樣會以 PROFILE_INCOMPLETE 擋夥伴報名：先開完善資料。
                      if (viewer.uid && missingSignupProfile(signupProfile?.gate, event, false).length) void openProfileEditor({ includesSelf: false });
                      else startCompanion(openCompanionSelect);
                    }}
                  >
                    {ft(proxyOnly ? 'detail.page.editCompanions' : 'detail.page.addCompanions')}
                    {companionBusy && <span class="fcb-sr-only">{ft('detail.page.processingParens')}</span>}
                  </button>
                </div>
                <div class="signup-loading-hint">
                  <div class="mini-spinner" />
                  <span class="mini-text">{ft('detail.page.writing')}</span>
                </div>
              </div>
              <EventDetailToolbarActions
                event={event}
                loggedIn={Boolean(viewer.uid)}
                registrations={teamSplitEnabled ? teamDisplayRegistrations : snapshot.registrations}
                viewerUid={viewer.uid}
                viewerRegistrations={owned}
                canScan={() => Boolean(
                  currentViewer.current.uid
                  && canManageDetailAttendanceRecords(currentViewer.current, snapshot.event)
                )}
                onScan={() => {
                  location.route(`/checkin?eventId=${encodeURIComponent(eventId)}`);
                }}
              />
            </div>}

            {!provisional && <TeamSelectUI
              event={event}
              registrations={teamDisplayRegistrations}
              selectedKey={selectedTeamKey}
              onSelect={setSelectedTeamKey}
            />}

            {onlinePay && (
              <div class="detail-action-primary">
                <OnlinePayButton onClick={() => setOnlinePayOpen(true)} />
              </div>
            )}
            <div class="detail-action-primary" id="detail-action-primary">
              <EventDetailPrimaryButton
                state={state}
                disabled={state.disabled || busy || reservation.busy || refreshFailed}
                busy={busy}
                running={primaryBusy}
                settle={settle}
                teamReservation={reservation.action && !provisional ? {
                  ...reservation.action,
                  busy: reservation.busy,
                  doneSerial: teamDoneSerial,
                  disabled: rosterSubmitting,
                  onClick: () => reservation.open(reservation.action?.preferredTeamId),
                } : null}
                onClick={() => {
                  // 列表快取先畫期間一律不動作（顧問 §3.231 P3；平常已由 disabled 擋，這裡多一層保險）。
                  if (provisional) return;
                  if (state.action === 'signup' || state.action === 'earlyBird' || state.action === 'login') tally('fl_signup_2');
                  if (state.action === 'cancel') {
                    requestCancel();
                  }
                  else if (state.action === 'signup') startPrimary(() => beginSelfSignup({}));
                  else if (state.action === 'earlyBird') {
                    startPrimary(() => beginSelfSignup({ earlyBird: true }));
                  } else if (state.action === 'login') start(login);
                  else if (state.action === 'completeProfile') void openProfileEditor();
                  else if (state.action === 'explain' && state.messageText) {
                    toast.show({ message: state.messageText });
                  }
                }}
              />
            </div>
            {!provisional && viewer.uid && (state.kind === 'cancel' || state.kind === 'cancelWaitlist') && (
              <IosPushPromptSlot uid={viewer.uid} waitlisted={state.kind === 'cancelWaitlist'} />
            )}
            {/* 臨時取消時限小字：只用伺服器讀回的活動文件（provisional 期間不畫，FC 計畫書 §3.2／§3.3 第 4 項）。 */}
            {lateHint && <div class="detail-late-cancel-hint" id="detail-late-cancel-hint">{lateHint}</div>}

            {historyFailed && !refreshFailed && (
              <div role="alert" style="margin-top:.5rem">
                <span>{t('events.detailPage.historyError')}</span>
                <button
                  type="button"
                  class="outline-btn"
                  disabled={busy}
                  onClick={() => setReload((value) => value + 1)}
                >
                  {t('events.retry')}
                </button>
              </div>
            )}

            {refreshFailed && (
              <div role="alert" style="margin-top:.5rem">
                <span>{t('events.detailPage.refreshError')}</span>
                <button
                  type="button"
                  class="outline-btn"
                  disabled={busy}
                  onClick={() => start(() => refresh(snapshot), true)}
                >
                  {t('events.retry')}
                </button>
              </div>
            )}
          </div>

          {provisional ? null : !viewer.uid ? (
            <GuestRosterSections
              event={event}
              eventId={eventId}
              expanded={rosterExpanded}
              onExpand={() => setRosterState({ expanded: true, phase: 'ready' })}
              onOpenProfile={profile}
              max={maximum}
              confirmedCount={displayConfirmedCount}
              waitlistCount={waitlistCount}
            />
          ) : (
            <section
              aria-label={t('events.detailPage.roster')}
              aria-busy={rosterExpanded && rosterPhase === 'loading'}
            >
              <div class="detail-section">
                <div id="detail-attendance-table">
                  {!rosterExpanded ? (
                    <DetailAttendanceSummary
                      eventId={eventId}
                      confirmedCount={summaryConfirmedCount}
                      waitlistCount={summaryWaitlistCount}
                      max={maximum}
                      hideMax={presetCountOf(event) > 0}
                      canManage={canManageRoster}
                      canViewRecords={canViewAttendanceDetails}
                      disabled={busy || reservation.busy || refreshFailed}
                      onOpen={handleOpenDetailAttendanceRecords}
                      onPrefetch={prefetchDetailAttendanceRecords}
                      confirmedPeople={guestEventPeople(event, 'participants')}
                      waitlistPeople={guestEventPeople(event, 'waitlistNames')}
                      roles={roles}
                      genderOf={(uid) => {
                        try {
                          return getCachedUserGender(uid);
                        } catch {
                          return undefined;
                        }
                      }}
                    />
                  ) : rosterPhase === 'loading' ? (
                    <DetailAttendanceLoading
                      canManage={canManageRoster}
                      canViewRecords={canViewAttendanceDetails}
                    />
                  ) : rosterPhase === 'error' ? (
                    <div role="alert">
                      <div>{t('events.detailPage.rosterError')}</div>
                      {!refreshFailed && (
                        <button
                          type="button"
                          class="outline-btn"
                          disabled={busy}
                          onClick={() => { retryRoster().catch(() => {}); }}
                        >
                          {t('events.retry')}
                        </button>
                      )}
                    </div>
                  ) : rosterPhase === 'ready' ? (<>
                    {attendanceMissing && (
                      <div role="alert" class="evd-attendance-error">
                        <div>{t('events.detailPage.attendanceError')}</div>
                        {!refreshFailed && (
                          <button
                            type="button"
                            class="outline-btn"
                            disabled={busy}
                            onClick={() => { retryRoster().catch(() => {}); }}
                          >
                            {t('events.retry')}
                          </button>
                        )}
                      </div>
                    )}
                    <AttendanceRosterTable
                      event={event}
                      canAdjustTeamReservation={reservation.canAdjustTeam}
                      onAdjustTeamReservation={reservation.open}
                      registrations={snapshot.registrations}
                      attendanceRecords={snapshot.attendanceRecords}
                      roles={roles}
                      lateCancelTags={lateCancelTags}
                      onOpenProfile={profile}
                      canManage={canManageRoster}
                      canViewNoShow={canViewNoShow}
                      noShowData={noShowData}
                      canRemoveConfirmed={canRemoveConfirmed}
                      rosterContext={operateCtx}
                      demotePendingKeys={rosterStatusActions.demotePendingKeys}
                      onDemoteParticipant={person => {
                        rosterStatusActions.perform('demote', {
                          userId: person.uid, name: person.name || person.displayName,
                          isCompanion: person.isCompanion,
                        }).catch(() => show('events.roster.statusFailed'));
                      }}
                      publicRosterOnly={publicRosterOnly}
                      editing={rosterEditing}
                      submitting={rosterSubmitting || reservation.busy}
                      finishRing={rosterRing}
                      onStartEdit={handleStartRosterEdit}
                      onCloseEdit={() => { handleCloseRosterEdit().catch(() => {}); }}
                      onKickParticipant={(person) => { handleKickParticipant(person).catch(() => {}); }}
                      getRowSelection={instantSave.getRowSelection}
                      inFlightKeys={instantSave.inFlightKeys}
                      savedFlashKeys={instantSave.savedFlashKeys}
                      failedFlashKeys={instantSave.failedFlashKeys}
                      onToggleCheckbox={instantSave.onToggleCheckbox}
                      onChangeNote={instantSave.onChangeNote}
                      canPickTeam={!provisional && canManageTeamSplit(operateCtx, event)}
                      onPickTeam={(regDocId, teamKey) => { runTeamPickAction(regDocId, teamKey).catch(() => {}); }}
                    />
                  </>) : null}
                </div>
                <PresetRosterNote event={event} />
              </div>
              <div
                class="detail-section"
                id="detail-unreg-section"
                style={hasUnregRecords ? '' : 'display:none'}
              >
                <div id="detail-unreg-table">
                  {hasUnregRecords && (
                    <UnregRosterTable
                      eventId={eventId}
                      eventDocId={snapshot.eventDocId}
                      eventTitle={event.title || t('events.card.untitled')}
                      attendanceRecords={snapshot.attendanceRecords}
                      canManage={canManageRoster}
                      operatorUid={viewer.uid}
                      operatorName={viewer.displayName || undefined}
                      onReloadAttendance={reloadAttendanceOnly}
                      onToast={(message) => {
                        toast.show({ message });
                      }}
                    />
                  )}
                </div>
              </div>
              <div id="detail-waitlist-container">
                {rosterExpanded && rosterPhase === 'ready' && (
                  <WaitlistRosterTable
                    editing={rosterEditing}
                    submitting={rosterSubmitting || reservation.busy}
                    rosterContext={operateCtx}
                    promotePendingKeys={rosterStatusActions.promotePendingKeys}
                    onPromoteParticipant={item => {
                      rosterStatusActions.perform('promote', {
                        userId: item.userId, name: item.name,
                      }).catch(() => show('events.roster.statusFailed'));
                    }}
                    event={event}
                    registrations={snapshot.registrations}
                    roles={roles}
                    lateCancelTags={lateCancelTags}
                    onOpenProfile={profile}
                  />
                )}
              </div>
            </section>
          )}

          {/* 照 A _renderDetailComments；M-093 在詳情 ready 後才載入留言。 */}
          <div id="detail-comments-container">
            <Suspense fallback={
              <div class="detail-section event-comments-section">
                <div class="detail-section-title">{ft('detail.page.comments')}</div>
                <div class="reg-loading">{ft('detail.page.commentsLoading')}</div>
              </div>
            }>
              <EventCommentsSection
                event={event}
                eventDocId={snapshot.eventDocId}
                viewer={viewer}
                canLoad={phase === 'ready' && !provisional}
              />
            </Suspense>
          </div>
        </div>

        {reservation.dialogs}
        {companionOpen && (
          <Suspense fallback={null}>
            <DetailCompanionSelectModal
              open
              eventTitle={event.title || ''}
              feeEnabled={feeEnabled}
              fee={fee}
              remaining={companionStats.remainingCount}
              max={companionStats.maxCount}
              genderDetailText={allowedGender
                ? (allowedGender === '男' ? ft('detail.page.maleOnly') : ft('detail.page.femaleOnly')) : ''}
              items={companionItems}
              editing={proxyOnly}
              busy={busy}
              ring={companionRing}
              onClose={() => { if (!busy) setCompanionOpen(false); }}
              onConfirm={selection => startCompanion(() => confirmCompanions(selection))}
            />
          </Suspense>
        )}
        {onlinePayOpen && onlinePay && (
          <Suspense fallback={null}>
            <DetailOnlinePayModal summary={onlinePay} onClose={() => setOnlinePayOpen(false)} />
          </Suspense>
        )}
        {cancelModal}
        {linePromptOpen && (
          <Suspense fallback={null}>
            <DetailLineNotifyPrompt
              open
              onClosed={() => { if (alive.current) setLinePromptOpen(false); }}
              onBind={() => start(bindNotify)}
            />
          </Suspense>
        )}
        {detailLogOpen && canShowDetailLog && (
          <Suspense fallback={<div role="status">{ft('detail.page.loading')}</div>}>
            <DetailEventRegLogModal
              eventId={eventId}
              eventDocId={snapshot.eventDocId}
              cachedRegistrations={snapshot.registrations as readonly RegLogRegistration[]}
              onClose={() => setDetailLogOpen(false)}
            />
          </Suspense>
        )}
        {deleteOpen && (
          <DeleteEventConfirmDialog
            title={String(event.title ?? '')}
            busy={deleteBusy}
            onCancel={() => setDeleteOpen(false)}
            onConfirm={() => {
              void confirmDeleteDetail();
            }}
          />
        )}
        {editModal}
        {profileEditor && currentViewer.current.uid === profileEditor.uid && (
          <profileEditor.editors.FirstLoginEditor
            key={profileEditor.uid}
            uid={profileEditor.uid}
            profile={profileEditor.profile}
            needs={profileEditor.needs}
            onClose={() => setProfileEditor(null)}
            onSaved={patch => afterProfileSaved(profileEditor.uid, patch)}
          />
        )}
        {noticeToast}
      </section>
    </div>
  );
}
