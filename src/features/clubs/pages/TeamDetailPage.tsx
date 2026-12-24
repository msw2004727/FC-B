import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isIosApp } from '@/core/android-app';
import { tally } from '@/core/tally';
import { useLocation, useRoute } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { COURSES_ENABLED } from '@/features/education/flags';
import { getLastKnownAuthUid } from '@/data/auth';
import { getCurrentLocale, lt, useT } from '@/i18n/i18n';
import { appConfirm } from '@/ui/AppConfirm';
import { Text } from '@/ui/Text';
import { toast } from '@/ui/Toast';
import { useActionRingControl } from '@/ui/action-ring';
import { useViewer, requestViewerRefresh, useSettledViewerRole, type ViewerView } from '@/features/profile/data/viewer';
import { getEventsRepo } from '@/features/events/data/events-repo';
import {
  loadEventFormModal,
  type EventFormModalComponent,
} from '@/features/home/data/event-form-loader';
import { useCreateEventEntry } from '@/features/events/components/event-form/use-create-event-entry';
import { useEventFormPostSave } from '@/features/events/components/event-form/use-event-form-post-save';
import { getSportKeySafe } from '@/features/events/data/sports';
import { loadViewerRegistrations } from '@/features/events/data/viewer-registrations';
import { getVisibleEvents } from '@/features/events/data/visibility';
import type { EventDoc, RegistrationDoc } from '@/features/events/data/types';
import { copyToClipboard } from '@/features/events/data/activity-share';
import { buildShareUrl } from '@/features/events/data/event-share-builders';
import { loadTeam, loadTeamMembers, peekCachedTeam } from '../data/teams-repo';
import { loadClubCompStats } from '../data/club-comp-stats';
import { clubCompTeamDocId } from '../data/club-comp-members';
import { getTeamGroupEvents } from '../data/club-activities';
import { useClubCompRows } from '../components/legacy/use-club-comp-rows';
import { loadPublicCourseCount } from '../data/club-course-count';
import { clubWinRate, type ClubCompStats } from '../comp-stats/club-comp-view';
import { readTeamDetailCache, writeTeamDetailCache } from '../data/team-detail-cache';
import { clearJoinGroupId, JoinRequestBlockedError, leaveTeam, requestTeamJoin } from '../data/membership';
import {
  buildTeamRoster,
  // ASSUMPTION: 未附 import 區塊，此具名 import 為獨立一行且僅供原 canManageRoster 使用。
  getTeamFutureEvents,
  getTeamMemberCount,
  getTeamPrimaryAction,
  getTeamStaffIdentity,
  isTeamDetailSectionVisible,
} from '../data/team-detail-model';
import { deleteTeamViaCallable } from '../data/teams-admin-write';
import { getTransferCandidates, resolveTransferTeamId } from '../data/team-transfer';
import {
  canCreateClubEvent,
  canDeleteTeam,
  canEditTeamSettings,
  canShowInviteQr,
  canTransferCaptain,
  resolveClubDetailAccess,
} from '../club-policy';
import { buildTeamThemeVars } from '../data/team-theme-palette';
import type { TeamDoc, TeamMember } from '../data/types';
import {
  clearPendingJoin,
  getSessionJoinState,
  getSessionJoinHoursLeft,
  loginForClubs,
  rememberPendingJoin,
} from './clubs-session';
import {
  TeamDetailV2Header,
  getTeamDetailCategory,
  type V2TabDef,
  type V2TabKey,
} from '../components/legacy/TeamDetailV2Header';
import { TeamDetailV2Panels } from '../components/legacy/TeamDetailV2Panels';
import {
  getRememberedTeamTab,
  rememberTeamTab,
} from '../components/legacy/team-detail-tab-memory';
import { TeamInviteQrOverlay } from '../components/legacy/TeamInviteQrOverlay';
import { TeamSettingsModal } from '../components/legacy/TeamSettingsModal';
import { SubgroupInviteAcceptDialog } from '../components/legacy/SubgroupInviteAcceptDialog';
import { capturePendingSgiFromLocation, readPendingSgi } from '../data/subgroup-invites';
import {
  loadTeamFormModal,
  type TeamFormModalComponent,
} from '../components/legacy/team-form-loader';
import { useTeamImageUpload } from '../components/legacy/use-team-image-upload';
import { PageSpinner } from '@/ui/PageSpinner';
import { TeamJoinReviewSheet } from '../components/legacy/TeamJoinReviewSheet';
import { loadSubgroupDict, makeSubgroupT, useSubgroupT } from '../subgroups-i18n';
import { readJoinReviewDeepLink, useJoinReview } from './use-join-review';
import '../legacy/team.css';
import '../legacy/team-detail-v2.css';
import '../legacy/team-detail-poster.css';
import '../legacy/team-theme.css';

type Resource<T> =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; value: T };

interface EventResource {
  events: EventDoc[];
  registrations: RegistrationDoc[];
}

/** 先顯示快取後，伺服器俱樂部文件最多等這麼久；逾時走既有「載入失敗＋重試」。 */
export const TEAM_DETAIL_PROVISIONAL_TIMEOUT_MS = 8_000;

/** 俱樂部活動區的資料：進行中活動（30 秒內可沿用）＋本人報名。只需要 uid，不需要俱樂部文件。 */
function fetchTeamEvents(uid: string | null, reuseActiveIfFresh: boolean): Promise<EventResource> {
  const repo = getEventsRepo();
  return Promise.all([
    repo.loadEventsStatic({
      terminalMode: 'none',
      ...(reuseActiveIfFresh ? { reuseActiveIfFresh: true } : {}),
    }).then(() => repo.getSnapshot().active),
    uid ? loadViewerRegistrations(uid) : Promise.resolve<RegistrationDoc[]>([]),
  ]).then(([events, registrations]) => ({ events, registrations }));
}

/** 課程開關關著時，iPhone App 內不出占位頁籤，頁首課程數也不顯示；其他環境不變。 */
const coursesShown = (): boolean => COURSES_ENABLED || !isIosApp();

/**
 * C1 頁籤：頁籤不帶數字徽章。「賽事」頁籤所有俱樂部一律出現（含自建），放在成員之後，取代舊「戰績」
 * （第二期，站長 12-07；舊戰績看 teams.wins 且只在有資料、非自建時出，T-090 這條隨俱樂部統一案作廢）。「動態」頁籤站長 12-03 定案新站不出。
 * 課程（K1）：教學標籤＋課程區塊可見就出頁籤，不分誰建的。課程開關 COURSES_ENABLED 關著時頁籤照樣出，
 * 內容換成「課程重新設計中」占位（不載入課程頁面）；頁首課程數仍會讀公開課程（站長 12-22，只載入資料模組）；取代原本「開關關著就不出頁籤」（站長 12-07，舊站下線）。
 */
function getTabsForTeam(team: TeamDoc): V2TabDef[] {
  const tabs: V2TabDef[] = [{ key: 'overview', label: '總覽' }];
  // 課程頁籤取代 T-090「自建俱樂部不出課程頁籤」這一項：站長 12-07「只要分類是教學就出現頁籤，不分誰建的」。
  if (coursesShown() && isTeamDetailSectionVisible(team, 'courses')) {
    tabs.push({ key: 'courses', label: '課程' });
  }
  if (isTeamDetailSectionVisible(team, 'events')) {
    tabs.push({ key: 'events', label: '活動' });
  }
  if (isTeamDetailSectionVisible(team, 'members')) {
    tabs.push({ key: 'members', label: '成員' });
  }
  tabs.push({ key: 'comp', label: '賽事' });
  // 站長 12-03：新站拿掉「動態」頁籤（舊站俱樂部貼文），資料不刪；動態面板因此不會再顯示。
  return tabs;
}

type CourseTabComponent = typeof import('@/features/education/components/CourseTab').CourseTab;

/** 課程頁籤按需載入（只有開關打開、切到課程頁籤才下載課程程式與字典）。 */
function LazyCourseTab(props: Parameters<CourseTabComponent>[0]): JSX.Element {
  const t = useT();
  const [Comp, setComp] = useState<CourseTabComponent | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    import('@/features/education/components/CourseTab')
      .then((m) => {
        if (alive) setComp(() => m.CourseTab);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);
  if (Comp) return <Comp {...props} />;
  return (
    <div class="td-v2-empty" role={failed ? 'alert' : undefined}>
      <div>{t(failed ? 'common.error' : 'common.loading')}</div>
      {failed ? (
        <button type="button" class="primary-btn small" style="margin-top:8px" onClick={() => setAttempt((v) => v + 1)}>
          {t('common.retry')}
        </button>
      ) : null}
    </div>
  );
}

function ShellState({
  teamId,
  children,
}: {
  teamId: string;
  children: JSX.Element;
}): JSX.Element {
  return (
    <div class="legacy-ui">
      <section class="page active td-v2-active" id="page-team-detail">
        <div class="detail-body" id="team-detail-body">
          <div class="td-v2-shell" data-team-id={teamId}>
            <div class="td-v2-content">{children}</div>
          </div>
        </div>
      </section>
    </div>
  );
}

function TeamDetailContent({
  id,
  viewer,
}: {
  id: string;
  viewer: ViewerView;
}): JSX.Element {
  const t = useT();
  const location = useLocation();
  // §3.233 ④：同帳號上次讀到的俱樂部文件先顯示（只記憶體）；伺服器結果到齊前所有寫入、權限入口鎖住。
  const [initialCached] = useState<TeamDoc | null>(() => {
    const authUid = getLastKnownAuthUid();
    const uid = viewer.uid ?? null;
    if (authUid !== uid || resolveClubDetailAccess(viewer, authUid) !== 'allowed') return null;
    return readTeamDetailCache(uid, id);
  });
  const [teamState, setTeamState] = useState<Resource<TeamDoc | null>>(
    initialCached ? { status: 'ready', value: initialCached } : { status: 'loading' },
  );
  const [provisional, setProvisional] = useState(initialCached !== null);
  const provisionalRef = useRef(provisional);
  provisionalRef.current = provisional;
  const [membersState, setMembersState] = useState<Resource<TeamMember[] | null>>({
    status: 'loading',
  });
  const [eventsState, setEventsState] = useState<Resource<EventResource>>({ status: 'loading' });
  const [teamAttempt, setTeamAttempt] = useState(0);
  const [memberAttempt, setMemberAttempt] = useState(0);
  const [eventAttempt, setEventAttempt] = useState(0);
  // 站內信「前往審核」深連結（?tab=members&review=1，plan §10.11）：開頁時讀一次，權限判定後才從網址拿掉。
  const [reviewLink] = useState(() => readJoinReviewDeepLink());
  const [pickedTab, setPickedTab] = useState<V2TabKey | null>(
    reviewLink.review && reviewLink.tab === 'members' ? 'members' : null,
  );
  const shellRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  // 退出俱樂部送出中（確認後才設）：只讓退出圖示鈕轉圈，其他鈕照舊由 busy 停用
  const [leaving, setLeaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  // 小組邀請連結（?sgi=）：入口導向後由 TeamDetailPage 暫存，這裡等登入且俱樂部讀到後才讀取並開確認彈窗。
  const [pendingSgi, setPendingSgi] = useState<string | null>(null);
  // 單一狀態確保設定與基本資料表單不會同時掛載。
  const [teamOverlay, setTeamOverlay] = useState<'settings' | 'edit-basic' | null>(null);
  const [TeamForm, setTeamForm] = useState<TeamFormModalComponent | null>(null);
  const [EventForm, setEventForm] = useState<EventFormModalComponent | null>(null);
  const [, setPendingRevision] = useState(0);
  const alive = useRef(true);
  const actionLock = useRef(false);
  // 「加入俱樂部」進度環：確認後送出申請才轉，成功打勾後展開成「審核中」。
  const joinRing = useActionRingControl();
  const teamSequence = useRef(0);
  const memberSequence = useRef(0);
  const eventSequence = useRef(0);
  // 提早開始的活動讀取（顧問 §3.233 ②甲）：只在列表快取已知這隊顯示活動區時，與 loadTeam 同時發；不顯示任何舊資料。
  const eventsPrefetch = useRef<{ key: string; promise: Promise<EventResource> } | null>(null);
  // M-119：照 A team-detail.js:997-1000。存取只走 resolveClubDetailAccess。
  // pending：不讀資料、不要求登入（含 auth 已是字串但 viewer 還沒 uid）。login-required 才出閘門。
  const access = resolveClubDetailAccess(viewer, getLastKnownAuthUid());

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    // 只有 allowed 才讀俱樂部。uid 或 access 變了就依相依項重跑。
    if (access !== 'allowed') return;
    const sequence = ++teamSequence.current;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (provisionalRef.current) {
      // 先顯示快取時不打回載入中；8 秒沒回來走既有「載入失敗＋重試」，晚到的結果照常收尾。
      timer = setTimeout(() => {
        timer = null;
        if (cancelled || sequence !== teamSequence.current || !provisionalRef.current) return;
        setProvisional(false);
        setTeamState({ status: 'error' });
      }, TEAM_DETAIL_PROVISIONAL_TIMEOUT_MS);
    } else {
      setTeamState({ status: 'loading' });
    }
    // 列表快取說這隊的活動區是開的，才提早讀活動；沒讀過列表（直接開連結）照舊等俱樂部文件。讀取次數不增加。
    // 俱樂部文件失敗後按重試（teamAttempt > 0）：沿用已發出的那一次，不重發也不丟（MiMo P1-1：避免多讀）。
    if (teamAttempt === 0) {
      eventsPrefetch.current = null;
      const cachedTeam = peekCachedTeam(id);
      if (cachedTeam && isTeamDetailSectionVisible(cachedTeam, 'events')) {
        const promise = fetchTeamEvents(viewer.uid, true);
        promise.catch(() => undefined);
        eventsPrefetch.current = { key: `${id}|${viewer.uid ?? ''}`, promise };
      }
    }
    loadTeam(id).then(
      (loaded) => {
        if (cancelled || sequence !== teamSequence.current) return;
        const normalized = loaded
          ? { ...loaded, id: String(loaded.id || loaded._docId || id).trim() }
          : null;
        // 伺服器說活動區關閉或查無俱樂部：丟掉提早讀，之後若在設定裡打開活動區要重新讀（MiMo P3-1）。
        if (!normalized || !isTeamDetailSectionVisible(normalized, 'events')) eventsPrefetch.current = null;
        if (timer !== null) clearTimeout(timer);
        writeTeamDetailCache(viewer.uid ?? null, id, normalized);
        setProvisional(false);
        setTeamState({ status: 'ready', value: normalized });
      },
      () => {
        if (!cancelled && sequence === teamSequence.current) {
          if (timer !== null) clearTimeout(timer);
          // 讀取失敗也撤掉快取（MiMo P1-1，保守處理）：下次回訪改等伺服器，不再先顯示可能已失效的內容。
          writeTeamDetailCache(viewer.uid ?? null, id, null);
          setProvisional(false);
          setTeamState({ status: 'error' });
        }
      },
    );
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [id, teamAttempt, access, viewer.uid]);

  const team = teamState.status === 'ready' ? teamState.value : null;
  const teamId = String(team?.id ?? id).trim();
  const teamRef = useRef<TeamDoc | null>(team);
  teamRef.current = team;
  const membersKey = team
    ? JSON.stringify([
        team.id ?? team._docId ?? '',
        team.captainUid ?? '',
        Array.isArray(team.leaderUids) ? team.leaderUids : [],
        team.leaderUid ?? '',
        Array.isArray(team.coachUids) ? team.coachUids : [],
      ])
    : '';
  const imageUpload = useTeamImageUpload({
    team,
    viewer,
    onSaved: () => reloadTeamSilently(),
  });
  const createEntry = useCreateEventEntry(viewer);
  // 角色確定且完整 viewer 已到（登入當下的暫時最小權限 role 固定是 user，admin 會對不上）才算讀完。
  const settledRole = useSettledViewerRole(viewer.uid);
  const joinReview = useJoinReview({
    team,
    viewer,
    enabled: !!team && !provisional && !!viewer.uid,
    deepLink: reviewLink.review,
    roleReady: settledRole !== null && settledRole === viewer.role,
    onMembershipChanged: () => setMemberAttempt((v) => v + 1),
  });
  const reviewT = useSubgroupT(joinReview.canReview);
  const onFormSaved = useEventFormPostSave({
    viewer,
    close: createEntry.closeForm,
    refresh: () => setEventAttempt((v) => v + 1),
  });
  const eventFormOpen = createEntry.formOpen;
  const closeEventForm = createEntry.closeForm;
  useEffect(() => {
    if (!eventFormOpen || EventForm) return undefined;
    let alive = true;
    loadEventFormModal().then(
      (component) => {
        if (alive) setEventForm(() => component);
      },
      () => {
        if (!alive) return;
        toast.show({ message: t('clubs.actionError'), tone: 'error' });
        closeEventForm();
      },
    );
    return () => {
      alive = false;
    };
  }, [eventFormOpen, EventForm, closeEventForm, t]);
  useEffect(() => {
    if (teamOverlay !== 'edit-basic' || TeamForm) return undefined;
    let alive = true;
    loadTeamFormModal().then(
      (component) => {
        if (alive) setTeamForm(() => component);
      },
      () => {
        if (!alive) return;
        toast.show({ message: t('clubs.actionError'), tone: 'error' });
        setTeamOverlay(null);
      },
    );
    return () => {
      alive = false;
    };
  }, [teamOverlay, TeamForm, t]);
  const canCreateEvent = canCreateClubEvent(viewer, team);
  // 同一批資料切換頁籤或開啟 overlay 時保留 events 與日期 Set 的參照。
  // 先過可見性檢查，再分成俱樂部專屬與俱樂部團報兩份（站長 12-22）。
  const viewableEvents = useMemo(
    () => eventsState.status === 'ready'
      ? getVisibleEvents(eventsState.value.events, viewer, eventsState.value.registrations)
      : [],
    [eventsState, viewer],
  );
  const visibleEvents = useMemo(() => getTeamFutureEvents(teamId, viewableEvents), [teamId, viewableEvents]);
  const groupEvents = useMemo(() => getTeamGroupEvents(team, teamId, viewableEvents), [team, teamId, viewableEvents]);
  const showMembers = !!team && isTeamDetailSectionVisible(team, 'members');
  const showEvents = !!team && isTeamDetailSectionVisible(team, 'events');
  const showInfo = !!team && isTeamDetailSectionVisible(team, 'info');
  // T-090h：轉移主席的候選人取自成員名單；成員與資訊都隱藏時，能轉移的人開設定才讀名單。
  const needMembers = showMembers || showInfo
    || (teamOverlay === 'settings' && canTransferCaptain(viewer, team));

  useEffect(() => {
    const sequence = ++memberSequence.current;
    let cancelled = false;
    setMembersState({ status: 'loading' });
    // 成員名單含他人資料：先顯示快取期間不讀也不畫，等伺服器的俱樂部文件回來（§3.233 ④）。
    if (!teamRef.current || !needMembers || provisional) return;

    loadTeamMembers(teamRef.current).then(
      (members) => {
        if (!cancelled && sequence === memberSequence.current) {
          setMembersState({ status: 'ready', value: members });
        }
      },
      () => {
        if (!cancelled && sequence === memberSequence.current) {
          setMembersState({ status: 'error' });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [membersKey, needMembers, viewer.uid, memberAttempt, provisional]);

  useEffect(() => {
    const sequence = ++eventSequence.current;
    let cancelled = false;
    setEventsState({ status: 'loading' });
    if (!teamId || !showEvents) return;

    // 第一次載入沿用 30 秒內已成功的 active（上限 200 筆），避免從首頁或列表再查一次。
    // 重試與開團後刷新（eventAttempt > 0）不沿用，新活動才不會被快取擋到。
    const reuseActiveIfFresh = eventAttempt === 0;
    const prefetched = eventsPrefetch.current;
    eventsPrefetch.current = null;
    const task = reuseActiveIfFresh && prefetched && prefetched.key === `${id}|${viewer.uid ?? ''}`
      ? prefetched.promise
      : fetchTeamEvents(viewer.uid, reuseActiveIfFresh);
    task.then(
      (value) => {
        if (!cancelled && sequence === eventSequence.current) {
          setEventsState({ status: 'ready', value });
        }
      },
      () => {
        if (!cancelled && sequence === eventSequence.current) {
          setEventsState({ status: 'error' });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [teamId, showEvents, viewer.uid, eventAttempt]);

  // 俱樂部層級賽事數據（第二期）：一頁讀一次 clubCompStats，頁首與賽事頁籤共用；所有人可讀、不含任何帳號。
  // 連同俱樂部文件 id 一起存，切換俱樂部後第一幀不會用上一隊的數字。
  // 讀不到時數字當沒有紀錄，但 ok=false，頁首不可說「尚未完賽」。
  const compTeamDocId = team ? clubCompTeamDocId(team) : '';
  const [compState, setCompState] = useState<{ key: string; stats: ClubCompStats | null; ok: boolean } | null>(null);
  const currentComp = compState && compState.key === compTeamDocId ? compState : null;
  const compStats = currentComp?.stats ?? null;
  const { rows: compRows, loadDocs: loadCompDocs } = useClubCompRows(compStats);
  useEffect(() => {
    if (!compTeamDocId) return undefined;
    let cancelled = false;
    loadClubCompStats(compTeamDocId).then(
      (stats) => {
        if (!cancelled) setCompState({ key: compTeamDocId, stats, ok: true });
      },
      () => {
        if (!cancelled) setCompState({ key: compTeamDocId, stats: null, ok: false });
        // eslint-disable-next-line no-console
        console.warn('[TeamDetailPage] club comp stats load failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [compTeamDocId]);

  // 課程數（站長 12-22）：只有教學類且課程區塊有開才讀，等伺服器的俱樂部資料到了再讀；讀不到顯示「—」。
  const showCourseCount = coursesShown() && !!team && getTeamDetailCategory(team) === 'education' && isTeamDetailSectionVisible(team, 'courses');
  const [courseState, setCourseState] = useState<{ key: string; count: number } | null>(null);
  const courseCount = courseState && courseState.key === compTeamDocId ? courseState.count : null;
  useEffect(() => {
    if (!showCourseCount || provisional || access !== 'allowed' || !teamRef.current) return undefined;
    let cancelled = false;
    loadPublicCourseCount(teamRef.current).then(
      (count) => {
        if (!cancelled) setCourseState({ key: compTeamDocId, count });
      },
      () => {
        // eslint-disable-next-line no-console
        if (!cancelled) console.warn('[TeamDetailPage] course count load failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [showCourseCount, provisional, access, compTeamDocId]);

  useEffect(() => {
    if (!team?.id || !viewer.uid || !viewer.teamIds.has(team.id)) return;
    clearPendingJoin(team.id, viewer.uid);
    clearJoinGroupId(viewer.uid, team.id);
  }, [team, viewer.uid, viewer.teamIds]);

  // 小組邀請：已登入且俱樂部文件已讀到（非先顯示的快取）才取暫存，沒有就不開彈窗。
  useEffect(() => {
    if (access !== 'allowed' || !viewer.uid || !team || provisional) return;
    setPendingSgi((current) => current ?? readPendingSgi(id));
  }, [access, viewer.uid, team, provisional, id]);

  async function login(): Promise<void> {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    try {
      await loginForClubs();
    } catch {
      toast.show({ message: t('clubs.actionError'), tone: 'error' });
    } finally {
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  // M-045：共用返回（前面有本站頁就退回，否則回俱樂部列表）。
  const handleBack = useGoBack('/teams');

  // C1：「⋯」只給可編輯者（開設定）；其他人頂欄不出「⋯」。
  function handleMore(): void {
    if (provisional) return;
    if (team && canEditTeamSettings(viewer, team)) setTeamOverlay('settings');
  }

  /** C1：所有人都能複製俱樂部連結；網址與邀請 QR 相同（buildShareUrl('team', id)）。 */
  async function handleCopyLink(): Promise<void> {
    const targetId = String(team?.id ?? '').trim();
    if (!targetId) return;
    const copied = await copyToClipboard(buildShareUrl('team', targetId));
    toast.show({
      message: t(copied ? 'clubs.copyLink.done' : 'clubs.copyLink.failed'),
      tone: copied ? 'success' : 'error',
    });
  }

  function handleEditBasic(): void {
    if (!team || !canEditTeamSettings(viewer, team)) {
      toast.show({ message: '您沒有編輯此俱樂部的權限' });
      return;
    }

    // 同一次更新卸載設定彈窗，再掛載表單；各彈窗沿用自己的 overlay cleanup。
    setTeamOverlay('edit-basic');
  }

  async function handleBasicSaved(): Promise<void> {
    setTeamOverlay(null);
    await reloadTeamSilently();
  }

  /** K4：剔除後只從已載入的成員名單移除該人，不重讀成員（俱樂部文件由 onTeamChanged 重讀 1 次）。 */
  function handleMemberRemoved(uid: string): void {
    const target = uid.trim();
    setMembersState((prev) => (prev.status === 'ready' && prev.value
      ? {
          status: 'ready',
          value: prev.value.filter((member) => String(member.uid ?? member._docId ?? '').trim() !== target),
        }
      : prev));
  }

  async function reloadTeamSilently(): Promise<void> {
    const sequence = ++teamSequence.current;
    try {
      const loaded = await loadTeam(id);
      if (sequence !== teamSequence.current || !alive.current) return;
      const normalized = loaded
        ? { ...loaded, id: String(loaded.id || loaded._docId || id).trim() }
        : null;
      writeTeamDetailCache(viewer.uid ?? null, id, normalized);
      setProvisional(false);
      setTeamState({ status: 'ready', value: normalized });
    } catch (error) {
      console.error('[TeamDetailPage.reloadTeamSilently]', error);
    }
  }

  function selectTab(next: V2TabKey): void {
    setPickedTab(next);
    rememberTeamTab(teamId, next);
    try {
      shellRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    } catch { /* 忽略 */ }
  }

  function handleCreateEvent(): void {
    if (provisional) return;
    if (!team || !canCreateClubEvent(viewer, team)) {
      toast.show({ message: '只有俱樂部職員可以新增俱樂部活動' });
      return;
    }
    createEntry.onClickCustom({
      teamIds: [String(team.id ?? '').trim()],
      teamNames: [String(team.name ?? '')],
      sportTag: getSportKeySafe(team.sportTag ?? ''),
    });
  }

  function handleInvite(): void {
    if (provisional || !team || !canShowInviteQr(viewer, team)) return;
    setInviteOpen(true);
  }

  const onOpenProfile = (uid: string): void => {
    location.route(`/profile/${encodeURIComponent(uid)}`);
  };

  function handleContact(): void {
    // 先顯示快取期間負責人可能已換人（Opus P3-2）：等伺服器資料到齊。
    if (provisional) return;
    const captainUid = String(team?.captainUid ?? '').trim();
    if (!captainUid) {
      toast.show({ message: '此俱樂部尚未設定負責人' });
      return;
    }
    onOpenProfile(captainUid);
  }

  // ASSUMPTION: 閘門不載入俱樂部，頁首只留既有返回鈕，不顯示隊名與統計。
  // 不自動 signIn，避免使用者取消登入後按返回又被送去登入。
  if (access === 'login-required') {
    return (
      <div class="legacy-ui">
        <section class="page active td-v2-active" id="page-team-detail">
          <div class="detail-body" id="team-detail-body">
            <div class="td-v2-shell" data-team-id={id}>
              <div class="td-v2-topbar">
                <button
                  class="td-v2-icon-btn"
                  type="button"
                  data-td-v2-action="back"
                  aria-label="返回"
                  onClick={handleBack}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M15 6l-6 6 6 6" />
                  </svg>
                </button>
              </div>
              <main class="td-v2-content">
                <div class="td-v2-empty">
                  <div>
                    <Text>{lt('請先登入 LINE 帳號', '請先登入 LINE 帳號')}</Text>
                  </div>
                  <button
                    type="button"
                    class="primary-btn small"
                    style="margin-top:8px;min-height:44px;min-width:96px"
                    disabled={busy}
                    onClick={() => {
                      void login();
                    }}
                  >
                    <Text>{lt('登入', '登入')}</Text>
                  </button>
                </div>
              </main>
            </div>
          </div>
        </section>
      </div>
    );
  }

  if (access === 'pending' || teamState.status === 'loading') {
    return (
      <ShellState teamId={id}>
        <PageSpinner />
      </ShellState>
    );
  }

  if (teamState.status === 'error') {
    return (
      <ShellState teamId={id}>
        <div class="td-v2-empty" role="alert">
          <div>載入失敗</div>
          <button
            type="button"
            class="primary-btn small"
            style="margin-top:8px"
            onClick={() => setTeamAttempt((v) => v + 1)}
          >
            重試
          </button>
        </div>
      </ShellState>
    );
  }

  if (!team) {
    return (
      <ShellState teamId={id}>
        <div class="td-v2-empty">
          <div>找不到此俱樂部</div>
          <button
            type="button"
            class="primary-btn small"
            style="margin-top:8px"
            onClick={() => location.route('/teams')}
          >
            返回俱樂部列表
          </button>
        </div>
      </ShellState>
    );
  }

  const teamName = team.name || '未命名俱樂部';
  const themeVars = buildTeamThemeVars(team.themeColor);
  // 先顯示快取期間：編輯、設定、換圖、開團、加入、退出、邀請一律鎖住，等伺服器資料與權限到齊。
  const canEdit = !provisional && canEditTeamSettings(viewer, team);
  const joinState = getSessionJoinState(teamId, viewer.uid);
  const primaryAction = getTeamPrimaryAction(team, viewer, joinState);



  const roster =
    membersState.status === 'ready' && membersState.value !== null
      ? buildTeamRoster(team, membersState.value)
      : [];

  const membersStatus: 'loading' | 'error' | 'guest' | 'ready' =
    membersState.status === 'loading'
      ? 'loading'
      : membersState.status === 'error'
        ? 'error'
        : !viewer.uid || membersState.value === null
          ? 'guest'
          : 'ready';

  const transferCandidates = membersState.status === 'loading'
    ? null
    : getTransferCandidates(roster, viewer.uid, resolveTransferTeamId(team), team.captainUid);

  const memberCount = getTeamMemberCount(team);
  // 頁首「活動」＝未來俱樂部專屬活動＋俱樂部團報的活動＋進行中站內賽事（含已核准未開賽，N4），與活動頁籤的清單同一組資料。
  // 賽事文件打開活動頁籤才讀，讀到後剔除已結束或不能看的，數字跟著變。
  // 課程另有自己的格子，不算進來（站長 12-22；取代原註解「＋開課中課程」）。賽事資料沒到或讀不到時賽事部分當 0。
  const eventCount = visibleEvents.length + groupEvents.length + compRows.length;
  const competitive = getTeamDetailCategory(team) === 'competitive';
  const compWin = {
    show: competitive,
    rate: clubWinRate(compStats),
    mp: compStats?.club.mp ?? 0,
    ready: currentComp?.ok === true,
  };

  const tabs = getTabsForTeam(team).map((item) =>
    item.key === 'members' && joinReview.count > 0 && reviewT
      ? { ...item, badge: joinReview.count, badgeLabel: reviewT('joinReview.badgeLabel', { count: joinReview.count }) }
      : item,
  );
  const tabKeys = new Set(tabs.map((item) => item.key));
  const activeTab = pickedTab && tabs.some((item) => item.key === pickedTab)
    ? pickedTab
    : getRememberedTeamTab(teamId, tabs.map((item) => item.key));

  function handleJoinPending(): void {
    if (provisional) return;
    const state = getSessionJoinState(teamId, viewer.uid);
    if (state?.status === 'pending') {
      const hours = getSessionJoinHoursLeft(teamId, viewer.uid) ?? 24;
      toast.show({
        message: `您已申請此俱樂部，請等候審核（可於 ${hours} 小時後再次申請）`,
      });
      return;
    }
    void handleJoin();
  }

  function handleJoined(): void {
    toast.show({ message: '您已加入此俱樂部' });
  }

  async function handleJoin(): Promise<void> {
    if (actionLock.current || !team || provisional) return;
    tally('fl_join_club_2');
    if (!viewer.uid) {
      await login();
      return;
    }
    if (viewer.teamIds.has(teamId)) {
      toast.show({ message: `您已是「${teamName}」成員，無需重複申請` });
      return;
    }
    const currentJoinState = getSessionJoinState(teamId, viewer.uid);
    if (currentJoinState?.status === 'pending') {
      const hours = getSessionJoinHoursLeft(teamId, viewer.uid) ?? 24;
      toast.show({
        message: `您已申請此俱樂部，請等候審核（可於 ${hours} 小時後再次申請）`,
      });
      return;
    }

    actionLock.current = true;
    setBusy(true);
    try {
      const confirmed = await appConfirm(`確定要加入「${teamName}」俱樂部？`);
      if (!confirmed || !alive.current) return;

      const uid = viewer.uid;
      const self: TeamMember = { uid, displayName: viewer.displayName ?? '' };
      joinRing.start();
      await requestTeamJoin({ team, applicant: self });
      tally('fl_join_club_3');
      // 等 ✓ 期間卸載（succeed 回 false）就不再跑後續的關窗、回填、提示。
      if (!(await joinRing.succeed())) return;
      rememberPendingJoin(teamId, uid);
      requestViewerRefresh();
      if (alive.current) {
        setPendingRevision((v) => v + 1);
        toast.show({ message: '已送出加入申請！', tone: 'success' });
      }
    } catch (error) {
      if (!alive.current) return;
      if (error instanceof JoinRequestBlockedError) {
        // 伺服器擋下（審核中／被拒冷卻中，club-unify §10）：按需字典到了再提示剩餘小時；字典讀不到退回通用錯誤。
        const key = error.code === 'JOIN_REQUEST_PENDING' ? 'joinReview.blocked.pending' : 'joinReview.blocked.cooldown';
        const hours = error.retryAfterHours;
        void loadSubgroupDict(getCurrentLocale()).then(
          (dict) => toast.show({ message: makeSubgroupT(dict)(key, { hours }) }),
          () => toast.show({ message: t('clubs.actionError'), tone: 'error' }),
        );
        return;
      }
      toast.show({ message: t('clubs.actionError'), tone: 'error' });
    } finally {
      joinRing.fail();
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function handleLeave(): Promise<void> {
    if (actionLock.current || !team || !viewer.uid || provisional) return;
    const uid = viewer.uid;
    // C1（P-09）：主席、經理先擋，不必先按確認框才被告知不能退。
    const staff = getTeamStaffIdentity(team);
    if (staff.captainUids.has(uid)) {
      toast.show({ message: '主席無法退出俱樂部，請先轉移主席職務', tone: 'warning' });
      return;
    }
    if (staff.leaderUids.has(uid)) {
      toast.show({ message: '經理無法退出俱樂部，請先轉移經理職務', tone: 'warning' });
      return;
    }
    actionLock.current = true;
    setBusy(true);
    try {
      const confirmed = await appConfirm(`確定要退出「${teamName}」俱樂部？退出後如需重新加入，可能需要再次送出申請。`);
      if (!confirmed || !alive.current) return;

      const self: TeamMember = { uid, displayName: viewer.displayName ?? '' };
      setLeaving(true);
      await leaveTeam({ team, self });
      clearPendingJoin(teamId, uid);
      // 退出成功：撤掉會員時期讀到的快取（MiMo P2-1）。
      writeTeamDetailCache(uid, id, null);
      requestViewerRefresh();
      if (alive.current) {
        setMemberAttempt((v) => v + 1);
        toast.show({ message: `已退出「${teamName}」`, tone: 'success' });
      }
    } catch (error) {
      if (!alive.current) return;
      toast.show({ message: '退出俱樂部失敗，請重試', tone: 'error' });
    } finally {
      actionLock.current = false;
      if (alive.current) {
        setLeaving(false);
        setBusy(false);
      }
    }
  }

  /** T-090d：俱樂部設定的刪除（12-07 統一：所有俱樂部的現任主席與管理員）。確認框與文案沿用管理頁；只走 Callable deleteTeam，成功導回列表並重讀 viewer。 */
  async function handleOwnerDelete(): Promise<void> {
    if (actionLock.current || !team || provisional || !canDeleteTeam(viewer, team)) return;
    actionLock.current = true;
    setBusy(true);
    try {
      if (!(await appConfirm(`確定要刪除「${team.name ?? ''}」？此操作無法復原。`))) return;
      if (!alive.current) return;
      setDeleting(true);
      const result = await deleteTeamViaCallable(team);
      if (result.status === 'partial') {
        if (alive.current) toast.show({ message: '部分成員資料尚未清除，請再按一次刪除', tone: 'error' });
        return;
      }
      writeTeamDetailCache(viewer.uid ?? null, id, null);
      requestViewerRefresh();
      toast.show({ message: `已刪除「${team.name ?? ''}」` });
      location.route('/teams', true);
    } catch (error) {
      console.error('[TeamDetailPage.ownerDelete]', error);
      if (alive.current) toast.show({ message: '刪除俱樂部失敗，請稍後再試', tone: 'error' });
    } finally {
      actionLock.current = false;
      if (alive.current) {
        setDeleting(false);
        setBusy(false);
      }
    }
  }

  /**
   * T-090h：轉移成功（toast 已由區塊顯示）後關閉設定、重讀俱樂部與 viewer（本人已不是主席）。
   * 成員名單不另外 +1 重讀：重讀後 captainUid 改變會讓 membersKey 變動，名單只讀一次（審查 P3-1）。
   */
  async function handleTransferred(): Promise<void> {
    setTeamOverlay(null);
    requestViewerRefresh();
    await reloadTeamSilently();
  }

  return (
    <div class="legacy-ui">
      <section class="page active td-v2-active" id="page-team-detail">
        <div class="detail-body" id="team-detail-body">
          <div
            class={`td-v2-shell${themeVars ? ' has-theme' : ''}`}
            ref={shellRef}
            data-team-id={teamId}
            data-cat={getTeamDetailCategory(team)}
            style={themeVars ?? undefined}
          >
            <TeamDetailV2Header
              team={team}
              viewer={viewer}
              canEdit={canEdit}
              primaryAction={primaryAction}
              busy={busy || provisional}
              locked={provisional}
              memberCount={memberCount}
              teamId={teamId}
              eventCount={eventCount}
              compWin={compWin}
              courseCount={showCourseCount ? courseCount : undefined}
              tabs={tabs}
              activeTab={activeTab}
              onBack={handleBack}
              onMore={canEdit ? handleMore : undefined}
              onContact={handleContact}
              onInvite={handleInvite}
              onCopyLink={() => {
                void handleCopyLink().catch(() => undefined);
              }}
              onEditAvatar={() => imageUpload.pick('avatar')}
              onEditCover={() => imageUpload.pick('cover')}
              imageBusyKind={imageUpload.busyKind}
              onJoin={() => {
                void handleJoin();
              }}
              joinRing={joinRing}
              onJoined={handleJoined}
              onJoinPending={handleJoinPending}
              leaving={leaving}
              onLeave={() => {
                void handleLeave();
              }}
              onSelectTab={selectTab}
            />

            <TeamDetailV2Panels
              team={team}
              courseSlot={!provisional && tabKeys.has('courses') && activeTab === 'courses' ? (
                COURSES_ENABLED ? (
                  <LazyCourseTab
                    team={team}
                    themeVars={themeVars}
                    viewer={viewer}
                    onLogin={() => {
                      void login();
                    }}
                  />
                ) : (
                  <div class="td-v2-empty" data-course-placeholder>{t('clubs.courses.redesigning')}</div>
                )
              ) : null}
              activeTab={activeTab}
              tabKeys={tabKeys}
              roster={roster}
              membersStatus={membersStatus}
              events={visibleEvents}
              groupEvents={groupEvents}
              compRows={compRows}
              onNeedCompDocs={loadCompDocs}
              eventsStatus={eventsState.status}
              compStats={compStats}
              competitive={competitive}
              onOpenComp={(cid) => location.route(`/competitions/${encodeURIComponent(cid)}`)}
              viewer={viewer}
              onTeamChanged={() => reloadTeamSilently()}
              onMemberRemoved={handleMemberRemoved}
              joinReview={joinReview.canReview ? { count: joinReview.count, onOpen: joinReview.openSheet } : undefined}
              reviewDenied={joinReview.denied ? { onDone: joinReview.clearDenied } : undefined}
              canCreateEvent={!provisional && canCreateEvent}
              onCreateEvent={handleCreateEvent}
              creatingEvent={createEntry.busy}
              busy={busy || provisional}
              onSelectTab={selectTab}
              onSelectEvent={(eventId) =>
                location.route(`/events/${encodeURIComponent(eventId)}`)
              }
              onOpenProfile={onOpenProfile}
              onRetryMembers={() => setMemberAttempt((v) => v + 1)}
              onRetryEvents={() => setEventAttempt((v) => v + 1)}
              onLogin={() => {
                void login();
              }}
            />

            {joinReview.sheet && reviewT ? (
              <TeamJoinReviewSheet
                t={reviewT}
                status={joinReview.sheet.status}
                items={joinReview.sheet.items}
                remaining={joinReview.sheet.remaining}
                loadingMore={joinReview.sheet.loadingMore}
                onReview={joinReview.review}
                onOpenProfile={onOpenProfile}
                onLoadMore={joinReview.loadMore}
                onRetry={joinReview.retry}
                onClose={joinReview.closeSheet}
              />
            ) : null}

            <div class="td-v2-course-modal" hidden aria-hidden="true">
              <div class="td-v2-modal-backdrop" data-td-v2-action="close-course" />
              <div class="td-v2-modal-card" role="dialog" aria-modal="true">
                <div class="td-v2-modal-handle" />
                <div class="td-v2-course-modal-body" />
              </div>
            </div>
            {createEntry.overlays}
            {EventForm ? (
              <EventForm
                open={createEntry.formOpen}
                mode="create"
                viewer={viewer}
                preset={createEntry.preset}
                initialIntensity={createEntry.intensity}
                onClose={createEntry.closeForm}
                onSaved={onFormSaved}
              />
            ) : null}
            {imageUpload.overlay}
            {pendingSgi && team && viewer.uid && !provisional ? (
              <SubgroupInviteAcceptDialog
                teamId={id}
                sgi={pendingSgi}
                onJoinClub={() => {
                  void handleJoin();
                }}
                onDone={() => setPendingSgi(null)}
              />
            ) : null}
            {inviteOpen && team ? (
              <TeamInviteQrOverlay
                teamId={String(team.id ?? '')}
                teamName={String(team.name ?? '')}
                onClose={() => setInviteOpen(false)}
              />
            ) : null}
            {teamOverlay === 'settings' ? (
              <TeamSettingsModal
                team={team}
                viewer={viewer}
                onClose={() => setTeamOverlay(null)}
                onSaved={() => reloadTeamSilently()}
                onEditBasic={handleEditBasic}
                onDeleteTeam={canDeleteTeam(viewer, team)
                  ? () => { void handleOwnerDelete(); }
                  : undefined}
                deleting={deleting}
                transfer={canTransferCaptain(viewer, team)
                  ? {
                      candidates: transferCandidates,
                      loadFailed: membersState.status === 'error',
                      onTransferred: handleTransferred,
                    }
                  : undefined}
              />
            ) : teamOverlay === 'edit-basic' && TeamForm && team ? (
              <TeamForm
                open
                mode="edit"
                team={team}
                viewer={viewer}
                onClose={() => setTeamOverlay(null)}
                onSaved={handleBasicSaved}
              />
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}

export default function TeamDetailPage(): JSX.Element {
  const { params } = useRoute();
  const viewer = useViewer();
  const id = String(params.id || '').trim();
  // 深連結 ?sgi=：在登入判斷之前先暫存並立刻從網址拿掉（登入轉址、分享複製網址都不會帶著它）。
  useLayoutEffect(() => {
    capturePendingSgiFromLocation(id);
  }, [id]);

  return <TeamDetailContent key={JSON.stringify([id, viewer.uid])} id={id} viewer={viewer} />;
}
