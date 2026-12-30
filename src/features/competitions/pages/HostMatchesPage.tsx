// 主辦賽程管理：依狀態給改期、登錄比分、確認、重置。寫入都帶 expectedRev。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Input } from '@/ui/Input';
import { Modal } from '@/ui/Modal';
import { PageSpinner } from '@/ui/PageSpinner';
import { RadioGroup } from '@/ui/RadioGroup';
import { Select } from '@/ui/Select';
import { Textarea } from '@/ui/Textarea';
import { toast } from '@/ui/Toast';
import { canEndCompetition, canHostOrCo, canShowFlexSchedule, hostEditsOpen, isCpAdmin } from '../access';
import { isPrimaryHostView } from '../delete-access';
import { representativeClubs } from '../rep-clubs';
import { liveCpActions } from '../actions';
import {
  applyDayShift,
  applySwap,
  clashSentence,
  dateAfterLast,
  extendLastMatchAt,
  parseConflict,
  slashDate,
  type ScheduleClash,
} from '../data/flex-schedule';
import {
  applyWrite,
  boundedReason,
  groupHostMatches,
  hostActions,
  type HostAction,
  hostBadgeKey,
  scoreEntryOpen,
  hostShowsScore,
  isTransportFailure,
  matchDigest,
  outcomeMatches,
  parseReschedule,
  reasonProblem,
  rescheduleDraft,
  sheetScore,
  stepScore,
  unconfirmedCount,
  type HostBadgeKey,
  type WriteIntent,
} from '../data/host-write';
import { formatKickoffClock } from '../data/schedule-present';
import { isMatchPending, sideLabel, slotNamer } from '../data/side-label';
import { rememberCompName } from '../data/comp-name-hint';
import { hostMatchesBoard, splitCount } from '../data/host-board';
import { competitionPhase } from '../data/present';
import { hasPendingTie } from '../data/tie-present';
import { CP_READ_LIMIT, type CompetitionDoc, type DivisionDoc, type EntryDoc, type MatchDoc, type MatchStatus, type StaffDoc } from '../data/types';
import type { CpBundle, CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { ctOrKey, useCompetitionsT, type CompetitionsT } from '../i18n';
import { undoClock } from '../live/clock';
import { LiveBoundary } from '../live';
import { appConfirm } from '@/ui/AppConfirm';
import { CpGate, CpLoadFailed, errorOf, loadFailOf, reasonText } from '../ui/feedback';
import { DateField } from '../ui/fields';
import { scheduleLabels } from '../ui/schedule-board';
import { CpCard, CpFrame, CpI18nPending, LockIcon, NextIcon } from '../ui/shell';
import { MoreMenu, type MoreMenuItem } from '../ui/more-menu';
import { StatusTag, type StatusKind } from '../ui/status-tag';
import { MatchWhen } from '../ui/match-row';
import { HostFlexCards, type FlexWriteResult, type ShiftRequest, type SwapRequest } from './host-flex';
import { HostVs, SlotSection, SlotSheet } from './host-slots';
import { applySlotTeams, slotBoardOf, slotOfEntry, type SlotBoard } from '../data/slot-board';
import { AckSheet } from '../ui/ack-sheet';
import { subgroupFirst } from '../ui/entry-name';
import { LiveLinkSheet, type LinkKind } from '../live-link/LiveLinkSheet';
import { createFanPorts } from '../data/fan-live';
import { Switch } from '@/ui/Switch';
import { highlightsOf, liveLinksOf, liveLinkUrl, type LiveLink } from '../live-link/platforms';
import { dangerConfirm } from '../ui/danger-confirm';

type Panel =
  | { kind: 'score'; mtId: string; home: number; away: number }
  | { kind: 'forfeit'; mtId: string; side: 'home' | 'away'; reason: string }
  | { kind: 'reset'; mtId: string; reason: string }
  | { kind: 'reschedule'; mtId: string; tbd: boolean; date: string; time: string; venueIdx: string }
  | { kind: 'cancel'; mtId: string; reason: string };

interface Hold {
  mtId: string;
  kind: Panel['kind'] | 'confirm';
  rev: number;
  retrying: boolean;
  message: string | null;
  updated: string | null;
  scoreConfirm: boolean;
}

function showScoreEntry(match: MatchDoc, nowMs: number): boolean {
  if (match.status === 'scheduled' || match.status === 'live' || match.status === 'halftime') return true;
  if (match.status === 'finished') return undoClock(match.finishedAt, nowMs) != null;
  return false;
}

function allowedOf(env: CpInjectedEnv, competition: CompetitionDoc | null, staff: StaffDoc | null): boolean {
  return canHostOrCo({
    staffRoles: staff?.roles ?? [],
    hostType: competition?.hostType ?? 'personal',
    hostTeamId: competition?.hostTeamId ?? null,
    repClubIds: representativeClubs(env.actor).map((club) => club.id),
    isAdmin: isCpAdmin(env.actor.role),
  });
}

async function loadBundle(env: CpInjectedEnv, cid: string): Promise<CpBundle | null> {
  const uid = env.actor.uid;
  const [competition, divisions, staff] = await Promise.all([
    env.repo.getCompetition(cid),
    env.repo.listDivisions(cid),
    uid ? env.repo.getStaff(cid, uid) : Promise.resolve(null),
  ]);
  if (!competition) return null;
  // 無權限的人進這頁不讀隊徽。隊徽只在看得到場次時才需要。
  if (!allowedOf(env, competition, staff)) {
    return { competition, divisions, entries: [], roster: [], privates: [], staff };
  }
  const entries = await env.repo.listEntriesForCrest(cid);
  return { competition, divisions, entries, roster: [], privates: [], staff };
}

function holdKind(intent: WriteIntent): Hold['kind'] {
  if (intent.kind === 'record') return 'score';
  if (intent.kind === 'walkover') return 'forfeit';
  return intent.kind;
}

/** 送出中按鈕的鍵：同一種動作的兩顆（儲存並確認／稍後確認、改期／強制改期）分開。 */
function actingKind(intent: WriteIntent): string {
  if (intent.kind === 'record') return intent.confirm ? 'record' : 'record-later';
  if (intent.kind === 'reschedule' && intent.force) return 'reschedule-force';
  return intent.kind;
}

function badgeKind(key: HostBadgeKey): StatusKind {
  if (key === 'live') return 'live';
  if (key === 'cancelled') return 'cancelled';
  return 'neutral';
}

function statusText(ct: CompetitionsT, status: MatchStatus): string {
  const key = hostBadgeKey(status);
  if (key === 'sched') return ct('matchUnplayed');
  if (key === 'pending') return ct('matchPending');
  if (key === 'confirmed') return ct('matchConfirmed');
  if (key === 'forfeit') return ct('matchForfeit');
  if (key === 'moved') return ct('matchMoved');
  if (key === 'cancelled') return ct('matchCancelled');
  if (key === 'live') return ct('phaseLive');
  return '';
}

function HostMatchesView({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const [bundle, setBundle] = useState<CpBundle | null>(env.bundle ?? null);
  const [matches, setMatches] = useState<MatchDoc[]>(() => (env.matches ? [...env.matches] : []));
  const [phase, setPhase] = useState(env.bundle ? 'ready' : 'loading');
  const [panel, setPanel] = useState<Panel | null>(null);
  // 以最新狀態為基準更新（避免連續輸入時用到舊的 panel 閉包，把前一次修改蓋掉）
  const patchPanel = (fields: Record<string, unknown>): void => {
    setPanel((current) => (current ? ({ ...current, ...fields } as typeof current) : current));
  };
  const [hold, setHold] = useState<Hold | null>(null);
  const [busy, setBusy] = useState(false);
  // 送出中的是哪一顆（<動作>:<mtId>、retry:<mtId>、end）：只讓那顆轉圈，busy 只負責停用
  const [acting, setActing] = useState<string | null>(null);
  // 「重新送出」觸發的那次寫入標成 retry（只讓重新送出鈕轉圈，不讓面板原本的送出鈕跟著轉）
  const viaRetry = useRef(false);
  // 主辦已確認「比分與進球紀錄不一致仍要用」的那一次；同場、同版本、同比分重送時不再問。
  const goalsAck = useRef<string | null>(null);
  const [posted, setPosted] = useState(false);
  const [reschedClash, setReschedClash] = useState<ScheduleClash | null>(null);
  // 直播／精華連結（站長 12-09）：不走 rev／hold 流程（後端不核 rev）。match 是打開面板當下那一份，送出時當 expected。
  const [linkFor, setLinkFor] = useState<{ match: MatchDoc; kind: LinkKind } | null>(null);
  const [linkErr, setLinkErr] = useState<string | null>(null);
  // 別人剛改過（LIVE_CHANGED）：關閉面板時重讀該場
  const [linkStale, setLinkStale] = useState(false);
  // 觀眾分享直播開關（沒有接點就不畫）
  const [fanPorts] = useState(() => (env.fan !== undefined ? env.fan : env.bundle ? null : createFanPorts()));
  const [fanSaving, setFanSaving] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [endReason, setEndReason] = useState('');
  const [endMessage, setEndMessage] = useState<string | null>(null);
  const [endTie, setEndTie] = useState(false);
  const endSeq = useRef(0);
  // 籤位區（站長 12-09）：開著的籤位清單、要隨機抽籤的組、隊徽那份讀不齊時補讀的本組核准隊
  const [slotSheet, setSlotSheet] = useState<{ dvId: string; n: number } | null>(null);
  const [shuffleDv, setShuffleDv] = useState<string | null>(null);
  const [shuffleError, setShuffleError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [dvTeams, setDvTeams] = useState<Record<string, EntryDoc[]>>({});
  const lock = useRef(false);
  const scoreConfirmRef = useRef(true);
  const now = env.now ?? Date.now();
  const repKey = representativeClubs(env.actor).map((club) => club.id).join('\n');
  const repPending = env.actor.repClubsPending === true;

  useEffect(() => {
    if (env.bundle) {
      if (!env.matches && allowedOf(env, env.bundle.competition, env.bundle.staff)) {
        let alive = true;
        void env.repo.listMatches(cid).then((rows) => {
          if (alive) setMatches(rows);
        }).catch(() => undefined);
        return () => {
          alive = false;
        };
      }
      return undefined;
    }
    // 登入判定中或代表清單還在讀：先等，不用空身分先讀一輪（冷開多讀），也不把代表當成無權限。
    if (env.actor.authPending || repPending) return undefined;
    let alive = true;
    void (async () => {
      const next = await loadBundle(env, cid);
      if (!alive) return;
      if (!next?.competition) {
        setPhase('missing');
        return;
      }
      setBundle(next);
      if (allowedOf(env, next.competition, next.staff)) setMatches(await env.repo.listMatches(cid));
      if (alive) setPhase('ready');
    })().catch((err: unknown) => {
      if (alive) setPhase(loadFailOf(err));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.actor.authPending, env.actor.uid, env.actor.role, env.bundle, env.matches, repKey, repPending]);

  const competition = bundle?.competition ?? null;
  const divisions = bundle?.divisions ?? [];
  const crests = bundle?.entries ?? [];
  // Opus 審 P2-3：籤位模式的組，隊徽那份（全賽事上限 32）讀不齊核准數時，補讀本組核准隊（每組 ≤17 讀）；讀失敗就不畫籤位表
  const slotAllowed = competition != null && allowedOf(env, competition, bundle?.staff ?? null);
  const missingDvs = slotAllowed
    ? divisions.filter((d) => d.slotMode === true && !dvTeams[d.dvId]
      && crests.filter((row) => row.dvId === d.dvId && row.status === 'approved').length < d.approvedCount).map((d) => d.dvId).join(',')
    : '';
  useEffect(() => {
    if (!missingDvs) return undefined;
    let alive = true;
    for (const dvId of missingDvs.split(',')) {
      void (async () => {
        try {
          const rows = await env.repo.listApprovedInDivision(cid, dvId);
          if (alive) setDvTeams((cur) => ({ ...cur, [dvId]: rows }));
        } catch {
          // 不畫這組籤位表
        }
      })();
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, missingDvs]);
  const compName = competition?.name;
  useEffect(() => {
    // 頁首賽事名小字：記下來給人員、指派頁用（不為名稱多讀）。
    if (compName) rememberCompName(cid, compName);
  }, [cid, compName]);

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  if (env.actor.authPending || phase === 'loading') return <div class="cps-root"><PageSpinner /></div>;
  if (phase === 'error' || phase === 'hidden' || !competition) {
    return <CpLoadFailed title={ct('hostListTitle')} fail={phase === 'hidden' ? 'hidden' : 'error'} />;
  }
  if (!allowedOf(env, competition, bundle?.staff ?? null)) {
    return (
      <CpFrame flat title={ct('hostListTitle')}>
        <CpGate icon={<LockIcon />} text={ct('reason.NOT_HOST')}>
          <Button variant="primary" onClick={() => route(`/competitions/${cid}`)}>{ct('backToCompetition')}</Button>
        </CpGate>
      </CpFrame>
    );
  }

  const comp: CompetitionDoc = competition;

  function digest(match: MatchDoc): string {
    return matchDigest(match, { tbd: ct('timeTbd'), status: statusText(ct, match.status), nameOf: slotNamer(ct) });
  }

  function replaceMatch(next: MatchDoc): void {
    setMatches((rows) => rows.map((row) => (row.id === next.id ? next : row)));
  }

  async function toggleFan(open: boolean): Promise<void> {
    if (!fanPorts || fanSaving) return;
    setFanSaving(true);
    try {
      await fanPorts.setOpen({ cid, open });
      setBundle((current) => {
        if (!current?.competition) return current;
        const next: CompetitionDoc = { ...current.competition };
        if (open) delete next.fanLive;
        else next.fanLive = false;
        return { ...current, competition: next };
      });
    } catch (err) {
      const info = errorOf(err);
      toast.show({ message: reasonText(ct, info.reason, info.params), tone: 'error' });
    } finally {
      setFanSaving(false);
    }
  }

  function openLinks(match: MatchDoc, kind: LinkKind): void {
    setLinkErr(null);
    setLinkStale(false);
    setLinkFor({ match, kind });
  }

  function closeLinks(): void {
    if (busy || !linkFor) return;
    const mtId = linkFor.match.id;
    setLinkFor(null);
    if (!linkStale) return;
    void env.repo.getMatch(cid, mtId).then(
      (next) => { if (next) replaceMatch(next); },
      () => { toast.show({ message: ct('loadFailed'), tone: 'error' }); },
    );
  }

  async function submitLinks(links: LiveLink[]): Promise<void> {
    if (!linkFor || busy) return;
    const { match, kind } = linkFor;
    const hl = kind === 'hl';
    const mtId = match.id;
    const sent = links.map((link) => ({ url: liveLinkUrl(link), ...(link.n ? { name: link.n } : {}) }));
    setBusy(true);
    setActing(`${kind}:${mtId}`);
    setLinkErr(null);
    try {
      const result = hl
        ? await env.actions.setMatchHighlights({ cid, mtId, items: sent, expected: match.hl ?? [] })
        : await env.actions.setMatchLive({ cid, mtId, links: sent, expected: match.live ?? [] });
      // 回應帶存好的清單（名稱經伺服器清理）；下次打開要用它當 expected。沒帶就用送出的內容。
      const stored = (result as { live?: unknown; hl?: unknown } | null | undefined)?.[hl ? 'hl' : 'live'];
      const saved = Array.isArray(stored) ? stored : hl ? links.map(({ id, n }) => (n ? { id, n } : { id })) : links;
      setMatches((rows) => rows.map((row) => {
        if (row.id !== mtId) return row;
        const next: MatchDoc = { ...row };
        if (hl) {
          const list = highlightsOf(saved);
          if (list.length) next.hl = list;
          else delete next.hl;
        } else {
          const list = liveLinksOf(saved);
          if (list.length) next.live = list;
          else delete next.live;
        }
        return next;
      }));
      toast.show({ message: ct(hl ? 'hlSaved' : 'liveSaved'), tone: 'success' });
      setLinkFor(null);
    } catch (err) {
      const info = errorOf(err);
      if (info.reason === 'LIVE_CHANGED') setLinkStale(true);
      setLinkErr(reasonText(ct, info.reason, info.params));
    } finally {
      setBusy(false);
      setActing(null);
    }
  }

  function withVenue(next: MatchDoc, venueIdx: number | null): MatchDoc {
    if (venueIdx == null) return { ...next, venueName: null };
    return { ...next, venueName: comp.venues[venueIdx]?.name ?? null };
  }

  async function reread(mtId: string): Promise<MatchDoc | null> {
    try {
      const rows = await env.repo.listMatches(cid);
      return rows.find((row) => row.id === mtId) ?? null;
    } catch {
      return null;
    }
  }

  const goalsKey = (mtId: string, rev: number, score: { home: number; away: number }): string => `${mtId}:${rev}:${score.home}-${score.away}`;

  /** 比分與進球紀錄不一致：問主辦要不要照用。不是這種錯誤回 null。 */
  async function askGoals(info: { reason: string; params: Record<string, unknown> }, intent: WriteIntent, mtId: string, rev: number): Promise<boolean | null> {
    if (info.reason !== 'SCORE_MISMATCH' || info.params['canOverride'] !== true) return null;
    if (intent.kind !== 'record' && intent.kind !== 'confirm') return null;
    const { home, away } = intent.score;
    const ok = await appConfirm(
      ct('goalsMismatchAsk', { h: home, a: away, gh: Number(info.params['home']), ga: Number(info.params['away']) }),
      { okText: ct('goalsMismatchOk', { h: home, a: away }), danger: false },
    );
    if (ok) goalsAck.current = goalsKey(mtId, rev, intent.score);
    return ok;
  }

  async function dispatch(intent: WriteIntent, mtId: string, rev: number): Promise<void> {
    if (intent.kind === 'record') {
      await env.actions.recordResult({
        cid, mtId, expectedRev: rev, score: intent.score, confirm: intent.confirm,
        ...(goalsAck.current === goalsKey(mtId, rev, intent.score) ? {} : { checkGoals: true }),
      });
      return;
    }
    if (intent.kind === 'confirm') {
      await env.actions.confirmMatchResult({
        cid, mtId, expectedRev: rev,
        ...(goalsAck.current === goalsKey(mtId, rev, intent.score) ? {} : { checkGoals: true }),
      });
      return;
    }
    if (intent.kind === 'walkover') {
      await env.actions.setWalkover({
        cid, mtId, expectedRev: rev, forfeitSide: intent.forfeitSide, reason: intent.reason,
      });
      return;
    }
    if (intent.kind === 'reset') {
      await env.actions.resetMatch({ cid, mtId, expectedRev: rev, reason: intent.reason });
      return;
    }
    if (intent.kind === 'cancel') {
      await env.actions.cancelMatch({ cid, mtId, expectedRev: rev, reason: intent.reason });
      return;
    }
    await env.actions.rescheduleMatch({
      cid,
      mtId,
      expectedRev: rev,
      kickoffAt: intent.kickoffAt,
      venueIdx: intent.venueIdx,
      ...(intent.force ? { force: true } : {}),
    });
  }

  function remember(intent: WriteIntent, mtId: string, rev: number, retrying: boolean, message: string | null, updated: string | null): void {
    setHold({
      mtId,
      kind: holdKind(intent),
      rev,
      retrying,
      message,
      updated,
      scoreConfirm: intent.kind === 'record' ? intent.confirm : scoreConfirmRef.current,
    });
  }

  async function commit(mtId: string, rev: number, intent: WriteIntent): Promise<void> {
    const retried = viaRetry.current;
    viaRetry.current = false;
    if (lock.current) return;
    lock.current = true;
    setActing(retried ? `retry:${mtId}` : `${actingKind(intent)}:${mtId}`);
    setBusy(true);
    const wasRetry = hold?.retrying === true && hold.mtId === mtId;
    let resend = false;
    try {
      await dispatch(intent, mtId, rev);
      const current = matches.find((row) => row.id === mtId);
      if (current) {
        let next = applyWrite(current, intent);
        if (intent.kind === 'reschedule') next = withVenue(next, intent.venueIdx);
        replaceMatch(next);
      }
      if (intent.kind === 'reschedule') {
        setPosted(true);
        setReschedClash(null);
      }
      setPanel(null);
      setHold(null);
    } catch (err) {
      const info = errorOf(err);
      const useScore = await askGoals(info, intent, mtId, rev);
      if (useScore != null) {
        // 沒有寫入過：取消就留在原畫面，比分照主辦輸入的留著
        remember(intent, mtId, rev, false, null, null);
        resend = useScore;
        return;
      }
      if (info.reason === 'SCHEDULE_CONFLICT' && intent.kind === 'reschedule') {
        const clash = parseConflict(info.params);
        if (clash) {
          // 撞期只留警示框。不要同時 toast，也不要把同一句放進 hold.message。
          setReschedClash(clash);
          remember(intent, mtId, rev, false, null, null);
          return;
        }
      }
      if (info.reason === 'REV_CONFLICT') {
        const latest = await reread(mtId);
        if (wasRetry && latest && outcomeMatches(intent, latest)) {
          replaceMatch(latest);
          if (intent.kind === 'reschedule') {
            setPosted(true);
            setReschedClash(null);
          }
          setPanel(null);
          setHold(null);
          toast.show({ message: digest(latest), tone: 'success' });
          return;
        }
        const lead = intent.kind === 'confirm' ? ct('matchUpdatedShort') : ct('matchUpdated');
        toast.show({ message: lead, tone: 'error' });
        if (latest) replaceMatch(latest);
        remember(intent, mtId, latest?.rev ?? rev, false, null, latest ? digest(latest) : lead);
        return;
      }
      const message = reasonText(ct, info.reason, info.params);
      toast.show({ message, tone: 'error' });
      remember(intent, mtId, rev, isTransportFailure(info.reason), message, null);
    } finally {
      lock.current = false;
      setActing(null);
      setBusy(false);
      if (resend) await commit(mtId, rev, intent);
    }
  }

  function openScore(match: MatchDoc): void {
    if (lock.current) return;
    const score = sheetScore(match);
    setPanel({ kind: 'score', mtId: match.id, home: score.home, away: score.away });
    setHold({
      mtId: match.id, kind: 'score', rev: match.rev, retrying: false, message: null, updated: null, scoreConfirm: true,
    });
  }

  function openForfeit(match: MatchDoc): void {
    if (lock.current) return;
    setPanel({ kind: 'forfeit', mtId: match.id, side: 'home', reason: '' });
    setHold({
      mtId: match.id, kind: 'forfeit', rev: match.rev, retrying: false, message: null, updated: null, scoreConfirm: false,
    });
  }

  function openReset(match: MatchDoc): void {
    if (lock.current) return;
    setPanel({ kind: 'reset', mtId: match.id, reason: '' });
    setHold({
      mtId: match.id, kind: 'reset', rev: match.rev, retrying: false, message: null, updated: null, scoreConfirm: false,
    });
  }

  function openCancel(match: MatchDoc): void {
    if (lock.current) return;
    setPanel({ kind: 'cancel', mtId: match.id, reason: '' });
    setHold({
      mtId: match.id, kind: 'cancel', rev: match.rev, retrying: false, message: null, updated: null, scoreConfirm: false,
    });
  }

  function openReschedule(match: MatchDoc): void {
    if (lock.current) return;
    const draft = rescheduleDraft(match, comp.venues.length);
    // 打開改期時清掉上一則「已自動發布公告」，避免看起來像這次已經成功。
    setPosted(false);
    setReschedClash(null);
    setPanel({ kind: 'reschedule', mtId: match.id, ...draft });
    setHold({
      mtId: match.id, kind: 'reschedule', rev: match.rev, retrying: false, message: null, updated: null, scoreConfirm: false,
    });
  }

  function closePanel(): void {
    if (lock.current) return;
    setPanel(null);
    setHold((cur) => (cur?.kind === 'confirm' ? cur : null));
  }

  async function submitScore(confirmFlag: boolean): Promise<void> {
    if (!panel || panel.kind !== 'score' || !hold || hold.mtId !== panel.mtId) return;
    scoreConfirmRef.current = confirmFlag;
    await commit(panel.mtId, hold.rev, {
      kind: 'record',
      score: { home: panel.home, away: panel.away },
      confirm: confirmFlag,
    });
  }

  async function submitForfeit(): Promise<void> {
    if (!panel || panel.kind !== 'forfeit' || !hold) return;
    const problem = reasonProblem(panel.reason);
    if (problem) {
      const params = problem === 'FIELD_LENGTH' ? { min: 1, max: 200 } : undefined;
      const message = reasonText(ct, problem, params);
      toast.show({ message, tone: 'error' });
      setHold({ ...hold, message, updated: null });
      return;
    }
    await commit(panel.mtId, hold.rev, {
      kind: 'walkover',
      forfeitSide: panel.side,
      reason: panel.reason.trim(),
    });
  }

  async function submitReset(): Promise<void> {
    if (!panel || panel.kind !== 'reset' || !hold) return;
    const problem = reasonProblem(panel.reason);
    if (problem) {
      const params = problem === 'FIELD_LENGTH' ? { min: 1, max: 200 } : undefined;
      const message = reasonText(ct, problem, params);
      toast.show({ message, tone: 'error' });
      setHold({ ...hold, message, updated: null });
      return;
    }
    await commit(panel.mtId, hold.rev, { kind: 'reset', reason: panel.reason.trim() });
  }

  async function submitCancel(): Promise<void> {
    if (!panel || panel.kind !== 'cancel' || !hold) return;
    const problem = boundedReason(panel.reason, 2, 100);
    if (problem) {
      const params = problem === 'FIELD_LENGTH' ? { min: 2, max: 100 } : undefined;
      const message = reasonText(ct, problem, params);
      toast.show({ message, tone: 'error' });
      setHold({ ...hold, retrying: false, message, updated: null });
      return;
    }
    await commit(panel.mtId, hold.rev, { kind: 'cancel', reason: panel.reason.trim() });
  }

  function openEnd(): void {
    setEndReason('');
    setEndMessage(null);
    setEndOpen(true);
    endSeq.current += 1;
    const seq = endSeq.current;
    const known = env.schedule?.standings;
    if (known) {
      setEndTie(hasPendingTie(known));
      return;
    }
    setEndTie(false);
    void env.repo.listStandings(cid).then((rows) => {
      if (endSeq.current !== seq) return;
      setEndTie(hasPendingTie(rows));
    }).catch(() => undefined);
  }

  async function submitEnd(): Promise<void> {
    if (lock.current) return;
    const problem = boundedReason(endReason, 2, 100);
    if (problem) {
      const params = problem === 'FIELD_LENGTH' ? { min: 2, max: 100 } : undefined;
      const message = reasonText(ct, problem, params);
      toast.show({ message, tone: 'error' });
      setEndMessage(message);
      return;
    }
    lock.current = true;
    setActing('end');
    setBusy(true);
    setEndMessage(null);
    try {
      const reason = endReason.trim();
      await env.actions.endCompetition({ cid, reason });
      setBundle((current) => {
        if (!current?.competition) return current;
        return {
          ...current,
          competition: { ...current.competition, endedAt: now, endedBy: 'host', endReason: reason },
        };
      });
      setEndOpen(false);
      setEndReason('');
    } catch (err) {
      const info = errorOf(err);
      const message = reasonText(ct, info.reason, info.params);
      toast.show({ message, tone: 'error' });
      setEndMessage(message);
    } finally {
      lock.current = false;
      setActing(null);
      setBusy(false);
    }
  }

  async function submitReschedule(force = false): Promise<void> {
    if (!panel || panel.kind !== 'reschedule' || !hold) return;
    const parsed = parseReschedule({
      tbd: panel.tbd,
      date: panel.date,
      time: panel.time,
      venueIdx: panel.venueIdx,
      venueCount: comp.venues.length,
    });
    if (!parsed.ok) {
      const message = reasonText(ct, parsed.reason);
      toast.show({ message, tone: 'error' });
      setHold({ ...hold, retrying: false, message, updated: null });
      return;
    }
    setPosted(false);
    await commit(panel.mtId, hold.rev, {
      kind: 'reschedule',
      kickoffAt: parsed.kickoffAt,
      venueIdx: parsed.venueIdx,
      force,
    });
  }

  function rememberLast(rows: readonly MatchDoc[]): void {
    setBundle((current) => {
      if (!current?.competition) return current;
      const lastMatchAt = extendLastMatchAt(
        current.competition.lastMatchAt,
        rows.map((row) => row.kickoffAt),
      );
      if (lastMatchAt === current.competition.lastMatchAt) return current;
      return { ...current, competition: { ...current.competition, lastMatchAt } };
    });
  }

  function flexFailure(err: unknown): FlexWriteResult {
    const info = errorOf(err);
    toast.show({ message: reasonText(ct, info.reason, info.params), tone: 'error' });
    if (info.reason === 'SCHEDULE_CONFLICT') return { ok: false, clash: parseConflict(info.params) };
    return { ok: false, clash: null };
  }

  async function runShift(input: ShiftRequest): Promise<FlexWriteResult> {
    if (lock.current) return { ok: false, clash: null };
    setPosted(false);
    lock.current = true;
    setBusy(true);
    try {
      await env.actions.shiftMatchDay({
        cid,
        fromDate: input.fromDate,
        toDate: input.toDate,
        reason: input.reason,
        ...(input.force ? { force: true } : {}),
      });
      const next = applyDayShift(matches, input.fromDate, input.toDate);
      setMatches(next);
      rememberLast(next);
      setPosted(true);
      return { ok: true };
    } catch (err) {
      return flexFailure(err);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  // ── 籤位區（站長 12-09）：鎖定前寫 assignSlot（preSlots），鎖定後寫 swapSlots（draw）；兩份都是報隊管理讀的同一份 ──
  /** 本組已核准隊：隊徽那份讀不齊（上限 32）時用補讀的那份。 */
  function teamsOf(dvId: string): EntryDoc[] {
    return dvTeams[dvId] ?? crests.filter((row) => row.dvId === dvId && row.status === 'approved');
  }
  function boardOf(division: DivisionDoc): SlotBoard | null {
    if (!slotsEditable) return null;
    // Opus 審 P2-3：隊徽那份（全賽事上限 32）讀不齊這組時，等補讀完才畫，不把有隊的格子畫成未指定
    if (teamsOf(division.dvId).length < division.approvedCount) return null;
    // Opus 審 P3-2：下架賽事鎖定前連管理員也不能改預貼（後端 COMPETITION_HIDDEN），不畫
    if (comp.hidden && comp.rostersLockedAt == null) return null;
    return slotBoardOf(division, teamsOf(division.dvId), matches, { locked: comp.rostersLockedAt != null, started: now >= comp.firstMatchAt });
  }
  /** Opus 審 P2-2：別人剛改過籤位或鎖定／解鎖（版號、階段不符），重讀賽事、組別、場次再讓人重選（≤ 1＋8＋100 讀）。 */
  const STALE_SLOT = new Set(['PRESLOT_CHANGED', 'SCHEDULE_CHANGED', 'ROSTERS_LOCKED', 'ROSTERS_NOT_LOCKED', 'SLOTS_NOT_FILLED']);
  async function refreshSlots(reason: string): Promise<void> {
    if (!STALE_SLOT.has(reason)) return;
    try {
      const [nextComp, nextDivs, rows] = await Promise.all([env.repo.getCompetition(cid), env.repo.listDivisions(cid), env.repo.listMatches(cid)]);
      if (!nextComp) return;
      setBundle((cur) => (cur ? { ...cur, competition: nextComp, divisions: nextDivs } : cur));
      setMatches(rows);
    } catch {
      // 讀不到就維持畫面，錯誤訊息照樣顯示
    }
  }
  function slotFail(err: unknown): void {
    const info = errorOf(err);
    toast.show({ message: reasonText(ct, info.reason, info.params), tone: 'error' });
    void refreshSlots(info.reason);
  }
  function openSlot(division: DivisionDoc, n: number): void {
    if (!busy) setSlotSheet({ dvId: division.dvId, n });
  }
  function patchDivision(dvId: string, fields: Partial<DivisionDoc>): void {
    setBundle((cur) => (cur ? { ...cur, divisions: cur.divisions.map((row) => (row.dvId === dvId ? { ...row, ...fields } : row)) } : cur));
  }
  async function pickSlotTeam(division: DivisionDoc, board: SlotBoard, n: number, entry: EntryDoc | null): Promise<void> {
    if (lock.current) return;
    const cell = board.cells[n - 1];
    const from = entry ? slotOfEntry(board, entry.id) : null;
    if (entry && from === n) { setSlotSheet(null); return; }
    const holder = cell?.entry ?? null;
    if (entry && holder) {
      const ask = from != null
        ? ct(board.phase === 'pre' ? 'preSlotSwapAsk' : 'slotSwapAsk', { a: from, an: entry.name, b: n, bn: holder.name })
        : ct('preSlotTakeAsk', { b: n, bn: holder.name, an: entry.name });
      const ok = await dangerConfirm(ask, { okText: ct(from != null ? 'slotSwapOk' : 'preSlotTakeOk'), danger: true });
      if (!ok || lock.current) return;
    }
    lock.current = true;
    setBusy(true);
    try {
      if (board.phase === 'pre') {
        const target = entry ?? holder;
        if (!target) return;
        const res = await env.actions.assignSlot({ cid, dvId: division.dvId, enId: target.id, slot: entry ? n : null, ver: division.preSlotsVer ?? 0 });
        patchDivision(res.dvId, { preSlots: res.preSlots, preSlotsVer: res.ver });
      } else if (entry && from != null) {
        const res = await env.actions.swapSlots({ cid, dvId: division.dvId, slotA: n, slotB: from, version: division.schedVersion ?? 0 });
        const old = division.drawSlots ?? [];
        const draw = old.map((id, i) => (i === n - 1 ? old[from - 1] ?? id : i === from - 1 ? old[n - 1] ?? id : id));
        patchDivision(res.dvId, { drawSlots: draw, schedVersion: res.version });
        const swapped = new Map<number, EntryDoc>();
        if (holder) swapped.set(from, holder);
        swapped.set(n, entry);
        setMatches((rows) => applySlotTeams(rows, division.dvId, swapped));
        toast.show({ message: ct('slotSwapDone', { a: Math.min(n, from), b: Math.max(n, from) }), tone: 'success' });
      }
      setSlotSheet(null);
    } catch (err) {
      setSlotSheet(null);
      slotFail(err);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function runShuffle(division: DivisionDoc, board: SlotBoard): Promise<void> {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setShuffleError(null);
    try {
      const res = await env.actions.shuffleSlots({ cid, dvId: division.dvId, phase: board.phase, ver: board.phase === 'pre' ? division.preSlotsVer ?? 0 : division.schedVersion ?? 0 });
      if (res.phase === 'pre') {
        patchDivision(res.dvId, { preSlots: res.preSlots, preSlotsVer: res.ver });
      } else {
        patchDivision(res.dvId, { drawSlots: res.slots, schedVersion: res.ver });
        const byId = new Map(teamsOf(division.dvId).map((row) => [row.id, row]));
        const next = new Map<number, EntryDoc>();
        res.slots.forEach((id, i) => { const row = byId.get(id); if (row) next.set(i + 1, row); });
        setMatches((rows) => applySlotTeams(rows, division.dvId, next));
      }
      setShuffleDv(null);
      toast.show({ message: ct('slotShuffleDone'), tone: 'success' });
    } catch (err) {
      const info = errorOf(err);
      setShuffleError(info);
      void refreshSlots(info.reason);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function runSwap(input: SwapRequest): Promise<FlexWriteResult> {
    if (lock.current) return { ok: false, clash: null };
    setPosted(false);
    lock.current = true;
    setBusy(true);
    try {
      await env.actions.swapMatches({
        cid,
        mtIdA: input.mtIdA,
        mtIdB: input.mtIdB,
        expectedRevA: input.expectedRevA,
        expectedRevB: input.expectedRevB,
        reason: input.reason,
        ...(input.force ? { force: true } : {}),
      });
      const next = applySwap(matches, input.mtIdA, input.mtIdB);
      setMatches(next);
      rememberLast(next);
      setPosted(true);
      return { ok: true };
    } catch (err) {
      // 版次衝突時兩場都可能已被別人改過，比照其他寫入重讀整份場次再更新畫面。
      if (errorOf(err).reason === 'REV_CONFLICT') {
        try {
          const rows = await env.repo.listMatches(cid);
          setMatches(rows);
          rememberLast(rows);
        } catch {
          // 讀不到最新場次時仍提示衝突，畫面留舊資料。
        }
      }
      return flexFailure(err);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function submitConfirm(match: MatchDoc): Promise<void> {
    const rev = hold?.kind === 'confirm' && hold.mtId === match.id ? hold.rev : match.rev;
    await commit(match.id, rev, { kind: 'confirm', score: { home: match.score.home, away: match.score.away } });
  }

  function retry(): void {
    if (!hold) return;
    // 各 submit 在第一個 await 前就同步呼叫 commit，commit 會讀走這個標記；沒走到 commit（驗證不過）就在下面清掉。
    viaRetry.current = true;
    try {
      retryHeld();
    } finally {
      viaRetry.current = false;
    }
  }

  function retryHeld(): void {
    if (!hold) return;
    if (hold.kind === 'score') {
      void submitScore(scoreConfirmRef.current);
      return;
    }
    if (hold.kind === 'forfeit') {
      void submitForfeit();
      return;
    }
    if (hold.kind === 'reset') {
      void submitReset();
      return;
    }
    if (hold.kind === 'cancel') {
      void submitCancel();
      return;
    }
    if (hold.kind === 'reschedule') {
      void submitReschedule();
      return;
    }
    const match = matches.find((row) => row.id === hold.mtId);
    if (match) void submitConfirm(match);
  }

  // Flash 初審 P2：重送遇 REV_CONFLICT 且這場已被別人改成不同內容時，鎖住面板的送出鈕，
  // 要主辦關閉面板、看過最新內容後重新操作，避免用舊輸入覆蓋新結果。
  const staleHold = hold?.updated != null;

  function notice(kind: Hold['kind'], mtId: string): JSX.Element | null {
    if (!hold || hold.kind !== kind || hold.mtId !== mtId) return null;
    if (!hold.message && !hold.updated && !hold.retrying) return null;
    const lead = hold.kind === 'confirm' ? ct('matchUpdatedShort') : ct('matchUpdated');
    return (
      <div>
        {hold.updated ? (
          <div role="status">
            <p>{lead}</p>
            {hold.updated !== lead ? <p>{hold.updated}</p> : null}
          </div>
        ) : null}
        {hold.message ? <p class="cps-note cps-warn" role="alert">{hold.message}</p> : null}
        {hold.retrying ? (
          <div class="cps-actions">
            <Button variant="secondary" disabled={busy} loading={acting === `retry:${hold.mtId}`} onClick={retry}>{ct('retrySubmit')}</Button>
          </div>
        ) : null}
      </div>
    );
  }

  const groups = groupHostMatches(matches, divisions, now, scheduleLabels(ct));
  const active = panel ? matches.find((row) => row.id === panel.mtId) ?? null : null;
  // 已發布、未結束就顯示結束賽事；延期、草稿不顯示。站長 11-23：沒排賽程也要能手動結束（後端同步拿掉 SCHEDULE_REQUIRED），取代原本「已有場次才顯示」。
  const isAdmin = isCpAdmin(env.actor.role);
  // 下架時只留管理員（後端 hostComp：hidden 且非管理員回 COMPETITION_HIDDEN，一致性盤點 #14）。
  const hiddenBlock = comp.hidden && !isAdmin;
  // 站長 12-10：結束賽事只限主辦（俱樂部賽事＝目前代表；個人賽事＝staff host）或管理員；協辦看不到這個入口。
  const primary = isAdmin || isPrimaryHostView({
    hostType: comp.hostType,
    hostTeamId: comp.hostTeamId,
    staffRoles: bundle?.staff?.roles ?? [],
    repClubIds: representativeClubs(env.actor).map((club) => club.id),
  });
  const showEnd = canEndCompetition(comp) && !hiddenBlock && primary;
  // 順延／對調：末場確認結束 3 天內主辦仍可用，管理員不受限（一致性盤點 #4）。沒有場次不顯示。
  const showFlex = canShowFlexSchedule(comp, isAdmin, now) && matches.length > 0;
  // 籤位區：與順延／對調同一組前提（已發布、未下架、結束後寬限內）
  const slotsEditable = canShowFlexSchedule(comp, isAdmin, now);
  // 站長 12-09 第二輪：只有一個組別、且有「調整賽程」那一列時，「隨機抽籤」放到同一列左側
  const soloDv = showFlex && divisions.length === 1 ? divisions[0] : undefined;
  const soloBoard = soloDv ? boardOf(soloDv) : null;
  const topShuffle = soloDv && soloBoard?.canShuffle
    ? <Button variant="secondary" size="sm" disabled={busy} onClick={() => { setShuffleError(null); setShuffleDv(soloDv.dvId); }}>{ct('slotShuffle')}</Button>
    : null;
  // 場次按鈕（確認、登錄比分、改期、取消、重置、棄權）都先過後端 assertNotEnded；結束後照同一條收起（#4）。
  const rowsEditable = hostEditsOpen(comp, isAdmin, now) && !hiddenBlock;
  // 單場動作後端只收已發布（assertResultEditable）；重置另收延期中。草稿時全部不給，改放下方提示卡（用戶回饋 12-13：草稿按改期被擋）。
  const rowActionsOf = (status: MatchStatus): HostAction[] => {
    if (!rowsEditable) return [];
    if (comp.status === 'published') return hostActions(status);
    return comp.status === 'postponed' ? hostActions(status).filter((action) => action === 'reset') : [];
  };
  // 「記分」走 Rules compScorableData（已發布、未下架）；賽事結束後記完也確認不了，一律不給（記分盤點 S1）。
  const liveScoring = comp.endedAt == null && !comp.hidden && comp.status === 'published';
  const draftNote = comp.status === 'draft' && matches.length > 0;

  // 矮板（3.4）：只用這頁已讀到的場次與賽事文件。場次讀到上限（100）時數字都可能少算，整塊不放。
  // 第一格「進行中 N」或「下一場 HH:MM」；再加「今天 N 場」「待確認 N 場」；是 0 的格不放；一格都沒有不放板。
  const sb = matches.length >= CP_READ_LIMIT.matches ? null : hostMatchesBoard(matches, now);
  type Cell = { k: string; n: string; tail?: string; now?: boolean; say: string };
  const cells: Cell[] = [];
  if (sb && sb.live > 0) {
    cells.push({ k: ct('phaseLive'), n: String(sb.live), now: true, say: `${ct('phaseLive')} ${sb.live}` });
  } else if (sb?.next) {
    const time = formatKickoffClock(sb.next.kickoffAt);
    cells.push({ k: ct('boardNext'), n: time, now: true, say: `${ct('boardNext')} ${time}` });
  }
  if (sb && sb.today > 0) {
    const say = ct('lineTodayOnly', { n: sb.today });
    const cut = splitCount((n) => ct('lineTodayOnly', { n }), sb.today, 0);
    cells.push(cut ? { k: cut.k, n: String(cut.n), tail: cut.tail, say } : { k: say, n: '', say });
  }
  if (sb && sb.pending > 0) {
    cells.push({ k: ct('matchPending'), n: String(sb.pending), tail: ct('matchUnit'), say: ct('pendingMatchesN', { n: sb.pending }) });
  }
  const lit = competitionPhase(comp, now) === 'live';
  const board = cells.length > 0 ? (
    <div class={`d2-sb d2-sb--row cph-sb${lit ? ' d2-sb--lit' : ''}`}>
      <p class="cps-vh">{cells.map((cell) => cell.say).join('　')}</p>
      <div class="d2-cells d2-cells--row" aria-hidden="true">
        {cells.map((cell) => (
          <div class={cell.now ? 'd2-cell d2-cell--now' : 'd2-cell'} key={cell.k}>
            <span class="d2-cell__k">{cell.k}</span>
            {cell.n ? <span class="d2-cell__v"><b class="d2-num">{cell.n}</b>{cell.tail ? <small>{cell.tail}</small> : null}</span> : null}
          </div>
        ))}
      </div>
    </div>
  ) : null;
  const nextId = sb?.next?.id ?? null;

  return (
    <CpFrame flat title={ct('hostListTitle')} context={comp.name}>
      {posted ? <p class="s4b-alert" role="status">{ct('autoPost')}</p> : null}
      {showFlex ? (
        <HostFlexCards
          board={board}
          ct={ct}
          matches={matches}
          weekdays={scheduleLabels(ct).weekdays}
          busy={busy}
          onShift={runShift}
          onSwap={runSwap}
          onOpen={() => setPosted(false)}
          lead={topShuffle}
        />
      ) : board}
      {draftNote ? (
        <CpCard>
          <p class="cps-note">{ct('hostDraftNote')}</p>
          <p class="cps-note">{ct('hostDraftHow')}</p>
          {/* 按鈕本身有 44px 點擊高度，上方只留 4px，跟兩句文字貼近（顧問 §3.1657） */}
          <div class="cph-start" style="margin-top:4px">
            <Button variant="secondary" size="sm" onClick={() => route(`/competitions/${cid}/schedule`)}>{ct('hostSchedTitle')}</Button>
          </div>
        </CpCard>
      ) : null}
      {fanPorts && !hiddenBlock && matches.length > 0 ? (
        <CpCard class="cph-ctl">
          <Switch class="cph-switch" label={ct('fanSwitch')} checked={comp.fanLive !== false} loading={fanSaving} onCheckedChange={(open) => { void toggleFan(open); }} />
        </CpCard>
      ) : null}
      {matches.length === 0 ? (
        competitionPhase(comp, now) === 'done' ? (
          <CpCard>
            {/* 顧問 §3.791：已取消與已結束分兩句，都不放排賽程鈕。 */}
            <p class="cps-note">{ct(comp.status === 'cancelled' ? 'hostCancelledNoMatches' : 'hostEndedNoMatches')}</p>
          </CpCard>
        ) : (
          <CpCard>
            <p class="cps-note">{ct('reason.SCHEDULE_REQUIRED')}</p>
            <div class="cph-start">
              <Button variant="secondary" size="sm" onClick={() => route(`/competitions/${cid}/schedule`)}>{ct('hostSchedTitle')}</Button>
            </div>
          </CpCard>
        )
      ) : null}
      {groups.map((group) => {
        const division = divisions.find((row) => row.dvId === group.divisionId);
        const slotBoard = division ? boardOf(division) : null;
        return (
        <div key={group.divisionId}>
          {group.heading ? <h3 class="cp3-day">{group.heading}</h3> : null}
          {division && slotBoard ? (
            <SlotSection ct={ct} board={slotBoard} busy={busy} shuffleUp={topShuffle != null} teams={teamsOf(division.dvId)} matches={matches} dvId={division.dvId} onShuffle={() => { setShuffleError(null); setShuffleDv(division.dvId); }} />
          ) : null}
          {group.days.map((day) => (
            <div key={day.key} class="cph-day">
              <h4 class="cp3-day">{day.label}</h4>
              <CpCard>
                <ul class="cp3-ml cph-ml">
                  {day.matches.map((match) => {
                    const actions = rowActionsOf(match.status);
                    const badge = hostBadgeKey(match.status);
                    const reset = actions.includes('reset');
                    const rowActions = actions.filter((action) => action !== 'reset');
                    const scoreEntry = liveScoring && showScoreEntry(match, now);
                    // 開賽前不給「登錄比分」（後端 MATCH_NOT_STARTED），判棄權照舊可用（#8）。
                    const scoreOpen = rowActions.includes('score') && scoreEntryOpen(match, now);
                    const forfeitOnly = rowActions.includes('score') && !scoreOpen;
                    // 籤位模型 S1：對戰待抽籤時改期、換場照常；記結果、棄權、記分、取消停用（後端 TEAMS_PENDING）。
                    const pending = isMatchPending(match);
                    const scoreLive = (): void => route(`/competitions/${cid}/matches/${match.id}/score`);
                    const primaryKind = rowActions.includes('confirm') ? 'confirm' : scoreEntry ? 'score-live' : scoreOpen ? 'score' : null;
                    const primary = primaryKind === 'confirm'
                      ? <Button key="confirm" variant="primary" size="sm" class="cph-last" disabled={busy} loading={acting === `confirm:${match.id}`} onClick={() => { void submitConfirm(match); }}>{ct('confirmMatch')}</Button>
                      : primaryKind === 'score-live'
                        ? <Button key="score-live" variant="secondary" size="sm" class="cph-last" trailing={<NextIcon />} disabled={busy || pending} onClick={scoreLive}>{ct('scoreTitle')}</Button>
                        : primaryKind === 'score'
                          ? <Button key="score" variant="secondary" size="sm" class="cph-last" disabled={busy || pending} onClick={() => openScore(match)}>{ct('enterScore')}</Button>
                          : null;
                    // ⋮ 選單沒有停用狀態：待抽籤時停用的動作不列出，送出中選了不動作（同原本按鈕的停用條件）
                    const guard = (fn: () => void) => () => { if (!busy) fn(); };
                    const menuItems: MoreMenuItem[] = [];
                    if (scoreEntry && primaryKind !== 'score-live' && !pending) menuItems.push({ key: 'score-live', label: ct('scoreTitle'), onSelect: guard(scoreLive) });
                    if (scoreOpen && primaryKind !== 'score' && !pending) menuItems.push({ key: 'score', label: ct('enterScore'), onSelect: guard(() => openScore(match)) });
                    if (forfeitOnly && !pending) menuItems.push({ key: 'forfeit', label: ct('forfeitTitle'), onSelect: guard(() => openForfeit(match)) });
                    if (rowActions.includes('reschedule')) menuItems.push({ key: 'reschedule', label: ct('reschedTitle'), onSelect: guard(() => openReschedule(match)) });
                    // 直播連結：已發布、可編輯、未取消就給（比賽中途也能補）
                    if (rowsEditable && comp.status === 'published' && match.status !== 'cancelled') {
                      menuItems.push({ key: 'live', label: ct('liveTitle'), onSelect: guard(() => openLinks(match, 'live')) });
                    }
                    // 精華連結：整個賽事結束後仍可改（不套 rowsEditable）；草稿、下架（非管理員）、已取消的場次不給
                    if (comp.status === 'published' && !hiddenBlock && match.status !== 'cancelled') {
                      menuItems.push({ key: 'hl', label: ct('hlEdit'), onSelect: guard(() => openLinks(match, 'hl')) });
                    }
                    if (rowActions.includes('cancel') && !pending) menuItems.push({ key: 'cancel', label: ct('cancelMatch'), danger: true, onSelect: guard(() => openCancel(match)) });
                    if (reset) menuItems.push({ key: 'reset', label: ct('resetMatch'), danger: true, onSelect: guard(() => openReset(match)) });
                    return (
                      <li class={`cp3-m cph-mg${badge === 'live' ? ' cp3-m--live' : badge === 'cancelled' ? ' cp3-m--off' : match.id === nextId ? ' cp3-m--next' : ''}`} key={match.id}>
                        {/* 站長 12-09 第二輪：左欄時間＋場地＋狀態、中欄兩隊各一行（左側分隔線）、右欄 ⋮ 與主要動作 */}
                        <div class="cph-mw">
                          {match.kickoffAt == null ? (
                            <MatchWhen time={ct('timeTbd')} />
                          ) : (
                            <MatchWhen time={formatKickoffClock(match.kickoffAt)} venue={match.venueName} />
                          )}
                          {badge ? <StatusTag kind={badgeKind(badge)} label={statusText(ct, match.status)} /> : null}
                        </div>
                        <HostVs
                          match={match}
                          board={slotBoard}
                          ct={ct}
                          onSlot={(n) => { if (division) openSlot(division, n); }}
                          crests={crests}
                          score={(match.status === 'cancelled'
                            ? match.score.home !== 0 || match.score.away !== 0
                            : hostShowsScore(match.status)) ? [match.score.home, match.score.away] : null}
                        />
                        <span class="cph-mmore">
                          {menuItems.length > 0 ? (
                            <MoreMenu label={`${ct('more')} ${sideLabel(match.home, ct, true)} ${ct('vsWord')} ${sideLabel(match.away, ct, true)}`} items={menuItems} />
                          ) : null}
                        </span>
                        {/* 動作格固定佔位：取消原因、提示一律從第 5 格起整列（.cph-mg>:nth-child(n+5)） */}
                        {primary && !pending ? <div class="cp3-m__act">{primary}</div> : <div />}
                        {match.status === 'cancelled' && match.cancelReason ? (
                          <p class="cpm-reason"><b>{ct('reasonPrefix')}</b>　{match.cancelReason}</p>
                        ) : null}
                        {/* cp-host 第 3 批：每場只留一顆依狀態決定的主要動作（確認 → 記分 → 登錄比分），其餘收進右上 ⋮；集合與出現條件不變 */}
                        {notice('confirm', match.id)}
                      </li>
                    );
                  })}
                </ul>
              </CpCard>
            </div>
          ))}
        </div>
        );
      })}
      {(() => {
        const division = slotSheet ? divisions.find((row) => row.dvId === slotSheet.dvId) : undefined;
        const board = division ? boardOf(division) : null;
        if (!slotSheet || !division || !board) return null;
        return (
          <SlotSheet
            ct={ct}
            board={board}
            n={slotSheet.n}
            teams={teamsOf(division.dvId)}
            busy={busy}
            onPick={(entry) => { void pickSlotTeam(division, board, slotSheet.n, entry); }}
            onClear={() => { void pickSlotTeam(division, board, slotSheet.n, null); }}
            onClose={() => setSlotSheet(null)}
          />
        );
      })()}
      {(() => {
        const division = shuffleDv ? divisions.find((row) => row.dvId === shuffleDv) : undefined;
        const board = division ? boardOf(division) : null;
        if (!division || !board) return null;
        return (
          <AckSheet
            ct={ct}
            title={ct('slotShuffle')}
            lines={[ct('slotShuffleAsk', { dv: division.name }), ...(board.phase === 'drawn' ? [ct('slotShuffleAskDrawn')] : [])]}
            ackLabel={ct('slotShuffleAck')}
            okText={ct('slotShuffleOk')}
            danger
            busy={busy}
            error={shuffleError}
            onOk={() => { void runShuffle(division, board); }}
            onClose={() => { if (!busy) setShuffleDv(null); }}
          />
        );
      })()}
      {/* 顧問 §R2：結束賽事移到場次清單之後，第一屏只留順延／對調；危險色與確認流程不變。 */}
      {showEnd ? (
        <div class="cph-end">
          <Button variant="danger" disabled={busy || endOpen} onClick={openEnd}>
            {ct('endTitle')}
          </Button>
        </div>
      ) : null}
      {panel?.kind === 'score' && active ? (
        <BottomSheet open class="d2-panel cph-flat" title={ct('scoreSheetTitle')} onClose={closePanel} busy={busy}>
          <div class="cps-sheet-body">
            <p class="cp3-ctx">
              {active.kickoffAt == null ? ct('timeTbd') : `${formatKickoffClock(active.kickoffAt)}${active.venueName ? `　${active.venueName}` : ''}`}
            </p>
            <div class="cp3-score">
              <div class="cp3-score__team">
                <span class="cp3-score__name">{subgroupFirst(active.home.name, crests)}</span>
                <div class="cp3-score__num">{panel.home}</div>
                <div class="cp3-score__btns">
                  <button type="button" class="cp3-stepbtn" aria-label={ct('scoreMinus')} disabled={busy || panel.home <= 0} onClick={() => patchPanel({ home: stepScore(panel.home, -1) })}>−</button>
                  <button type="button" class="cp3-stepbtn" aria-label={ct('scorePlus')} disabled={busy || panel.home >= 99} onClick={() => patchPanel({ home: stepScore(panel.home, 1) })}>＋</button>
                </div>
              </div>
              <span class="cp3-score__colon">：</span>
              <div class="cp3-score__team">
                <span class="cp3-score__name">{subgroupFirst(active.away.name, crests)}</span>
                <div class="cp3-score__num">{panel.away}</div>
                <div class="cp3-score__btns">
                  <button type="button" class="cp3-stepbtn" aria-label={ct('scoreMinus')} disabled={busy || panel.away <= 0} onClick={() => patchPanel({ away: stepScore(panel.away, -1) })}>−</button>
                  <button type="button" class="cp3-stepbtn" aria-label={ct('scorePlus')} disabled={busy || panel.away >= 99} onClick={() => patchPanel({ away: stepScore(panel.away, 1) })}>＋</button>
                </div>
              </div>
            </div>
            <div class="cp3-stack-btns">
              <Button variant="primary" disabled={busy || staleHold} loading={acting === `record:${panel.mtId}`} onClick={() => { void submitScore(true); }}>{ct('saveConfirm')}</Button>
              <Button variant="secondary" disabled={busy || staleHold} loading={acting === `record-later:${panel.mtId}`} onClick={() => { void submitScore(false); }}>{ct('saveLater')}</Button>
            </div>
            <button type="button" class="cp3-textlink" disabled={busy} onClick={() => openForfeit(active)}>{ct('toForfeit')}</button>
            {notice('score', panel.mtId)}
          </div>
        </BottomSheet>
      ) : null}
      {panel?.kind === 'forfeit' && active ? (
        <BottomSheet
          open
          class="d2-panel cph-flat"
          title={ct('forfeitTitle')}
          onClose={closePanel}
          busy={busy}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={closePanel}>{ct('cancel')}</Button>
              <Button variant="danger" disabled={busy || staleHold} loading={acting === `walkover:${panel.mtId}`} onClick={() => { void submitForfeit(); }}>{ct('forfeitOk')}</Button>
            </div>
          )}
        >
          <div class="cps-sheet-body">
            <RadioGroup
              label={ct('forfeitWho')}
              value={panel.side}
              onValueChange={(value) => {
                if (value === 'home' || value === 'away') patchPanel({ side: value });
              }}
              options={[
                { value: 'home', label: subgroupFirst(active.home.name, crests) },
                { value: 'away', label: subgroupFirst(active.away.name, crests) },
              ]}
            />
            <Textarea
              label={ct('forfeitReason')}
              required
              value={panel.reason}
              maxLength={200}
              onValueChange={(value) => patchPanel({ reason: value })}
            />
            <p class="cp3-judge">{ct('forfeitHint')}</p>
            {notice('forfeit', panel.mtId)}
          </div>
        </BottomSheet>
      ) : null}
      {panel?.kind === 'reset' && active ? (
        <Modal
          open
          class="d2-panel cph-flat"
          title={ct('resetTitle')}
          onClose={closePanel}
          busy={busy}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={closePanel}>{ct('cancel')}</Button>
              <Button variant="danger" disabled={busy || staleHold} loading={acting === `reset:${panel.mtId}`} onClick={() => { void submitReset(); }}>{ct('resetMatch')}</Button>
            </div>
          )}
        >
          <div class="cps-sheet-body">
            <p class="cp3-modal-p">{ct('resetBody')}</p>
            <Textarea
              label={ct('resetReason')}
              required
              value={panel.reason}
              maxLength={200}
              onValueChange={(value) => patchPanel({ reason: value })}
            />
            {notice('reset', panel.mtId)}
          </div>
        </Modal>
      ) : null}
      {panel?.kind === 'cancel' && active ? (
        <BottomSheet
          open
          class="d2-panel cph-flat"
          title={ct('cancelMatch')}
          onClose={closePanel}
          busy={busy}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={closePanel}>{ct('keepMatch')}</Button>
              <Button variant="danger" disabled={busy || staleHold} loading={acting === `cancel:${panel.mtId}`} onClick={() => { void submitCancel(); }}>{ct('cancelOk')}</Button>
            </div>
          )}
        >
          <div class="cps-sheet-body">
            <p class="cp3-ctx">
              {active.kickoffAt == null ? ct('timeTbd') : `${formatKickoffClock(active.kickoffAt)}${active.venueName ? `　${active.venueName}` : ''}`}
            </p>
            <p class="cp3-ctx">{sideLabel(active.home, ct, true)}　vs　{sideLabel(active.away, ct, true)}</p>
            <Textarea
              label={ct('cancelReason')}
              required
              value={panel.reason}
              maxLength={100}
              rows={2}
              variant="fixed"
              onValueChange={(value) => patchPanel({ reason: value })}
            />
            <p class="cpm-hint">{ct('cancelPublic')}</p>
            <p class="cpm-hint">{ct('cancelHint')}</p>
            {notice('cancel', panel.mtId)}
          </div>
        </BottomSheet>
      ) : null}
      {endOpen ? (
        <Modal
          open
          class="d2-panel cph-flat"
          title={ct('endTitle')}
          onClose={() => { if (!lock.current) setEndOpen(false); }}
          busy={busy}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={() => setEndOpen(false)}>{ct('cancel')}</Button>
              <Button variant="danger" disabled={busy} loading={acting === 'end'} onClick={() => { void submitEnd(); }}>{ct('endOk')}</Button>
            </div>
          )}
        >
          <div class="cps-sheet-body">
            <p class="cpm-hint cps-pre">{ct('endHint')}</p>
            {!isCpAdmin(env.actor.role) ? <p class="cpm-hint cps-pre">{ct('endNoRestore')}</p> : null}
            {endTie ? <p class="cpm-hint">{ct('endTieHint')}</p> : null}
            <p class="cpm-preview">{ct('unconfirmed', { n: unconfirmedCount(matches) })}</p>
            <Textarea
              label={ct('endReason')}
              required
              value={endReason}
              maxLength={100}
              rows={2}
              variant="fixed"
              onValueChange={setEndReason}
            />
            {endMessage ? <p class="cps-note cps-warn" role="alert">{endMessage}</p> : null}
          </div>
        </Modal>
      ) : null}
      {panel?.kind === 'reschedule' && active ? (
        <BottomSheet
          open
          class="d2-panel cph-flat"
          title={ct('reschedTitle')}
          onClose={closePanel}
          busy={busy}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={closePanel}>{ct('cancel')}</Button>
              <Button variant="primary" disabled={busy || staleHold} loading={acting === `reschedule:${panel.mtId}`} onClick={() => { void submitReschedule(); }}>{ct('reschedOk')}</Button>
            </div>
          )}
        >
          <div class="cps-sheet-body">
            <p class="cp3-ctx">{sideLabel(active.home, ct, true)}　vs　{sideLabel(active.away, ct, true)}</p>
            <p class="cpm-cap">{ct('cap60')}</p>
            <Checkbox
              label={ct('reschedTbd')}
              checked={panel.tbd}
              disabled={busy}
              onCheckedChange={(checked) => {
                patchPanel({ tbd: checked });
                setReschedClash(null);
              }}
            />
            <div class="cps-grid2">
              <DateField
                id="cp-resched-date"
                label={ct('schedDate')}
                value={panel.date}
                disabled={panel.tbd || busy}
                onValueChange={(value) => {
                  patchPanel({ date: value });
                  setReschedClash(null);
                }}
              />
              <Input
                label={ct('reschedTime')}
                value={panel.time}
                disabled={panel.tbd || busy}
                onValueChange={(value) => {
                  patchPanel({ time: value });
                  setReschedClash(null);
                }}
              />
            </div>
            {!panel.tbd && dateAfterLast(panel.date, comp.lastMatchAt) ? (
              <p class="cpm-hint">{ct('delayHint', { date: slashDate(panel.date) ?? '' })}</p>
            ) : null}
            {comp.venues.length > 0 ? (
              <Select
                label={ct('venue')}
                value={panel.venueIdx}
                disabled={panel.tbd || busy}
                onValueChange={(value) => {
                  patchPanel({ venueIdx: value });
                  setReschedClash(null);
                }}
                options={comp.venues.map((venue, index) => ({
                  value: String(index),
                  label: venue.name || ct('venue'),
                }))}
              />
            ) : null}
            {reschedClash ? (
              <p class="cpm-warn" role="alert">
                {clashSentence(
                  matches.find((row) => row.id === reschedClash.mtId),
                  reschedClash.type,
                  ct('clashTeam'),
                  ct('clashVenue'),
                  ct('vsWord'),
                  slotNamer(ct),
                )}
              </p>
            ) : null}
            {reschedClash ? (
              <Button variant="secondary" disabled={busy || staleHold} loading={acting === `reschedule-force:${panel.mtId}`} onClick={() => { void submitReschedule(true); }}>
                {ct('forceReschedule')}
              </Button>
            ) : null}
            {notice('reschedule', panel.mtId)}
          </div>
        </BottomSheet>
      ) : null}
      {linkFor ? (
        <LiveLinkSheet
          key={`${linkFor.kind}:${linkFor.match.id}`}
          ct={ct}
          kind={linkFor.kind}
          vsText={`${sideLabel(linkFor.match.home, ct, true)}　vs　${sideLabel(linkFor.match.away, ct, true)}`}
          initial={linkFor.kind === 'hl' ? (linkFor.match.hl ?? []).map((item) => ({ p: 'youtube', ...item })) : linkFor.match.live ?? []}
          busy={busy}
          error={linkErr}
          stale={linkStale}
          onClose={closeLinks}
          onSave={(links) => { void submitLinks(links); }}
        />
      ) : null}
    </CpFrame>
  );
}

export default function HostMatchesPage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  if (injected) return <HostMatchesView env={injected} cid={cid} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <HostMatchesView env={{ actor, repo, actions: liveCpActions }} cid={cid} />}
    </LiveBoundary>
  );
}
