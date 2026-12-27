// 賽事詳情。報隊鈕只給代表且在報名期間；檢舉在右上選單。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { tally } from '@/core/tally';
import { useLocation, useRoute } from 'preact-iso';
import { ctOrKey, useCompetitionsT, type CompetitionsT } from '../i18n';
import { dangerConfirm } from '../ui/danger-confirm';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Action } from '@/ui/action';
import { PageSpinner } from '@/ui/PageSpinner';
import { RadioGroup } from '@/ui/RadioGroup';
import { Textarea } from '@/ui/Textarea';
import { toast } from '@/ui/Toast';
import { canEditCompetition, canHostOrCo, canManageCompetition, canRestoreCompetition, hostEditsOpen, isCpAdmin, registerWindowOpen, type CpClub } from '../access';
import { canDeleteCompetition, isPrimaryHostView } from '../delete-access';
import { canSetCompetitionStatus } from '../status-access';
import { unpublishAccess } from '../unpublish-access';
import { representativeClubs } from '../rep-clubs';
import { liveCpActions } from '../actions';
import type { CpBundle, CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { HOST_NOTICE_MAX, hostNoticeCount, noticeTextProblem } from '../data/flex-schedule';
import { boundedReason } from '../data/host-write';
import { formatTaipeiDate } from '../format';
import { LiveBoundary } from '../live';
import { cpSignIn } from '../sign-in';
import { buildReportInput } from '../payload';
import { COACH_SUBGROUP_ENTRY_ENABLED, liveEntryUnits } from '../data/entry-units';
import { RegisterSheet } from '../ui/register-sheet';
import { pickCoachEntries } from '../coach-manage';
import { EntryNameParts, subgroupDot, subgroupFirst } from '../ui/entry-name';
import { competitionPhase, type CompetitionPhase } from '../data/present';
import { detailHero, nextUp } from '../data/schedule-present';
import { firstVenueName, formatInAppDates } from '../data/list-cards';
import { hasPendingTie } from '../data/tie-present';
import { hasScoreRole } from '../data/staff-assign';
import {
  bindVisible,
  hasLiveOnMatchDay,
  mergeSummaryShard,
  scorerTables,
  teamNameByEnId,
  type ScorerTables,
} from '../data/audience';
import { createAudiencePorts } from '../data/audience-watch';
import { createCheerPorts } from '../data/cheer-repo';
import { createFanPorts, rememberFanComp } from '../data/fan-live';
import { FanDialogHost, type FanRequest } from '../live-link/LiveLinks';
import type { CheerPorts } from '../data/cheer-repo';
import { CheerBg, CheerButton, cheerPct } from '../ui/cheer';
import { useCheers } from '../ui/use-cheers';
import { matchDayOf } from '../data/match-day';
import { loadFullSchedule, loadScheduleDetail } from '../data/schedule-load';
import { runFirstLoad } from '../data/first-load';
import type { CompetitionDoc, DivisionDoc, EntryDoc, ReportReason, StaffAssignment, StandingDoc, SummaryEntry } from '../data/types';
import { CpError, CpLoadFailed, errorOf, loadFailOf, reasonText, type CpLoadFail } from '../ui/feedback';
import { FeeLine } from '../ui/fields';
import { categoryText, ChevronIcon, DetailPhaseBody, type ScheduleClock } from '../ui/schedule-board';
import { DetailHero } from '../ui/detail-hero';
import { ShareCompetitionButton } from '../ui/share-button';
import { shownCover } from '../data/cover';
import { TieWorkspace } from '../ui/tie-panel';
import { AdminPanel, HiddenNotice, restoreHidden } from '../ui/admin-moderation';
import { DeleteCompetition, teamCountOf } from '../ui/delete-competition';
import { StatusCompetitionDialog, statusEntryKey } from '../ui/status-competition';
import { UnpublishCompetition } from '../ui/unpublish-competition';
import { EditIcon, EntriesIcon, MatchListIcon, ScheduleAddIcon, StaffIcon, TeamsIcon } from '../ui/host-icons';
import { HostLine, hostLineShown, PublicBoard } from '../ui/public-board';
import { OrgRows, orgsShown } from '../ui/org-rows';
import { StatusTag, type StatusKind } from '../ui/status-tag';
import { InfoList } from '../ui/info-list';
import { CpCard, CpFrame, CpI18nPending, CpRow, AlertIcon, DownIcon, NextIcon } from '../ui/shell';
import { hostNavItems, type HostNavKey } from '../ui/host-nav';
import { HintRow } from '../ui/hint-row';
import { MoreMenu, type MoreMenuItem } from '../ui/more-menu';
import { TeamCrest } from '../ui/TeamCrest';
import { hostProgressNeedsStaff, hostProgressOf, hostProgressShown, type HostProgressKey } from '../ui/host-progress';
import { ContinueDraw } from '../ui/continue-draw';
import { pendingDrawCount, withDivisionName } from '../data/slot-lock';
import { isReviewerMode, showReviewerDemo } from '@/data/reviewer-mode';

const REPORTS: ReportReason[] = ['impersonation', 'fake', 'inappropriate', 'privacy', 'other'];

/** 回前景重讀的最短間隔。未滿這段不讀。已結束不重讀。 */
export const FOREGROUND_RELOAD_MIN_MS = 60_000;

/** draft 而且發布過（publishedAt 保留）＝退回籌備：寫「暫不公開」；沒發布過照舊「草稿」（Opus 審 P2-6）。 */
function draftLabel(ct: CompetitionsT, competition: CompetitionDoc): string {
  return competition.publishedAt != null ? ct('draftPaused') : ct('draft');
}

function statusBadge(
  ct: CompetitionsT,
  competition: CompetitionDoc,
  now: number,
): { label: string; kind: StatusKind } {
  if (competition.status === 'draft') return { label: draftLabel(ct, competition), kind: 'neutral' };
  if (competition.status === 'postponed') return { label: ct('compPostponed'), kind: 'neutral' };
  if (competition.status === 'cancelled') return { label: ct('cancelled'), kind: 'cancelled' };
  if (now < competition.regOpenAt) return { label: ct('reason.REG_NOT_OPEN'), kind: 'neutral' };
  if (now > competition.regCloseAt) return { label: ct('reason.REG_CLOSED'), kind: 'neutral' };
  return { label: ct('recruiting'), kind: 'neutral' };
}

function phaseBadge(
  ct: CompetitionsT,
  competition: CompetitionDoc,
  phase: Exclude<CompetitionPhase, 'recruit'>,
): { label: string; kind: StatusKind } {
  if (competition.status === 'draft') return { label: draftLabel(ct, competition), kind: 'neutral' };
  if (competition.status === 'postponed') return { label: ct('compPostponed'), kind: 'neutral' };
  if (competition.status === 'cancelled') return { label: ct('cancelled'), kind: 'cancelled' };
  if (phase === 'warm') return { label: ct('phaseWarm'), kind: 'neutral' };
  if (phase === 'live') return { label: ct('phaseLive'), kind: 'live' };
  return { label: ct('phaseDone'), kind: 'neutral' };
}

function hostName(competition: CompetitionDoc, env: CpInjectedEnv): string {
  if (competition.hostDisplay) return competition.hostDisplay;
  // 俱樂部 id 一律用文件路徑 id 的 repClubs（顧問 §3.254：不再混用 viewer.staffTeams 的欄位 id）
  const known = env.actor.repClubs.find((club) => club.id === competition.hostTeamId);
  return known?.name ?? '';
}

interface DetailData {
  bundle: CpBundle;
  summary: SummaryEntry[];
  standings: StandingDoc[];
  /** 登入者自己的指派。未登入是 null，而且不讀。 */
  myAssignment: StaffAssignment | null;
}

/**
 * 自己的 staff 指派。同一個 cid＋uid 在這次開頁只讀一次：第一次跟職員合併讀（getStaffWithAssignment），
 * 之後重新渲染、切分頁、回前景、重試都不重讀指派。換賽事或換登入者才再讀。
 */
interface MineReadCache {
  readyKey: string;
  value: StaffAssignment | null;
  flight: { key: string; task: Promise<StaffAssignment | null> } | null;
  token: number;
}

function mineKey(cid: string, uid: string): string {
  return `${cid}\0${uid}`;
}

async function readMyAssignment(
  env: CpInjectedEnv,
  cid: string,
  cache: MineReadCache,
): Promise<StaffAssignment | null> {
  const uid = env.actor.uid;
  if (!uid) return null;
  const key = mineKey(cid, uid);
  if (cache.readyKey === key) {
    // 作廢還在飛的另一個 cid／uid，避免晚到的結果蓋掉目前這筆。
    cache.token += 1;
    cache.flight = null;
    return cache.value;
  }
  if (cache.flight?.key === key) return cache.flight.task;
  const token = cache.token + 1;
  cache.token = token;
  const task = env.repo.getStaffAssignment(cid, uid).then((row) => {
    if (cache.token === token) {
      cache.readyKey = key;
      cache.value = row;
      cache.flight = null;
    }
    return row;
  }, (err: unknown) => {
    if (cache.flight?.task === task) cache.flight = null;
    throw err;
  });
  cache.flight = { key, task };
  return task;
}

async function loadDetail(env: CpInjectedEnv, cid: string, mine: MineReadCache): Promise<DetailData> {
  // 隊徽走 listEntriesForCrest（repo 頁內快取，不監聽）。摘要每次呼叫都重讀。
  // ASSUMPTION: 詳情的隊伍圖示用隊徽查詢（上限 32），不用 listEntries（上限 100）。
  // ASSUMPTION: 內部期 3 筆由列表閘門負責，詳情頁不重讀。
  // 不傳 internal，所以這裡不會打 getLaunch、getLaunchTester、listMine。
  const uid = env.actor.uid;
  const key = uid ? mineKey(cid, uid) : '';
  // CP-DETAIL-SPEED d1：這個 cid＋uid 還沒讀過指派，就讓職員那 1 筆改成合併讀，順便拿到自己的指派（保留 scorer／referee），
  // 少一筆讀取、少一段來回。已讀過或正在讀，照舊只讀 getStaff，指派走 readMyAssignment 的快取。
  const merge = !!uid && mine.readyKey !== key && mine.flight?.key !== key;
  let token = 0;
  if (merge) {
    // 作廢還在飛的另一個 cid／uid，避免晚到的結果蓋掉這次。
    token = mine.token + 1;
    mine.token = token;
    mine.flight = null;
  }
  const view = await loadScheduleDetail(env.repo, {
    cid,
    uid,
    now: env.now ?? Date.now(),
    withAssignment: merge,
  });
  let myAssignment: StaffAssignment | null;
  if (!merge) {
    // 未登入不讀；已讀過用快取。
    myAssignment = await readMyAssignment(env, cid, mine);
  } else if (view.assignment !== undefined) {
    myAssignment = view.assignment;
    if (mine.token === token) {
      mine.readyKey = key;
      mine.value = myAssignment;
    }
  } else {
    // 賽事不存在：沒讀職員，也不記快取（之後重試讀到賽事才合併讀）。
    myAssignment = null;
  }
  return {
    bundle: {
      competition: view.competition,
      divisions: view.divisions,
      entries: view.crests,
      roster: [],
      privates: [],
      staff: view.staff,
    },
    summary: view.summary,
    standings: view.standings,
    myAssignment,
  };
}

type LoadState = 'loading' | 'ready' | CpLoadFail;

function applyDetail(
  next: DetailData,
  setBundle: (value: CpBundle | null) => void,
  setSummary: (value: SummaryEntry[]) => void,
  setStandings: (value: StandingDoc[]) => void,
  setLoadState: (value: LoadState) => void,
  setMine: (value: StaffAssignment | null) => void,
): void {
  setBundle(next.bundle);
  setSummary(next.summary);
  setStandings(next.standings);
  setMine(next.myAssignment);
  setLoadState(next.bundle.competition ? 'ready' : 'missing');
}

/** 畫面上的瀏覽次數：本頁剛加 1 而且文件還是加之前的數字，就顯示 +1。 */
export function viewsShown(doc: number, bump: { cid: string; base: number } | null, cid: string): number {
  return bump && bump.cid === cid && bump.base === doc ? doc + 1 : doc;
}

function DetailView({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const [bundle, setBundle] = useState<CpBundle | null>(env.bundle ?? null);
  const [summary, setSummary] = useState<SummaryEntry[]>(env.schedule?.summary ?? []);
  const [standings, setStandings] = useState<StandingDoc[]>(env.schedule?.standings ?? []);
  // 代表自己俱樂部的報隊（CP-PO-14）：詳情頁組別卡要看得到自己待審的隊。
  const [myEntries, setMyEntries] = useState<EntryDoc[]>([]);
  const [myAssignment, setMyAssignment] = useState<StaffAssignment | null>(null);
  const [loadState, setLoadState] = useState<LoadState>(env.bundle ? 'ready' : 'loading');
  const [reportOpen, setReportOpen] = useState(env.preview?.reportOpen === true);
  const [fanPorts] = useState(() => (env.fan !== undefined ? env.fan : env.bundle ? null : createFanPorts()));
  const [fanOpen, setFanOpen] = useState<FanRequest | null>(null);
  const [fanCounts, setFanCounts] = useState<Record<string, number>>({});
  useEffect(() => { if (bundle?.competition) rememberFanComp(env.repo, bundle.competition); }, [env.repo, bundle?.competition]);
  // 刪除確認框、檢舉紀錄卡由右上「⋮」打開（站長賽事回饋第 4 項：頁面最下方不再放這些按鈕）。
  const [deleteOpen, setDeleteOpen] = useState(env.preview?.deleteDialog != null);
  const [unpublishOpen, setUnpublishOpen] = useState(env.preview?.unpublishDialog != null);
  // 延期或取消賽事：入口在右上「⋮」紅字區（cp-host 第 2 批，站長 12-09 題 2），確認框照舊
  const [statusOpen, setStatusOpen] = useState(env.preview?.statusDialog != null);
  // 開賽後主辦卡的「賽前設定 ▾」收合（cp-host 第 2 批）
  const [setupOpen, setSetupOpen] = useState(false);
  const [reportsShown, setReportsShown] = useState(env.preview?.reportsOpen === true);
  const moderateLock = useRef(false);
  const [reportReason, setReportReason] = useState<ReportReason>('fake');
  const [reportDetail, setReportDetail] = useState('');
  const [registerOpen, setRegisterOpen] = useState(false);
  // 俱樂部小組第三段：只是教練（不是代表）的俱樂部，可以用自己所屬的小組報名。記著是替哪個 uid 讀的。
  const [coachLoaded, setCoachLoaded] = useState<{ uid: string; clubs: CpClub[] } | null>(null);
  const [error, setError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  // 籤位模型 S2「繼續抽籤」：送出中與失敗原因（畫在主辦卡下面；發布失敗仍用 error，畫在頂部賽事卡下面）。
  const [drawing, setDrawing] = useState(false);
  const [drawError, setDrawError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [reportError, setReportError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [busy, setBusy] = useState(false);
  // 送出中的是哪一顆：恢復、刪除哪則公告（busy 與其他動作共用，只負責停用）
  const [restoring, setRestoring] = useState(false);
  const [noticeDeleting, setNoticeDeleting] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  // 全部賽程只在按下後讀，結果留在這一頁。換賽事 id 才清掉。
  const [fullSchedule, setFullSchedule] = useState<SummaryEntry[] | null>(null);
  const [scorerState, setScorerState] = useState<{ dvId: string; tables: ScorerTables | null } | null>(null);
  const scorerToken = useRef(0);
  const [restoreOpen, setRestoreOpen] = useState(false);
  // 管理員下架對話框（K12）。右上選單與管理員區共用。
  const [hideOpen, setHideOpen] = useState(env.preview?.moderateOpen === true);
  const [restoreReason, setRestoreReason] = useState('');
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);
  const fullCache = useRef<SummaryEntry[] | null>(null);
  const fullInflight = useRef<Promise<boolean> | null>(null);
  // 全部賽程作廢一次加 1（換賽事、回前景重讀成功）；序號不符的讀取結果丟掉。
  const fullSeq = useRef(0);
  const fullShown = useRef(false);
  fullShown.current = fullSchedule !== null;
  const mineCache = useRef<MineReadCache>({ readyKey: '', value: null, flight: null, token: 0 });
  const loadSeq = useRef(0);
  const mounted = useRef(true);
  // 公告發送與刪除共用這把鎖。busy 要等重繪才擋得住，連點會在那之前重入。
  const noticeLock = useRef(false);
  const pageCid = useRef(cid);
  pageCid.current = cid;
  const now = env.now ?? Date.now();
  // 主辦卡進度列記分員那項另讀的資料；記住是哪一場賽事讀的，換賽事時不沿用（Opus 審 P2-1）
  const [progressData, setProgressData] = useState<{
    cid: string; staff: StaffAssignment[] | null; matches: SummaryEntry[] | null;
  } | null>(null);
  const clubs = representativeClubs(env.actor);
  const mineClubKey = clubs.map((club) => club.id).join('\0');
  // 只有招募中畫組別卡隊伍清單；其他階段不多讀。
  const recruitNow = bundle?.competition ? competitionPhase(bundle.competition, now) === 'recruit' : false;

  async function reloadMine(shouldApply: () => boolean = () => true): Promise<void> {
    const ids = clubs.map((club) => club.id);
    const uid = env.actor.uid;
    if (env.bundle || !uid || !recruitNow) {
      if (shouldApply()) setMyEntries([]);
      return;
    }
    try {
      const [repRows, coachRows] = await Promise.all([
        ids.length > 0 ? env.repo.listEntriesByTeams(cid, ids) : Promise.resolve([] as EntryDoc[]),
        loadCoachEntries(uid),
      ]);
      if (shouldApply()) setMyEntries([...repRows, ...coachRows.filter((row) => !repRows.some((r) => r.id === row.id))]);
    } catch {
      if (shouldApply()) setMyEntries([]);
    }
  }

  /**
   * 我以教練身分報的隊（顧問 §3.1199）：總開關開啟、有教練俱樂部（已扣掉代表俱樂部）時才查。
   * 每個教練俱樂部 1 次 entryPrivate 列表（teamId＋registeredByUid＋regRole＝coach，§2.4），再用 listEntriesByTeams 拿公開報隊、只留自己報的。
   */
  async function loadCoachEntries(uid: string): Promise<EntryDoc[]> {
    const list = env.repo.listCoachEntryPrivate?.bind(env.repo);
    const teamIds = coachClubs.map((club) => club.id);
    if (!COACH_SUBGROUP_ENTRY_ENABLED || !list || teamIds.length === 0) return [];
    const privs = (await Promise.all(teamIds.map((teamId) => list(cid, teamId, uid)))).flat();
    if (!privs.some((p) => p.registeredByUid === uid && p.regRole === 'coach')) return [];
    return pickCoachEntries(privs, await env.repo.listEntriesByTeams(cid, teamIds), uid);
  }

  // 教練俱樂部只在報名期間、已登入、正式頁（有注入 entryUnits）才查；同一個 uid 只查一次。
  const regWindow = bundle?.competition ? registerWindowOpen({
    status: bundle.competition.status,
    hidden: bundle.competition.hidden,
    rostersLockedAt: bundle.competition.rostersLockedAt,
    endedAt: bundle.competition.endedAt,
    regOpenAt: bundle.competition.regOpenAt,
    regCloseAt: bundle.competition.regCloseAt,
    now,
  }) : false;
  const viewerUid = env.actor.uid ?? '';
  useEffect(() => {
    const units = env.entryUnits;
    // 顧問 §3.1199（C）：教練以小組報名先關閉；旗標關閉時一筆教練俱樂部查詢都不發，教練看到的跟沒有報名權限的人一樣。
    if (!COACH_SUBGROUP_ENTRY_ENABLED || !units || !viewerUid || !regWindow || coachLoaded?.uid === viewerUid) return undefined;
    let alive = true;
    units.coachClubs(viewerUid).then(
      (rows) => { if (alive) setCoachLoaded({ uid: viewerUid, clubs: rows }); },
      () => { if (alive) setCoachLoaded({ uid: viewerUid, clubs: [] }); },
    );
    return () => { alive = false; };
    // coachLoaded 只用來判斷讀過沒；不列入相依避免重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.entryUnits, viewerUid, regWindow]);
  // 同時是代表的俱樂部照代表處理（從教練清單扣掉）。
  const coachClubs = COACH_SUBGROUP_ENTRY_ENABLED && coachLoaded?.uid === viewerUid
    ? coachLoaded.clubs.filter((row) => !clubs.some((club) => club.id === row.id))
    : [];
  const coachClubKey = coachClubs.map((club) => club.id).join(' ');

  useEffect(() => () => {
    mounted.current = false;
  }, []);

  // 伺服器回要先登入後，在原頁登入成功（沒有整頁導向）：清掉錯誤，檢舉面板回到表單。
  useEffect(() => {
    if (env.actor.uid) setReportError(null);
  }, [env.actor.uid]);

  useEffect(() => {
    let alive = true;
    void reloadMine(() => alive);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.actor.uid, env.bundle, mineClubKey, coachClubKey, recruitNow]);

  // 只在換賽事時清全部賽程快取。首次掛載不清：effect 晚於第一次繪製，
  // 使用者若在那之前就按展開，剛讀到的全集會被清掉、展開後一片空白（截圖驗收抓到）。
  const fullCid = useRef(cid);
  useEffect(() => {
    if (fullCid.current === cid) return;
    fullCid.current = cid;
    fullSeq.current += 1;
    fullCache.current = null;
    fullInflight.current = null;
    setFullSchedule(null);
  }, [cid]);

  // 排序說明：積分文件有 ranking 就用；沒有才看組別 schedule.ranking；都沒有用對戰優先。
  // 進行中首屏不讀組別。已結束會補讀一次。進行中改在切到積分頁時讀。
  useEffect(() => {
    if (env.bundle) return undefined;
    const doc = bundle?.competition;
    if (!doc || (bundle?.divisions.length ?? 0) > 0) return undefined;
    if (competitionPhase(doc, now) !== 'done') return undefined;
    if (standings.length > 0 && standings.every((row) => row.ranking)) return undefined;
    let alive = true;
    void env.repo.listDivisions(cid).then((rows) => {
      if (!alive) return;
      setBundle((current) => (current ? { ...current, divisions: rows } : current));
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
    // now 來自這次渲染。已結束的補讀只在賽事或積分文件變了才重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.bundle, env.repo, bundle?.competition?.id, bundle?.competition?.endedAt, bundle?.divisions.length, standings]);

  function requestFullSchedule(): boolean | Promise<boolean> {
    if (fullCache.current) {
      setFullSchedule(fullCache.current);
      return true;
    }
    if (fullInflight.current) return fullInflight.current;
    // 注入的賽程（harness、畫面測試）不打網路。正式頁按下才讀全集。
    if (env.bundle && env.schedule) {
      const rows = [...env.schedule.summary];
      fullCache.current = rows;
      setFullSchedule(rows);
      return true;
    }
    return fetchFullSchedule();
  }

  function fetchFullSchedule(): Promise<boolean> {
    const requested = cid;
    const seq = fullSeq.current;
    // 被新讀取取代的那次，交給新讀取回答按鈕。
    const superseded = (): Promise<boolean> | boolean => fullInflight.current ?? false;
    const task = loadFullSchedule(env.repo, requested).then((rows) => {
      if (!mounted.current || pageCid.current !== requested) return false;
      if (seq !== fullSeq.current) return superseded();
      fullCache.current = rows;
      setFullSchedule(rows);
      return true;
    }).catch(() => {
      if (seq !== fullSeq.current) return superseded();
      if (pageCid.current === requested) fullInflight.current = null;
      return false;
    });
    fullInflight.current = task;
    return task;
  }

  /** 回前景重讀成功後：舊的全部賽程作廢；展開中（或正在展開）才重抓，失敗畫面照舊。 */
  function refreshFullSchedule(): void {
    const wanted = fullShown.current || fullInflight.current !== null;
    fullSeq.current += 1;
    fullCache.current = null;
    fullInflight.current = null;
    if (wanted) void fetchFullSchedule();
  }

  useEffect(() => {
    if (env.bundle) return;
    // CP-DETAIL-SPEED d3：登入狀態還沒確定先不讀（畫面維持轉圈）。uid 到了或確定是訪客才讀一輪，
    // 不會先用訪客身分整組讀一次、uid 到了再整組重讀並閃回轉圈。authPending 一定會解除（viewer 的 Auth 等待有 10 秒上限、失敗也發訪客快照）。
    if (env.actor.authPending) return;
    const seq = ++loadSeq.current;
    setLoadState('loading');
    const resetForRetry = (): void => {
      // 第 1 輪若卡在職員指派讀取，第 2 輪不得沿用那個卡住的 flight。
      mineCache.current.token += 1;
      mineCache.current.flight = null;
    };
    const run = runFirstLoad('detail', (round) => {
      if (round === 2) resetForRetry();
      // ASSUMPTION: 審核在管理頁，詳情頁沒有審核成功處可呼叫 invalidateCrests。
      // 進入詳情頁先讓這個 cid 的隊徽快取失效，這次讀到新的。同頁回前景不走這裡。
      // 主辦在別頁核准後，要再進一次詳情才看得到新隊徽。
      env.repo.invalidateCrests(cid);
      return loadDetail(env, cid, mineCache.current);
    }, undefined, { authSettled: !env.actor.authPending });
    void run.promise.then((next) => {
      if (seq !== loadSeq.current) return;
      applyDetail(next, setBundle, setSummary, setStandings, setLoadState, setMyAssignment);
    }).catch((err: unknown) => {
      if (seq === loadSeq.current) setLoadState(loadFailOf(err));
    });
    return () => {
      run.cancel();
      loadSeq.current += 1;
    };
    // 注入的 bundle 是首屏快照。正式頁只在賽事 id、帳號或登入判定變了才重讀。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.actor.uid, env.actor.authPending, env.bundle]);

  // CP-DETAIL-SPEED d4：賽事名稱第一次畫出時記一個本機效能標記，給 staging 量測用（只寫瀏覽器效能時間軸，不送資料、不帶網址或任何參數）。
  // 每次掛載最多一次；注入的 bundle（harness、畫面測試）不記。
  const titleMarked = useRef(false);
  const titleShown = loadState === 'ready' && !!bundle?.competition && !!cpDict.ct;
  useEffect(() => {
    if (env.bundle || titleMarked.current || !titleShown) return;
    titleMarked.current = true;
    try {
      performance.mark('cp:detail-title');
    } catch {
      // 不支援 performance.mark 就略過。
    }
  }, [env.bundle, titleShown]);

  const phaseNow = bundle?.competition ? competitionPhase(bundle.competition, now) : null;
  const phaseRef = useRef(phaseNow);
  phaseRef.current = phaseNow;
  const lastForegroundAt = useRef(0);

  useEffect(() => {
    if (env.bundle) return undefined;
    let alive = true;
    // 進頁這次讀取算一次。未滿 60 秒回到前景不再讀。
    lastForegroundAt.current = Date.now();
    const reload = () => {
      if (!alive || document.visibilityState === 'hidden') return;
      if (phaseRef.current === 'done') return;
      const at = Date.now();
      if (at - lastForegroundAt.current < FOREGROUND_RELOAD_MIN_MS) return;
      lastForegroundAt.current = at;
      void loadDetail(env, cid, mineCache.current).then((next) => {
        if (!alive || !next.bundle.competition) return;
        applyDetail(next, setBundle, setSummary, setStandings, setLoadState, setMyAssignment);
        refreshFullSchedule();
      }).catch(() => {
        // 回前景重讀失敗就留著目前畫面，不把詳情打成錯誤頁。
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') reload();
    };
    const onPageShow = (event: Event) => {
      if ((event as PageTransitionEvent).persisted === true) reload();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
    };
    // 回前景重讀摘要。隊徽快取不在這裡失效。已結束不重讀。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.actor.uid, env.bundle]);

  // 今天比賽日有 live／halftime 才監聽當日摘要片。隱藏時解除，回前景重掛。
  // 依賴用布林與片 id，摘要內容更新不會拆掉監聽。注入 bundle 不打網路。
  const liveToday = hasLiveOnMatchDay(summary, now);
  const liveShard = matchDayOf(now).shardId;
  useEffect(() => {
    if (env.bundle || !liveToday) return undefined;
    const nowMs = env.now ?? Date.now();
    const ports = env.audience ?? createAudiencePorts();
    return bindVisible(() => ports.watchSummary({ cid, shardId: liveShard }, (rows) => {
      if (!mounted.current || pageCid.current !== cid) return;
      setSummary((current) => mergeSummaryShard(current, rows, nowMs));
      setFullSchedule((current) => {
        if (!current) return current;
        const next = mergeSummaryShard(current, rows, nowMs);
        fullCache.current = next;
        return next;
      });
    }));
  }, [cid, env.audience, env.bundle, env.now, liveShard, liveToday]);

  function openScorers(dvId: string): void {
    if (!dvId) return;
    const token = scorerToken.current + 1;
    scorerToken.current = token;
    setScorerState({ dvId, tables: null });
    if (env.bundle && !env.audience) {
      setScorerState({
        dvId,
        tables: { scorers: [], cards: [], empty: true, capped: false, stalled: false },
      });
      return;
    }
    const ports = env.audience ?? createAudiencePorts();
    const entries = bundle?.entries ?? [];
    void ports.getStats(cid, dvId).then((stats) => {
      if (!mounted.current || scorerToken.current !== token || pageCid.current !== cid) return;
      setScorerState({
        dvId,
        tables: scorerTables(stats, (enId) => teamNameByEnId(enId, entries)),
      });
    }).catch(() => {
      if (!mounted.current || scorerToken.current !== token) return;
      setScorerState({
        dvId,
        tables: { scorers: [], cards: [], empty: true, capped: false, stalled: false, failed: true },
      });
    });
  }

  // 主辦卡進度列（籤位模型 S0）：記分員那項要另讀 staff 清單與全部摘要片（顧問 §3.1114 採 B，用目前場次 id 精確比對）。
  // hook 要在下面的提早 return 之前，所以先用 bundle 算主辦判斷（與下面 hostOps 同一個 canHostOrCo）；
  // 非主辦、開賽後、刪除中、載入失敗、沒有賽程一律不讀。
  const progressDoc = loadState === 'ready' ? bundle?.competition ?? null : null;
  const progressNeedsStaff = progressDoc != null && progressDoc.deletingAt == null && hostProgressNeedsStaff({
    canHost: canHostOrCo({
      staffRoles: bundle?.staff?.roles ?? [],
      hostType: progressDoc.hostType,
      hostTeamId: progressDoc.hostTeamId,
      repClubIds: clubs.map((club) => club.id),
      isAdmin: isCpAdmin(env.actor.role),
    }),
    phase: competitionPhase(progressDoc, now),
    divisions: bundle?.divisions ?? [],
  });
  useEffect(() => {
    if (!progressNeedsStaff) return undefined;
    let alive = true;
    const requested = cid;
    void (async () => {
      // 兩邊各自讀；讀不到（離線、權限）就是 null＝這項未完成，不擋畫面
      const [staff, matches] = await Promise.all([
        env.repo.listStaff(requested).catch(() => null),
        progressMatches(requested).catch(() => null),
      ]);
      if (alive) setProgressData({ cid: requested, staff, matches });
    })();
    return () => { alive = false; };
    // progressMatches 只讀 ref 與 env，不必列入（跟著 cid／env.repo 變）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progressNeedsStaff, cid, env.repo]);

  /** 全部賽程的摘要：頁面讀過（「全部賽程」）就共用 fullCache，不重讀；這裡讀到的也放進 fullCache，之後按「全部賽程」不再讀。 */
  async function progressMatches(requested: string): Promise<SummaryEntry[] | null> {
    if (fullCache.current) return fullCache.current;
    if (env.bundle && env.schedule) return [...env.schedule.summary];
    if (fullInflight.current) {
      await fullInflight.current;
      if (fullCache.current) return fullCache.current;
    }
    const seq = fullSeq.current;
    const rows = await loadFullSchedule(env.repo, requested);
    if (pageCid.current !== requested) return null;
    if (seq === fullSeq.current) fullCache.current = rows;
    return rows;
  }
  // 瀏覽次數（站長 12-11）：登入、賽事已載入且不是草稿時記一次；同一頁同一人只送一次，失敗安靜略過（伺服器自己按台北日期去重）。
  // 有加 1 時記下當時的數字，畫面顯示 +1；之後重讀到的文件已含這次，就不再加。
  const [viewBump, setViewBump] = useState<{ cid: string; base: number } | null>(null);
  const viewSent = useRef('');
  const viewComp = bundle?.competition;
  const viewReady = viewComp && viewComp.id === cid && viewComp.status !== 'draft' ? cid : '';
  useEffect(() => {
    const uid = env.actor.uid;
    if (!viewReady || !uid || viewSent.current === `${viewReady}:${uid}`) return;
    viewSent.current = `${viewReady}:${uid}`;
    const base = viewComp?.viewCount ?? 0;
    let alive = true;
    env.actions.recordView({ cid: viewReady }).then((res) => {
      if (alive && res?.counted) setViewBump({ cid: viewReady, base });
    }).catch(() => {});
    return () => { alive = false; };
  }, [viewReady, env.actor.uid]);
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const competition = bundle?.competition ?? null;
  // 登入還在確認時先轉圈：主辦從深連結進來，uid 到之前會被拒，不先閃「不公開」。
  // CP-DETAIL-SPEED d3 之後待定時不讀，正常流程到不了 hidden＋authPending；條件留著當防線。
  if (loadState === 'loading' || (loadState === 'hidden' && env.actor.authPending)) {
    return <div class="cps-root"><PageSpinner /></div>;
  }
  if (!competition || loadState === 'error' || loadState === 'hidden' || loadState === 'missing') {
    // 權限被拒＝不公開：不放重試，也不說是下架、草稿還是內部期。網路或其他錯誤才給重試。
    return (
      <CpLoadFailed
        title={ct('detailTitle')}
        fail={loadState === 'hidden' || loadState === 'missing' ? loadState : 'error'}
        onRetry={() => {
          const seq = ++loadSeq.current;
          setLoadState('loading');
          void loadDetail(env, cid, mineCache.current).then((next) => {
            if (seq === loadSeq.current) applyDetail(next, setBundle, setSummary, setStandings, setLoadState, setMyAssignment);
          }).catch((err: unknown) => {
            if (seq === loadSeq.current) setLoadState(loadFailOf(err));
          });
        }}
      />
    );
  }

  const hostInput = {
    staffRoles: bundle?.staff?.roles ?? [],
    hostType: competition.hostType,
    hostTeamId: competition.hostTeamId,
    repClubIds: clubs.map((club) => club.id),
    isAdmin: isCpAdmin(env.actor.role),
  };
  const manage = canManageCompetition(hostInput);
  // 俱樂部目前代表也算（後端 hostAccess）：排賽程、賽程管理、公告、同分裁定。
  const hostOps = canHostOrCo(hostInput);
  const showMyMatches = hasScoreRole(myAssignment?.roles ?? []);
  // 「報隊」：代表（canRegisterClubEntry 同一條）或只是教練的俱樂部，且在報名期間。
  const showRegister = regWindow && (clubs.length > 0 || coachClubs.length > 0);
  const phase: CompetitionPhase = competitionPhase(competition, now);
  // 籤位模型 S0：完成狀態只在開賽前（招募／預熱，組別已讀）畫給主辦（顧問 §3.1111 D6）。
  const progressShown = hostProgressShown({ canHost: hostOps, phase });
  const badge = phase === 'recruit' ? statusBadge(ct, competition, now) : phaseBadge(ct, competition, phase);
  const clock: ScheduleClock = competition.status === 'cancelled'
    ? 'cancelled'
    : competition.status === 'postponed'
      ? 'tbd'
      : 'keep';
  // 手動結束與自動結束都顯示結束狀態卡（Flash 初審 P3：自動結束時管理員要看得到結束來源）
  const showHostEnd = competition.endedAt != null && (competition.endedBy === 'host' || competition.endedBy === 'auto');
  const allowRestore = canRestoreCompetition(competition, isCpAdmin(env.actor.role));
  const isAdmin = isCpAdmin(env.actor.role);
  const divisions = bundle?.divisions ?? [];
  // 刪除：只給後端會放行的人（delete-access.ts）。deletingAt 有值＝上次刪到一半，同一顆鈕改成續刪。
  const deletingAt = competition.deletingAt ?? null;
  const showDelete = canDeleteCompetition({
    uid: env.actor.uid,
    role: env.actor.role,
    hostType: competition.hostType,
    hostTeamId: competition.hostTeamId,
    staffRoles: bundle?.staff?.roles ?? [],
    repClubIds: clubs.map((club) => club.id),
    hidden: competition.hidden,
    deletingAt,
    endedAt: competition.endedAt,
    firstMatchAt: competition.firstMatchAt,
    now,
  });
  // 刪到一半：只留續刪入口與返回，其他主辦操作一律藏起來（後端也會回 COMPETITION_DELETING）。
  const frozen = deletingAt != null;
  // 退回籌備：只給主辦與管理員（unpublish-access.ts 對齊後端守衛）；名單已鎖定時入口照樣出現，確認框只說請先解鎖。
  const unpublish = unpublishAccess({
    uid: env.actor.uid,
    role: env.actor.role,
    hostType: competition.hostType,
    hostTeamId: competition.hostTeamId,
    staffRoles: bundle?.staff?.roles ?? [],
    repClubIds: clubs.map((club) => club.id),
    status: competition.status,
    hidden: competition.hidden,
    deletingAt,
    endedAt: competition.endedAt,
    rostersLockedAt: competition.rostersLockedAt,
    firstMatchAt: competition.firstMatchAt,
    withdrawJob: competition.withdrawJob != null,
    now,
  });
  // 下架時主辦寫入只留管理員（後端 hostComp COMPETITION_HIDDEN，#14）；發布連管理員也不行（host.ts publish）。
  const hiddenBlock = competition.hidden && !isAdmin;
  const noticeHost = hostOps && !frozen && !hiddenBlock;
  // 籤位模型 S2：待抽籤組數（已鎖定、組別文件 slot 模式且沒有 draw；開賽前才讀組別）。鎖定同後端 lockRosters：已發布、下架只留管理員。
  const drawLeft = hostOps && !hiddenBlock && competition.status === 'published'
    ? pendingDrawCount(competition.rostersLockedAt != null, divisions)
    : 0;
  // 同分裁定另外過 assertNotEnded（末場確認 3 天寬限、管理員不受限）。
  const tieHost = noticeHost && hostEditsOpen(competition, isAdmin, now);
  // 卡住時的說明：能續刪的人按下方；主辦但首場已過（只剩管理員能續刪）請聯絡管理員；共同主辦只看到刪除中。
  const stuckText = showDelete
    ? ct('deleteStuck')
    : isPrimaryHostView({
      hostType: competition.hostType,
      hostTeamId: competition.hostTeamId,
      staffRoles: bundle?.staff?.roles ?? [],
      repClubIds: clubs.map((club) => club.id),
    })
      ? ct('deleteStuckAdmin')
      : reasonText(ct, 'COMPETITION_DELETING');
  const entries = bundle?.entries ?? [];
  // 已排賽程：首屏摘要有場次、有積分榜，或組別記著產生過的場次數（都是手上已有的資料，不另讀）。
  const scheduled = summary.length > 0 || standings.length > 0 || divisions.some((division) => (division.scheduledMatches ?? 0) > 0);
  // 參賽隊伍預設展開：還沒排賽程，或名單已鎖定（站長 12-10：俱樂部鎖定名單後預設展開，取代「排好賽程預設收合」）。
  const teamsOpen = !scheduled || competition.rostersLockedAt != null;
  // 頂部一律用首屏的摘要（當日或首場日那一片），不用「全部賽程」。不增加讀取。
  const heroModel = detailHero({
    phase,
    status: competition.status,
    statusReason: competition.statusReason,
    regCloseAt: competition.regCloseAt,
    firstMatchAt: competition.firstMatchAt,
    summary,
    divisions,
    standings,
    venues: competition.venues,
    now,
  });
  // 站長 12-10：頂部「下一場／首場」與冠軍是純文字，小組隊改成小組名在前（同俱樂部兩隊不會都顯示成同一串俱樂部名）。
  const hero = {
    ...heroModel,
    cells: heroModel.cells.map((cell) => (cell.kind === 'next' || cell.kind === 'first'
      ? { ...cell, home: cell.home && subgroupFirst(cell.home, entries), away: cell.away && subgroupFirst(cell.away, entries) }
      : cell)),
    champions: heroModel.champions.map((row) => (row.name ? { ...row, name: subgroupFirst(row.name, entries) } : row)),
  };
  const clubTeamId = competition.hostType === 'club' ? competition.hostTeamId : null;

  // 賽事資訊卡（站長 12-03）：所有階段都留著；報名截止或名單已鎖時報名期間列加「報名已結束」，完整規則在賽事規則頁。
  const infoCard = (
    <CpCard>
      {/* 主辦列已經在頂部時不重複；頂部沒有主辦列（個人主辦沒留聯絡）才留這一列，主辦類型標籤接在名稱後面 */}
      <InfoList
        ct={ct}
        competition={competition}
        now={now}
        venues
        host={hostLineShown(clubTeamId, competition.contactNote) ? null : {
          name: hostName(competition, env),
          tag: <StatusTag kind="neutral" label={competition.hostType === 'club' ? ct('hostClub') : ct('hostPersonal')} />,
        }}
      >
        {competition.hostType === 'club' && competition.feeNote ? (
          <CpRow k={ct('feeNote')}>
            <span class="cps-pre">{competition.feeNote}</span>
            <span class="cps-cap">
              <span class="cps-line">{ct('feeHandledByHost')}</span>
              <span class="cps-line">{ct('feeSiteDoesNotHandle')}</span>
            </span>
          </CpRow>
        ) : null}
      </InfoList>
      <div class="cps-actions">
        <Button variant="secondary" onClick={() => route(`/competitions/${cid}/rules`)}>
          {ct('cpRulesTitle')}
        </Button>
        {showRegister && !frozen ? (
          <Button variant="primary" onClick={openRegister}>
            {ct('registerTeam')}
          </Button>
        ) : null}
      </div>
    </CpCard>
  );

  /** 退回籌備的退件做完：先清掉畫面上的工作與報隊數，再重讀一次（失敗就維持清掉後的畫面）。 */
  async function afterUnpublish(): Promise<void> {
    setBundle((current) => (current?.competition ? {
      ...current,
      competition: { ...current.competition, withdrawJob: null },
      divisions: current.divisions.map((division) => ({ ...division, entryCount: 0, approvedCount: 0 })),
    } : current));
    try {
      const next = await loadDetail(env, cid, mineCache.current);
      if (!mounted.current || pageCid.current !== cid || next.bundle.competition?.status !== 'draft') return;
      applyDetail(next, setBundle, setSummary, setStandings, setLoadState, setMyAssignment);
    } catch {
      // 退回已成功（已提示）；重讀失敗不擋
    }
  }

  async function publish(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await env.actions.publish({ cid });
      const next = await loadDetail(env, cid, mineCache.current);
      if (next.bundle.competition) {
        applyDetail(next, setBundle, setSummary, setStandings, setLoadState, setMyAssignment);
      } else {
        setBundle((prev) => {
          if (!prev?.competition) return next.bundle;
          return { ...prev, competition: { ...prev.competition, status: 'published' } };
        });
      }
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  /** 籤位模型 S2：已鎖定但還有組待抽籤，再呼叫 lockRosters 接續補位；成功或失敗都重讀組別（1 次查詢）更新「繼續抽籤」。 */
  async function continueDraw(): Promise<void> {
    if (busy || drawing) return;
    setDrawing(true);
    setDrawError(null);
    try {
      await env.actions.lockRosters({ cid });
    } catch (err) {
      const info = errorOf(err);
      setDrawError(info.reason === 'SLOTS_UNFILLED' ? { ...info, params: withDivisionName(info.params, divisions) } : info);
    }
    try {
      const next = await env.repo.listDivisions(cid);
      if (pageCid.current === cid) setBundle((current) => (current ? { ...current, divisions: next } : current));
    } catch {
      // 讀不到就維持畫面，再按一次會接續
    }
    setDrawing(false);
  }

  async function sendReport(): Promise<void> {
    if (reportReason === 'other' && reportDetail.trim().length < 1) {
      setReportError({ reason: 'FIELD_REQUIRED' });
      return;
    }
    // 審查帳號（3b）：檢舉不送出，只跳示範回應。
    if (isReviewerMode()) {
      setReportOpen(false);
      setReportError(null);
      showReviewerDemo('report').catch(() => undefined);
      return;
    }
    setBusy(true);
    setReportError(null);
    try {
      await env.actions.report(buildReportInput({ cid, reason: reportReason, detail: reportDetail }));
      setReportOpen(false);
      setReportError(null);
      toast.show({ message: ct('reportDone'), tone: 'success' });
    } catch (err) {
      setReportError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function reportLogin(): Promise<void> {
    if (loginBusy) return;
    setLoginBusy(true);
    try {
      await (env.signIn ?? cpSignIn)();
    } catch {
      toast.show({ message: reasonText(ct, 'UNKNOWN'), tone: 'error' });
    } finally {
      if (mounted.current) setLoginBusy(false);
    }
  }

  function needRanking(): void {
    if (env.bundle || (bundle?.divisions.length ?? 0) > 0) return;
    if (standings.length > 0 && standings.every((row) => row.ranking)) return;
    void env.repo.listDivisions(cid).then((rows) => {
      setBundle((current) => (current ? { ...current, divisions: rows } : current));
    }).catch(() => undefined);
  }

  async function sendRestore(): Promise<void> {
    const problem = boundedReason(restoreReason, 2, 100);
    if (problem) {
      const params = problem === 'FIELD_LENGTH' ? { min: 2, max: 100 } : undefined;
      const text = reasonText(ct, problem, params);
      toast.show({ message: text, tone: 'error' });
      setRestoreMessage(text);
      return;
    }
    if (busy) return;
    setBusy(true);
    setRestoring(true);
    setRestoreMessage(null);
    try {
      const reason = restoreReason.trim();
      await env.actions.restoreCompetition({ cid, reason });
      if (env.bundle) {
        setBundle((current) => {
          if (!current?.competition) return current;
          return {
            ...current,
            competition: { ...current.competition, endedAt: null, endedBy: null, endReason: null },
          };
        });
      } else {
        const next = await loadDetail(env, cid, mineCache.current);
        applyDetail(next, setBundle, setSummary, setStandings, setLoadState, setMyAssignment);
      }
      setRestoreOpen(false);
      setRestoreReason('');
    } catch (err) {
      const info = errorOf(err);
      const text = reasonText(ct, info.reason, info.params);
      toast.show({ message: text, tone: 'error' });
      setRestoreMessage(text);
    } finally {
      setRestoring(false);
      setBusy(false);
    }
  }

  async function publishNotice(text: string): Promise<boolean> {
    // 閉包抓不到外層的縮小，這裡再確認一次賽事還在。
    if (!competition) return false;
    const problem = noticeTextProblem(text);
    if (problem) {
      const params = problem === 'FIELD_LENGTH' ? { min: 1, max: 300 } : undefined;
      toast.show({ message: reasonText(ct, problem, params), tone: 'error' });
      return false;
    }
    if (hostNoticeCount(competition.notices) >= HOST_NOTICE_MAX) {
      toast.show({ message: reasonText(ct, 'NOTICE_LIMIT', { max: HOST_NOTICE_MAX }), tone: 'error' });
      return false;
    }
    if (noticeLock.current) return false;
    noticeLock.current = true;
    setBusy(true);
    try {
      const trimmed = text.trim();
      const result = await env.actions.postNotice({ cid, text: trimmed });
      // 成功當下再取時間。渲染時的 now 可能較舊，新公告會被排到舊公告後面。
      const at = env.now ?? Date.now();
      const notice = {
        id: result.noticeId,
        text: trimmed,
        kind: 'host' as const,
        at,
        by: null,
      };
      setBundle((current) => (current?.competition ? {
        ...current,
        competition: { ...current.competition, notices: [...current.competition.notices, notice] },
      } : current));
      return true;
    } catch (err) {
      const info = errorOf(err);
      toast.show({ message: reasonText(ct, info.reason, info.params), tone: 'error' });
      return false;
    } finally {
      noticeLock.current = false;
      setBusy(false);
    }
  }

  async function removeNotice(noticeId: string): Promise<void> {
    if (noticeLock.current) return;
    noticeLock.current = true;
    setBusy(true);
    try {
      // 系統公告後端也允許刪。確認文字要讓主辦知道這則是系統發的。
      const kind = competition?.notices.find((notice) => notice.id === noticeId)?.kind;
      const ok = await dangerConfirm(
        kind === 'system' ? ct('noticeDeleteSystem') : ct('noticeDeleteConfirm'),
        { okText: ct('noticeDelete'), danger: true },
      );
      if (!ok) return;
      setNoticeDeleting(noticeId);
      await env.actions.deleteNotice({ cid, noticeId });
      setBundle((current) => (current?.competition ? {
        ...current,
        competition: {
          ...current.competition,
          notices: current.competition.notices.filter((notice) => notice.id !== noticeId),
        },
      } : current));
    } catch (err) {
      const info = errorOf(err);
      toast.show({ message: reasonText(ct, info.reason, info.params), tone: 'error' });
    } finally {
      noticeLock.current = false;
      setNoticeDeleting(null);
      setBusy(false);
    }
  }

  function openClub(teamId: string): void {
    route(`/teams/${encodeURIComponent(teamId)}`);
  }

  function openRegister(): void {
    // 每次打開都是新的彈窗，不沿用上次的選擇。
    tally('fl_cp_entry_2');
    setRegisterOpen(true);
  }

  async function afterRegister(): Promise<void> {
    setRegisterOpen(false);
    toast.show({ message: ct('registerDone'), tone: 'success' });
    try {
      const next = await loadDetail(env, cid, mineCache.current);
      if (!mounted.current) return;
      applyDetail(next, setBundle, setSummary, setStandings, setLoadState, setMyAssignment);
      void reloadMine(() => mounted.current);
    } catch {
      // 報隊已成功（已提示）；重讀失敗不擋，畫面維持舊資料，下次回前景或重整再讀（Opus 審 P3-2）。
    }
  }

  // 未登入（登入狀態已確定）或伺服器回要先登入：面板只放「請先登入再檢舉」與登入鈕，不給填表。
  const reportGuest = (!env.actor.uid && !env.actor.authPending) || reportError?.reason === 'SIGN_IN_REQUIRED';

  const reportLabels: Record<ReportReason, string> = {
    impersonation: ct('reportImpersonation'),
    fake: ct('reportFake'),
    inappropriate: ct('reportInappropriate'),
    privacy: ct('reportPrivacy'),
    other: ct('reportOther'),
  };

  // 頂部正下方的入口卡（新外觀卡 1b-5）：「我的場次」自成一張；主辦專用卡第一行小字「主辦專用」，
  // 下面一列一個入口。草稿的「發布」在頂部賽事卡右下角（站長 12-01，取代原本放在「主辦專用」右邊）。刪到一半（frozen）時整組不畫（現況行為）。「以俱樂部報隊」留在招募資訊卡。
  const entryRow = (label: string, path: string, icon?: JSX.Element): JSX.Element => (
    <Button variant="ghost" leading={icon} trailing={<NextIcon />} onClick={() => route(`/competitions/${cid}/${path}`)}>{label}</Button>
  );
  // 主辦專用卡的入口列：標題下一行關鍵字說明（站長 12-08 選寫法 A），讓找功能的人知道在哪一顆。
  // 報名費與繳費只限俱樂部主辦（NewCompetitionPage 費用欄、報隊管理 FeeLine／markPaid 都看 hostType），個人主辦的說明不寫（Opus 交叉審 P1）。
  const clubHost = competition.hostType === 'club';
  // 主辦卡入口（cp-host 第 2 批）：順序共用 hostNavItems。
  // 開賽前：1 編輯賽事 → 2 報隊管理（待審 n）→ 3 排賽程 → 4 指派工作人員；站長 12-09：拿掉上方進度列，
  // 完成的那一步號碼圓圈底色填滿，未完成的列說明小字換成「還差：…」（顧問 §3.1466 B1）；「比賽日」群組放賽程管理。
  // 開賽後：賽程管理、指派工作人員常駐，其餘收進「賽前設定 ▾」。賽事規則不在主辦卡（資訊卡已有入口，站長 12-09），頁首「主辦 ▾」照舊保留。
  // 延期或取消賽事移到右上「⋮」紅字區（題 2）。可見條件照舊：編輯 canEditCompetition、報隊 manage、其餘 hostOps。
  const preLive = phase === 'recruit' || phase === 'warm';
  const navItems = hostNavItems(cid, {
    edit: canEditCompetition(competition, { canHost: hostOps, isAdmin: hostInput.isAdmin }),
    manage,
    ops: hostOps,
  });
  // 待審＝各組報隊數−核准數（開賽前才讀組別；已讀到的欄位，不另外讀）
  const pendingTeams = preLive ? divisions.reduce((sum, d) => sum + Math.max(0, d.entryCount - d.approvedCount), 0) : 0;
  // 主辦卡不列賽事規則（站長 12-09）
  type CardKey = Exclude<HostNavKey, 'rules'>;
  const navIcons: Record<CardKey, JSX.Element> = {
    edit: <EditIcon />, manage: <EntriesIcon />, schedule: <ScheduleAddIcon />, staff: <StaffIcon />, matches: <MatchListIcon />,
  };
  // 取消賽事、結束賽事只限主辦（俱樂部＝目前代表、個人＝staff host）或管理員（站長 12-10）；協辦的選單、對話框、說明文字都不提這兩項
  const canCancel = hostInput.isAdmin || isPrimaryHostView({
    hostType: competition.hostType,
    hostTeamId: competition.hostTeamId,
    staffRoles: bundle?.staff?.roles ?? [],
    repClubIds: clubs.map((club) => club.id),
  });
  const navHints: Record<CardKey, string> = {
    edit: ct(clubHost ? 'hostHintEdit' : 'hostHintEditPersonal'),
    manage: ct(clubHost ? 'hostHintManage' : 'hostHintManagePersonal'),
    schedule: ct('hostHintSched'),
    staff: ct('hostHintStaff'),
    matches: ct(canCancel ? 'hostHintMatches' : 'hostHintMatchesCo'),
  };
  // 開賽前四步的完成狀態（籤位模型 S0）：記分員那項用另讀的 staff 與摘要片，沒讀到＝未完成
  const progress = progressShown ? hostProgressOf({
    competition,
    divisions,
    staff: progressData?.cid === cid ? progressData.staff : null,
    matches: progressData?.cid === cid ? progressData.matches : null,
    now,
    // 「發布」鈕的顯示條件（上方賽事卡）：下架或退賽處理中沒有鈕，就不列「還差：發布」。主辦與共同主辦都有鈕（canManageCompetition＝canHostOrCo）。
    canPublish: manage && !competition.hidden && competition.withdrawJob == null,
  }) : null;
  const stepOf: Partial<Record<CardKey, HostProgressKey>> = { edit: 'info', manage: 'teams', schedule: 'schedule', staff: 'publish' };
  let stepNo = 0;
  // 開賽後「賽前設定 ▾」展開的子項：左側 2px 導線＋縮排，跟排賽程頁休息時段掛在比賽時間下面同一種表示（m3 審查 P2-1；行內樣式，CSS 0 B）
  const SUB = 'margin-left:9px;width:calc(100% - 9px);padding-left:12px;border-left:2px solid var(--d2-line)';
  const navRow = (key: CardKey, numbered: boolean, sub = false): JSX.Element | null => {
    const item = navItems.find((row) => row.key === key);
    if (!item) return null;
    const go = (): void => route(item.path);
    const label = key === 'manage' && pendingTeams > 0 ? `${ct(item.label)}　${ct('tabPending', { n: pendingTeams })}` : ct(item.label);
    const step = numbered ? progress?.find((row) => row.key === stepOf[key]) : undefined;
    const icon = numbered ? <span class={step?.done ? 'cph-no is-done' : 'cph-no'}>{++stepNo}</span> : navIcons[key];
    const hint = step && !step.done
      ? ct('hostNeed', { items: step.needs.map((need) => ct(need.key, need.params)).join('・') })
      : navHints[key];
    return (
      <HintRow key={key} id={sub ? `cph-setup-${key}` : undefined} label={label} hint={hint} need={step != null && !step.done} icon={icon} onClick={go} style={sub ? SUB : undefined}
        state={step ? ct(step.done ? 'progDone' : 'progTodo') : undefined} />
    );
  };
  const setupKeys: CardKey[] = ['edit', 'manage', 'schedule'];
  const hasSetup = navItems.some((row) => (setupKeys as HostNavKey[]).includes(row.key));
  const hostRows = preLive ? (
    <>
      {setupKeys.map((key) => navRow(key, true))}
      {navRow('staff', true)}
      {navItems.some((row) => row.key === 'matches') ? <div class="d2-manage__k"><span>{ct('schedMatchDay')}</span></div> : null}
      {navRow('matches', false)}
    </>
  ) : (
    <>
      {navRow('matches', false)}
      {navRow('staff', false)}
      {hasSetup ? (
        // aria-controls 指向展開後的子項（主辦卡 P3 §3.1122；子項是同層兄弟、不另包容器，分線樣式不變）
        <Action
          class="ui-button ui-button--ghost ui-button--md"
          aria-expanded={setupOpen}
          aria-controls={setupKeys.filter((key) => navItems.some((row) => row.key === key)).map((key) => `cph-setup-${key}`).join(' ')}
          onClick={() => setSetupOpen(!setupOpen)}
        >
          <span class="ui-button__label">{ct('hostSetupFold')}</span>
          <span class="ui-button__icon" aria-hidden="true" style={setupOpen ? 'transform:rotate(180deg)' : undefined}><DownIcon /></span>
        </Action>
      ) : null}
      {hasSetup && setupOpen ? setupKeys.map((key) => navRow(key, false, true)) : null}
    </>
  );
  const hostCards = frozen ? null : (
    <>
      {showMyMatches ? (
        <nav class="cps-card d2-rows d2-lines d2-lines--48">{entryRow(ct('myMatches'), 'my-matches')}</nav>
      ) : null}
      {manage || hostOps ? (
        <nav class="cps-card d2-rows d2-manage d2-lines d2-lines--48 cph-flat" aria-label={ct('hostOnly')}>
          <div class="d2-manage__k">
            <span>{ct('hostOnly')}</span>
          </div>
          {/* 籤位模型 S2：已鎖定但還有組待抽籤時明顯顯示「繼續抽籤」（顧問 §3.1111 條件①）；與報隊管理頁的鎖定同一條件（已發布、下架只留管理員） */}
          {drawLeft > 0 ? (
            <ContinueDraw label={ct} count={drawLeft} busy={drawing} disabled={busy} onDraw={() => { void continueDraw(); }} />
          ) : null}
          {hostRows}
        </nav>
      ) : null}
      {drawError ? <CpError reason={drawError.reason} params={drawError.params} /> : null}
    </>
  );
  // 刪除賽事：入口在右上「⋮」（站長賽事回饋第 4 項）；確認框與刪到一半的「繼續刪除」仍畫在頁面內容最後、管理員區之前。
  // 卡住前後是同一個位置，確認框不會被重掛關掉。
  const deleteBlock = showDelete ? (
    <DeleteCompetition
      ct={ct}
      cid={cid}
      name={competition.name}
      teams={divisions.length > 0 ? teamCountOf(divisions) : null}
      loadTeams={async () => teamCountOf(await env.repo.listDivisions(cid))}
      resume={deletingAt != null}
      actions={env.actions}
      reload={() => env.repo.getCompetition(cid)}
      onDeleted={() => {
        toast.show({ message: ct('deleteDone') });
        env.repo.invalidateCrests(cid);
        // 取代目前這筆歷史：返回不會回到已刪除的賽事。列表每次進入都重讀公開清單與 cpMine。
        route('/tournaments', true);
      }}
      onStuck={(doc) => {
        setBundle((current) => (current ? { ...current, competition: doc } : current));
      }}
      previewOpen={env.preview?.deleteDialog}
      open={deleteOpen}
      onOpenChange={setDeleteOpen}
    />
  ) : null;

  // 下架／恢復成功：只改畫面上的根文件（+0 讀）。
  const setHiddenState = (hidden: boolean, reason: string | null): void => {
    setBundle((current) => (current?.competition ? {
      ...current,
      competition: { ...current.competition, hidden, hiddenReason: reason, hiddenAt: hidden ? (env.now ?? Date.now()) : null },
    } : current));
  };

  // 右上「⋮」（站長賽事回饋第 4 項）：檢舉 →（管理員）檢舉紀錄 →（管理員，已下架）恢復顯示 → 細線 →
  // 延期或取消賽事 →（管理員，未下架）下架 → 退回籌備 →（canDeleteCompetition）刪除賽事。權限判斷照舊，確認流程照舊。
  const statusShown = !frozen && (manage || hostOps)
    && (competition.status === 'published' || competition.status === 'postponed')
    && canSetCompetitionStatus(competition, { canHost: hostOps, isAdmin: hostInput.isAdmin });
  // 站長 12-10：已下架（hidden）的賽事不再受理檢舉，所以選單不放檢舉項目。
  // 下架時一般主辦可能一項都沒有：空選單就不顯示「⋮」
  const menuItems: MoreMenuItem[] = [];
  if (!competition.hidden) {
    menuItems.push({ key: 'report', label: ct('report'), onSelect: () => { setReportError(null); setReportOpen(true); } });
  }
  if (isAdmin) menuItems.push({ key: 'reports', label: ct('reportsTitle'), onSelect: () => setReportsShown((open) => !open) });
  if (isAdmin && competition.hidden) {
    menuItems.push({
      key: 'restore',
      label: ct('moderateRestoreMenu'),
      onSelect: () => {
        void restoreHidden({ ct, cid, moderate: env.actions.moderate, lock: moderateLock, onHiddenChange: setHiddenState });
      },
    });
  }
  // 「管理協辦人」已拿掉（cp-host 第 2 批，顧問 §3.1455 代裁）：跟主辦卡「指派工作人員」導到同一頁 /staff，看得到它的人一定也看得到主辦卡入口。
  // 延期或取消賽事（cp-host 第 2 批，站長 12-09 題 2）：紅字區第一列；顯示條件照舊（主辦卡可見、已發布或延期中、canSetCompetitionStatus，對齊後端 status-access.ts）。
  if (statusShown) {
    menuItems.push({ key: 'status', label: ct(statusEntryKey(competition.status === 'published' ? 'published' : 'postponed', canCancel)), danger: true, onSelect: () => setStatusOpen(true) });
  }
  if (isAdmin && !competition.hidden) menuItems.push({ key: 'hide', label: ct('moderateHide'), danger: true, onSelect: () => setHideOpen(true) });
  if (unpublish) menuItems.push({ key: 'unpublish', label: ct('unpublishTitle'), danger: true, onSelect: () => setUnpublishOpen(true) });
  if (showDelete) menuItems.push({ key: 'delete', label: ct('deleteComp'), danger: true, onSelect: () => setDeleteOpen(true) });

  return (
    <CpFrame
      title={ct('detailTitle')}
      crumb={ct('title')}
      menu={frozen || menuItems.length === 0 ? undefined : <MoreMenu label={ct('more')} items={menuItems} initialOpen={env.preview?.menuOpen === true} />}
    >
      {/* 下架後一般人讀不到根文件（走不公開畫面）；Rules 只放行管理員與主辦／共同主辦（俱樂部主辦的賽事，俱樂部代表算主辦）。 */}
      {competition.hidden && deletingAt == null ? <HiddenNotice ct={ct} reason={competition.hiddenReason} /> : null}
      {/* 刪到一半：後端也寫了 hidden，但不是管理員下架。能續刪的人看到續刪提示，其他人（共同主辦）只看到刪除中。 */}
      {deletingAt != null ? (
        <p class="cpa-hidden" role="status"><AlertIcon /><span>{stuckText}</span></p>
      ) : null}
      <DetailHero
        ct={ct}
        hero={hero}
        status={badge.label}
        danger={competition.status === 'cancelled'}
        category={categoryText(ct, competition.category)}
        name={competition.name}
        date={formatInAppDates(competition)}
        venue={firstVenueName(competition)}
        now={now}
        cover={shownCover(competition, isAdmin)?.url}
        views={viewsShown(competition.viewCount ?? 0, viewBump, cid)}
        action={!frozen && manage && competition.status === 'draft' && !competition.hidden && competition.withdrawJob == null ? (
          <Button variant="primary" size="sm" loading={busy} onClick={() => { void publish(); }}>
            {ct('publish')}
          </Button>
        ) : undefined}
        foot={hostLineShown(clubTeamId, competition.contactNote) || orgsShown(competition.orgs) ? (
          <>
            <HostLine
              ct={ct}
              hostName={hostName(competition, env)}
              hostType={phase === 'recruit' ? (competition.hostType === 'club' ? ct('hostClub') : ct('hostPersonal')) : undefined}
              contactNote={competition.contactNote}
              clubTeamId={clubTeamId}
              onOpenClub={openClub}
            />
            {/* 協辦方／指導單位／贊助商（站長 12-08 選 B 版） */}
            <OrgRows ct={ct} orgs={competition.orgs} />
          </>
        ) : undefined}
      />
      {/* 發布失敗：發布鈕在頂部賽事卡右下角，原因畫在賽事卡正下方（顧問 §3.1122 主辦卡 P3，取代原本畫在主辦卡下面） */}
      {error ? <CpError reason={error.reason} params={error.params} /> : null}
      {/* 退回籌備：確認框＋處理中卡（退件還在跑時發布鈕藏起來，Opus 審 P2-5） */}
      {frozen ? null : (
        <UnpublishCompetition
          ct={ct}
          cid={cid}
          access={unpublish}
          teams={teamCountOf(divisions)}
          running={competition.withdrawJob?.cause === 'unpublished'}
          canContinue={hostOps}
          open={unpublishOpen && unpublish != null}
          onOpenChange={setUnpublishOpen}
          actions={env.actions}
          onManage={() => route(`/competitions/${cid}/manage`)}
          onUnpublished={(jobId) => {
            // 只改畫面上的根文件（+0 讀）；publishedAt 後端會保留，舊文件沒有時補上，徽章才會是「暫不公開」
            setBundle((current) => (current?.competition ? {
              ...current,
              competition: {
                ...current.competition,
                status: 'draft',
                statusReason: null,
                publishedAt: current.competition.publishedAt ?? (env.now ?? Date.now()),
                withdrawJob: jobId ? { id: jobId, cause: 'unpublished' } : null,
              },
            } : current));
          }}
          onFinished={() => { void afterUnpublish(); }}
          previewDialog={env.preview?.unpublishDialog}
          previewProgress={env.preview?.unpublishProgress}
        />
      )}
      {/* CP-PO-05：延期、取消、延期後恢復（cpHost setStatus）的確認框；入口在右上「⋮」 */}
      {statusShown && statusOpen && (competition.status === 'published' || competition.status === 'postponed') ? (
        <StatusCompetitionDialog
          ct={ct}
          cid={cid}
          status={competition.status}
          canCancel={canCancel}
          actions={env.actions}
          previewOpen={env.preview?.statusDialog}
          onClose={() => setStatusOpen(false)}
          onDone={(next) => {
            setStatusOpen(false);
            setBundle((current) => (current?.competition
              ? { ...current, competition: { ...current.competition, status: next.status, statusReason: next.statusReason } }
              : current));
            toast.show({
              message: ct(next.status === 'postponed' ? 'statusDonePostponed' : next.status === 'cancelled' ? 'statusDoneCancelled' : 'statusDoneResumed'),
              tone: 'success',
            });
          }}
        />
      ) : null}
      {/* 分享（CP-SHARE）：位置比照活動詳情，緊接在主資訊下面；只給收到連結的人讀得到的賽事（已發布、未下架、公開）。 */}
      {frozen ? null : <ShareCompetitionButton ct={ct} competition={competition} loggedIn={Boolean(env.actor.uid)} />}
      {hostCards}
      {showHostEnd ? (
        // 主辦結束賽事的說明卡（新外觀卡 1b-5）：第一行結論跨兩欄，第二行左原因、右「恢復賽事」小鈕
        <CpCard class="d2-note">
          <p class="cpm-ended">{ct(competition.endedBy === 'auto' ? 'endedAutoLine' : 'endedLine', { date: formatTaipeiDate(competition.endedAt ?? now) })}</p>
          {competition.endReason ? <p class="cpm-reason"><b>{ct('reasonPrefix')}</b>　{competition.endReason}</p> : null}
          {hasPendingTie(standings) ? <p class="cpm-hint">{ct('endTieHint')}</p> : null}
          {allowRestore && !frozen ? (
            <div class="cpm-endact">
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => { setRestoreReason(''); setRestoreMessage(null); setRestoreOpen(true); }}>
                {ct('restore')}
              </Button>
            </div>
          ) : null}
        </CpCard>
      ) : null}
      {restoreOpen ? (
        <CpCard>
          <h2 class="cpm-h">{ct('restore')}</h2>
          <div class="cps-sheet-body">
            <Textarea
              label={ct('restoreReason')}
              required
              value={restoreReason}
              maxLength={100}
              rows={2}
              variant="fixed"
              onValueChange={setRestoreReason}
            />
            {restoreMessage ? <p class="cps-note cps-warn" role="alert">{restoreMessage}</p> : null}
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={() => setRestoreOpen(false)}>{ct('cancel')}</Button>
              <Button variant="primary" disabled={busy} loading={restoring} onClick={() => { void sendRestore(); }}>{ct('restore')}</Button>
            </div>
          </div>
        </CpCard>
      ) : null}
      <PublicBoard
        ct={ct}
        notices={competition.notices}
        hostOps={noticeHost}
        busy={busy}
        deletingId={noticeDeleting}
        onPost={publishNotice}
        onDelete={removeNotice}
      />
      {phase === 'recruit' ? (
      <>
      {infoCard}

      {divisions.map((division) => (
        <DivisionBlock key={division.dvId} division={division} entries={entries} pendingMine={myEntries.filter((entry) => entry.status === 'pending')} cid={cid} competition={competition} now={now} />
      ))}
      </>
      ) : (
        <>
          {/* 參賽隊伍（站長賽事回饋第 6 項）：報名截止後也看得到已核准隊伍。還沒排賽程或名單已鎖定預設展開，其餘預設收合（站長 12-10 改），
              已結束也畫、一律預設收合，點隊伍可進名單頁（站長 12-13，取代原本「已結束不畫」）；已結束不帶支持（Rules 拒寫），展開也不多讀。
              隊伍用頁面已有的隊徽查詢結果（已核准、上限 CP_READ_LIMIT.crest），不另讀。排好賽程的判斷也只看手上的資料。 */}
          {phase !== 'done' ? (
            <TeamsBlock key={teamsOpen ? 'open' : 'folded'} divisions={divisions} entries={entries} cid={cid} initialOpen={teamsOpen} uid={env.actor.uid} cheer={env.cheer !== undefined ? env.cheer : env.bundle ? null : createCheerPorts()} />
          ) : (
            <TeamsBlock divisions={divisions} entries={entries} cid={cid} initialOpen={false} uid={env.actor.uid} cheer={null} />
          )}
          <DetailPhaseBody
            ct={ct}
            phase={phase}
            divisions={divisions}
            crests={entries}
            summary={summary}
            standings={standings}
            now={now}
            fullSchedule={fullSchedule}
            onRequestFull={requestFullSchedule}
            clock={clock}
            nextIds={phase === 'live' && clock === 'keep' ? new Set((nextUp(summary, now)?.rows ?? []).map((row) => row.id)) : undefined}
            onOpenStandings={needRanking}
            venues={competition.venues}
            onOpenMatch={(mtId) => route(`/competitions/${cid}/matches/${mtId}/live`)}
            readMatch={(mtId) => env.repo.getMatch(cid, mtId)}
            fan={fanPorts && competition.fanLive !== false
              ? { counts: fanCounts, open: (request) => setFanOpen({ ...request, cid }) }
              : undefined}
            scorerState={scorerState}
            onOpenScorers={openScorers}
            renderStandings={(docs) => (
              <TieWorkspace
                ct={ct}
                docs={docs}
                crests={entries}
                divisions={divisions}
                canHost={noticeHost}
                canRule={tieHost}
                cid={cid}
                actions={env.actions}
                summary={fullSchedule ?? summary}
                injected={env.bundle != null}
                now={now}
                onStandings={setStandings}
                reload={async () => {
                  setStandings(await env.repo.listStandings(cid));
                }}
              />
            )}
          />
          {/* 報名截止後資訊卡放在賽程與積分下面，進行中首屏仍先看比賽（站長 12-03） */}
          {infoCard}
        </>
      )}

      {deleteBlock}

      <FanDialogHost
        ct={ct}
        context={fanPorts ? { ports: fanPorts, uid: env.actor.uid, moderator: async () => hostOps, signIn: env.signIn ?? cpSignIn, ...(env.now != null ? { now: env.now } : {}) } : null}
        request={fanOpen?.cid === cid ? fanOpen : null}
        onCount={(mtId, count) => setFanCounts((prev) => ({ ...prev, [mtId]: count }))}
        onClose={() => setFanOpen(null)}
      />

      {isAdmin && !frozen ? (
        <AdminPanel
          ct={ct}
          cid={cid}
          hidden={competition.hidden}
          actions={env.actions}
          repo={env.repo}
          hideOpen={hideOpen}
          setHideOpen={setHideOpen}
          reportsOpen={reportsShown}
          lock={moderateLock}
          onHiddenChange={setHiddenState}
        />
      ) : null}

      {registerOpen ? (
        <RegisterSheet
          ct={ct}
          cid={cid}
          uid={viewerUid}
          divisions={divisions}
          repClubs={clubs}
          coachClubs={coachClubs}
          units={env.entryUnits}
          register={(input) => env.actions.registerEntry(input)}
          bulkAdd={(input) => env.actions.bulkAddRoster(input)}
          withdraw={(input) => env.actions.withdrawEntry(input)}
          onClose={() => setRegisterOpen(false)}
          onDone={() => { void afterRegister(); }}
        />
      ) : null}

      {reportOpen ? (
        <BottomSheet
          open
          class="d2-panel"
          title={ct('reportTitle')}
          onClose={() => { setReportOpen(false); setReportError(null); }}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" onClick={() => { setReportOpen(false); setReportError(null); }}>{ct('cancel')}</Button>
              {reportGuest
                ? <Button variant="primary" loading={loginBusy} onClick={() => { void reportLogin(); }}>{ct('createLogin')}</Button>
                : <Button variant="primary" loading={busy} onClick={() => { void sendReport(); }}>{ct('reportSubmit')}</Button>}
            </div>
          )}
        >
          {reportGuest ? (
            <div class="cps-sheet-body">
              <p class="cps-lead" data-cp-report="login">{ct('reportLoginHint')}</p>
            </div>
          ) : (
          <div class="cps-sheet-body">
            <RadioGroup
              label={ct('reportReason')}
              value={reportReason}
              onValueChange={(value) => setReportReason(value as ReportReason)}
              options={REPORTS.map((reason) => ({ value: reason, label: reportLabels[reason] }))}
            />
            <Textarea
              label={ct('reportDetail')}
              required={reportReason === 'other'}
              value={reportDetail}
              maxLength={300}
              placeholder={ct('reportDetailPlaceholder')}
              onValueChange={setReportDetail}
            />
            {reportError ? <CpError reason={reportError.reason} params={reportError.params} /> : null}
          </div>
          )}
        </BottomSheet>
      ) : null}
    </CpFrame>
  );
}

function DivisionBlock({
  division,
  entries,
  pendingMine,
  cid,
  competition,
  now,
}: {
  division: DivisionDoc;
  entries: EntryDoc[];
  pendingMine: EntryDoc[];
  cid: string;
  competition: CompetitionDoc;
  now: number;
}): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const approved = entries.filter((entry) => entry.dvId === division.dvId && entry.status === 'approved');
  const pendingRows = pendingMine.filter((entry) => entry.dvId === division.dvId && !approved.some((row) => row.id === entry.id));
  const meta = [
    ct('rosterLine', {
      format: ct('formatN', { n: division.playersOnField }),
      min: division.rosterMin,
      max: division.rosterMax,
    }),
    division.minAge != null && division.maxAge != null
      ? ct('ageLimit', { min: division.minAge, max: division.maxAge })
      : '',
  ].filter(Boolean).join('　');
  const width = division.maxTeams > 0 ? Math.min(100, (division.approvedCount / division.maxTeams) * 100) : 0;
  const rowOf = (entry: EntryDoc, pending: boolean): JSX.Element => (
    <li class="cps-li" key={entry.id}>
      <a class="d2-div__team" href={`/competitions/${cid}/entries/${entry.id}`} onClick={(event) => { event.preventDefault(); event.stopPropagation(); route(`/competitions/${cid}/entries/${entry.id}`); }}>
        <span class="cps-li__main">
          <span class="cp3-tn">
            <TeamCrest teamId={entry.teamId} name={entry.name} teamLogo={entry.teamLogo} size={28} dot={subgroupDot(entry.id, entries)} />
            <EntryNameParts name={entry.name} subgroupName={entry.subgroupName} stack />
          </span>
        </span>
        {/* 顧問 §3.463：長隊名時「已核准」被擠成兩行。只在這一列讓標籤不縮、不換行，隊名讓位省略；不動共用 Badge。 */}
        <StatusTag kind="neutral" label={pending ? ct('pending') : ct('approved')} class="cps-li__tag" />
        <NextIcon />
      </a>
    </li>
  );
  return (
    // 組別卡（新外觀卡 1b-5）：隊伍列整列是連結（最小高 48），不靠外擴點擊區（原本只有名字那一條 232×26 可點）
    <CpCard class="d2-div">
      <div class="cps-head-row">
        <h3 class="cps-h">{division.name}</h3>
        <StatusTag kind={statusBadge(ct, competition, now).kind} label={statusBadge(ct, competition, now).label} />
      </div>
      <p class="cps-sub cps-nowrap">{meta}</p>
      {/* 報名費與停用的線上支付鈕只限俱樂部主辦（顧問 §3.257） */}
      {competition.hostType === 'club' ? <FeeLine amount={division.feePerTeam} /> : null}
      <div class="cps-bar" aria-hidden="true"><i style={`width:${width}%`} /></div>
      <p class="cps-cap"><span class={division.approvedCount >= division.maxTeams ? 'cph-nw cph-full' : 'cph-nw'}>{ct('approvedTeams', { teams: division.approvedCount, max: division.maxTeams })}</span></p>
      <ul class="cps-list">
        {approved.map((entry) => rowOf(entry, false))}
        {pendingRows.map((entry) => rowOf(entry, true))}
      </ul>
    </CpCard>
  );
}

/**
 * 預熱中／進行中／已結束的參賽隊伍收合卡（站長賽事回饋第 6 項；已結束 12-13 加入）。沿用共用收合列（.d2-foldcard＋.cp3-fold）與組別卡的隊伍列。
 * 進行中首屏不讀組別（divisions 是空的）：不分組、整串列出。已結束只有在補讀排序說明時才有組別。手上有組別且不只一組時用組名小標分段。
 */
function TeamsBlock({ divisions, entries, cid, initialOpen, uid, cheer }: {
  divisions: DivisionDoc[];
  entries: EntryDoc[];
  cid: string;
  initialOpen: boolean;
  uid: string | null;
  cheer: CheerPorts | null;
}): JSX.Element | null {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const [open, setOpen] = useState(initialOpen);
  const portsRef = useRef<CheerPorts | null>(cheer);
  const cheers = useCheers({ ports: portsRef.current, cid, uid, open, onSignIn: () => { void cpSignIn(); }, onFail: () => toast.show({ message: ct('cheerFailed'), tone: 'error' }) });
  const approved = entries.filter((entry) => entry.status === 'approved');
  if (approved.length === 0) return null;
  const known = new Set(divisions.map((division) => division.dvId));
  const groups: Array<{ key: string; name: string | null; rows: EntryDoc[] }> = divisions
    .map((division) => ({ key: division.dvId, name: division.name, rows: approved.filter((entry) => entry.dvId === division.dvId) }))
    .filter((group) => group.rows.length > 0);
  const rest = approved.filter((entry) => !known.has(entry.dvId));
  if (rest.length > 0) groups.push({ key: '', name: null, rows: rest });
  const titled = groups.length > 1;
  return (
    <CpCard class="d2-foldcard">
      <button type="button" class={`cp3-fold${open ? ' cp3-fold--open' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="d2-hicon"><TeamsIcon />{ct('teamsTitle', { n: approved.length })}</span>
        <ChevronIcon />
      </button>
      {open ? (
        <div class="d2-div cp-teams" data-teams>
          {groups.map((group, gi) => (
            <div key={group.key}>
              {/* 「人氣熱度」跟第一個組別名稱同一行（站長 12-11：不要多空白）；只有一組不顯示組名時才自成一小列 */}
              {titled && group.name ? (
                <h3 class="cp3-day cpc-hrow">{group.name}{gi === 0 && cheers.ready ? <span class="cpc-hd" aria-hidden="true">{ct('cheerHeat')}</span> : null}</h3>
              ) : gi === 0 && cheers.ready ? <div class="cpc-hd cpc-solo" aria-hidden="true">{ct('cheerHeat')}</div> : null}
              <ul class="cps-list">
                {group.rows.map((entry) => (
                  <li class={cheers.ready ? 'cps-li cpc-li' : 'cps-li'} key={entry.id}>
                    {cheers.ready ? <CheerBg entry={entry} pct={cheerPct(entry, entries, cheers.counts)} /> : null}
                    <a class="d2-div__team" href={`/competitions/${cid}/entries/${entry.id}`} onClick={(event) => { event.preventDefault(); route(`/competitions/${cid}/entries/${entry.id}`); }}>
                      <span class="cps-li__main">
                        <span class="cp3-tn">
                          <TeamCrest teamId={entry.teamId} name={entry.name} teamLogo={entry.teamLogo} size={28} dot={subgroupDot(entry.id, entries)} />
                          <EntryNameParts name={entry.name} subgroupName={entry.subgroupName} stack />
                        </span>
                      </span>
                      <NextIcon />
                    </a>
                    {cheers.ready ? (
                      <CheerButton
                        pct={cheerPct(entry, entries, cheers.counts)}
                        state={!uid ? 'anon' : cheers.mine.has(entry.id) ? 'on' : 'off'}
                        busy={cheers.busy}
                        label={ct(cheers.mine.has(entry.id) ? 'cheerUndoLabel' : 'cheerLabel', { name: entry.name, pct: cheerPct(entry, entries, cheers.counts) })}
                        onPress={() => cheers.press(entry.id)}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </CpCard>
  );
}

export default function CompetitionDetailPage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  if (injected) return <DetailView env={injected} cid={cid} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <DetailView env={{ actor, repo, actions: liveCpActions, route: { cid }, entryUnits: liveEntryUnits }} cid={cid} />}
    </LiveBoundary>
  );
}
