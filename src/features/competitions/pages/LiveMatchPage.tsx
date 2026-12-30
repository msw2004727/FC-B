// 觀眾單場頁。只監聽場次文件。比賽紀錄展開後才讀時間軸與作廢。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useRoute } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { PageSpinner } from '@/ui/PageSpinner';
import { liveCpActions } from '../actions';
import {
  bindVisible,
  showsCorrected,
  summaryVenue,
  type AudienceMatch,
  type AudienceSide,
  type AudienceMatchResult,
  type ParsedTimeline,
} from '../data/audience';
import { createAudiencePorts } from '../data/audience-watch';
import { calendarDateTime, kickoffTimeLabel } from '../data/match-day';
import { isMatchPending, sideLabel } from '../data/side-label';
import type { CompetitionDoc, EntryDoc, MatchDoc, RosterPublicDoc } from '../data/types';
import type { CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { ctOrKey, useCompetitionsT } from '../i18n';
import { LiveBoundary } from '../live';
import { clockFromBase, type LiveClock } from '../live/clock';
import { pkScoreLabel } from '../live/copy';
import { LiveMatchView, type LiveKickoff, type LiveOff } from '../live/LiveMatchView';
import { FanButton, FanDialogHost, HighlightButton, highlightRequest, LiveLinkChips, liveRequest, VideoDialogHost, type FanContext, type FanRequest, type VideoRequest } from '../live-link/LiveLinks';
import { createFanPorts, recallFanComp } from '../data/fan-live';
import { canHostOrCo, isCpAdmin } from '../access';
import { cpSignIn } from '../sign-in';
import { timelineFrom } from '../live/scoring-adapter';
import type { TimelineEvent, VoidMark } from '../live/types';
import { CpGate, reasonText } from '../ui/feedback';
import { CpFrame, CpI18nPending, InfoIcon } from '../ui/shell';

function crest(id: string, name: string, logo: string | null): EntryDoc {
  return {
    id,
    dvId: '',
    teamId: id,
    name,
    status: 'approved',
    rosterCount: 0,
    rosterConfirmed: false,
    teamLogo: logo,
  };
}

function asMatchDoc(match: AudienceMatch, nameOf: (side: AudienceSide) => string): MatchDoc {
  return {
    id: match.id,
    divisionId: match.divisionId || 'group',
    stageId: 'group',
    groupId: 'A',
    round: 0,
    matchNo: 0,
    label: null,
    matchKey: null,
    kickoffAt: match.kickoffAt,
    venueIdx: match.venueIdx,
    venueName: match.venueName,
    home: { teamId: match.home.teamId, name: nameOf(match.home) },
    away: { teamId: match.away.teamId, name: nameOf(match.away) },
    teamIds: match.home.teamId && match.away.teamId ? [match.home.teamId, match.away.teamId] : [],
    score: match.score,
    penaltyScore: null,
    status: match.status,
    rev: match.rev,
    resetRev: match.resetRev,
    lock: { locked: false },
    clockBase: match.clockBase,
    finishedAt: null,
    confirmedAt: null,
    walkoverSide: null,
    result: null,
    resultSource: null,
    updatedAt: null,
    cancelReason: null,
    cancelledAt: null,
  };
}

function toLiveClock(match: AudienceMatch, nowMs: number): LiveClock {
  const reading = clockFromBase(match.clockBase, nowMs);
  // 已終場（含已確認）顯示「終場」，不再落到上半場（11-20 走查）。棄權也是終場類（第 3 批 3.1.2，顧問 §3.466 第 6 題同意這個設計）。
  const ended = match.status === 'finished' || match.status === 'confirmed' || match.status === 'walkover' || reading.period === 'ft';
  const period: LiveClock['period'] = ended
    ? 'ft'
    : reading.period === 'ht' || reading.period === 'h2' || reading.period === 'pk'
      ? reading.period
      : 'h1';
  return { elapsedSec: reading.elapsedSec, period, addedMin: null };
}

function rosterSide(rows: readonly ParsedTimeline[], side: 'home' | 'away'): RosterPublicDoc[] {
  const seen = new Set<string>();
  const out: RosterPublicDoc[] = [];
  for (const row of rows) {
    if (row.side !== side || !row.plId || seen.has(row.plId)) continue;
    seen.add(row.plId);
    out.push({
      id: row.plId,
      enId: '',
      displayName: row.playerName || '',
      number: row.number,
      position: null,
      positionText: null,
      isMinor: false,
    });
  }
  return out;
}

function maxSeq(rows: readonly { seq: number }[]): number {
  let max = 0;
  for (const row of rows) if (row.seq > max) max = row.seq;
  return max;
}

export function LiveMatchScreen({
  env,
  cid,
  mtId,
}: {
  env: CpInjectedEnv;
  cid: string;
  mtId: string;
}): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  // 返回：不是起點就上一頁；從分享連結直接進來（起點）就把這筆取代成賽事詳情頁（第 3 批 3.1.1）。要在所有提早 return 之前。
  const goBack = useGoBack(`/competitions/${cid}`);
  const [result, setResult] = useState<AudienceMatchResult | null>(null);
  const [video, setVideo] = useState<VideoRequest | null>(null);
  const [fanOpen, setFanOpen] = useState<FanRequest | null>(null);
  const [fanComp, setFanComp] = useState<CompetitionDoc | null>(null);
  const [fanPorts] = useState(() => (env.fan !== undefined ? env.fan : env.bundle ? null : createFanPorts()));
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [voids, setVoids] = useState<VoidMark[]>([]);
  const [homeRoster, setHomeRoster] = useState<RosterPublicDoc[]>([]);
  const [awayRoster, setAwayRoster] = useState<RosterPublicDoc[]>([]);
  const [tick, setTick] = useState(env.now ?? Date.now());
  const openRef = useRef(false);
  const parsedRef = useRef<ParsedTimeline[]>([]);
  const voidRef = useRef<VoidMark[]>([]);
  const revRef = useRef<number | null>(null);
  const matchRef = useRef<AudienceMatch | null>(null);
  const readGen = useRef(0);

  useEffect(() => {
    if (env.now != null) return undefined;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') setTick(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [env.now]);

  useEffect(() => {
    if (!cid || !mtId) {
      setResult({ kind: 'missing' });
      return undefined;
    }
    if (env.bundle && !env.audience) {
      setResult({ kind: 'missing' });
      return undefined;
    }
    const ports = env.audience ?? createAudiencePorts();
    return bindVisible(() => ports.watchMatch({ cid, mtId }, (next) => {
      matchRef.current = next.kind === 'ok' ? next.match : null;
      setResult(next);
    }));
  }, [cid, mtId, env.audience, env.bundle]);

  function publish(rows: ParsedTimeline[], marks: VoidMark[]): void {
    parsedRef.current = rows;
    voidRef.current = marks;
    setEvents(timelineFrom(rows.map((row) => row.event), marks));
    setVoids(marks);
    setHomeRoster(rosterSide(rows, 'home'));
    setAwayRoster(rosterSide(rows, 'away'));
  }

  async function readLog(fresh: boolean): Promise<void> {
    const match = matchRef.current;
    const ports = env.audience ?? (env.bundle ? null : createAudiencePorts());
    if (!match || !ports || !openRef.current) return;
    const gen = readGen.current + 1;
    readGen.current = gen;
    const afterEvents = fresh ? match.resetRev : Math.max(match.resetRev, maxSeq(parsedRef.current.map((row) => row.event)));
    const afterVoids = fresh ? match.resetRev : Math.max(match.resetRev, maxSeq(voidRef.current));
    const page = await ports.readLog({
      cid,
      mtId,
      afterEvents,
      afterVoids,
      alreadyEvents: fresh ? 0 : parsedRef.current.length,
      alreadyVoids: fresh ? 0 : voidRef.current.length,
    });
    if (gen !== readGen.current || !openRef.current) return;
    if (fresh) {
      publish(page.events, page.voids);
      return;
    }
    const eventMap = new Map(parsedRef.current.map((row) => [row.event.seq, row]));
    for (const row of page.events) eventMap.set(row.event.seq, row);
    const voidMap = new Map(voidRef.current.map((row) => [row.seq, row]));
    for (const row of page.voids) voidMap.set(row.seq, row);
    publish(
      [...eventMap.values()].sort((a, b) => a.event.seq - b.event.seq),
      [...voidMap.values()].sort((a, b) => a.seq - b.seq),
    );
  }

  useEffect(() => {
    if (result?.kind !== 'ok') return;
    const rev = result.match.rev;
    const prev = revRef.current;
    revRef.current = rev;
    matchRef.current = result.match;
    if (!openRef.current) return;
    // 第一筆到達時若已經展開，從 resetRev 讀。之後 rev 變大只補讀。函式本體用當下的 refs。
    if (prev == null) {
      void readLog(true);
      return;
    }
    if (rev > prev) void readLog(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  // 觀眾直播：場次沒取消時看主辦有沒有關。詳情頁剛讀過賽事文件就沿用，沒有才讀一次。
  const fanMatch = result?.kind === 'ok' && result.match.status !== 'cancelled' ? result.match : null;
  const fans = fanMatch?.fan ?? 0;
  const fanCandidate = !!fanPorts && !!fanMatch;
  useEffect(() => {
    if (!fanCandidate) return undefined;
    const known = recallFanComp(env.repo, cid);
    if (known) { setFanComp(known); return undefined; }
    let alive = true;
    env.repo.getCompetition(cid).then((doc) => { if (alive) setFanComp(doc); }, () => {});
    return () => { alive = false; };
  }, [fanCandidate, cid, env.repo]);
  const fanDoc = fanComp?.id === cid ? fanComp : null;

  async function fanModerator(): Promise<boolean> {
    const uid = env.actor.uid;
    if (!uid || !fanDoc || !fanPorts) return false;
    if (isCpAdmin(env.actor.role)) return true;
    const [staff, repClubIds] = await Promise.all([
      env.repo.getStaff(cid, uid),
      fanDoc.hostType === 'club' ? fanPorts.repClubIds(uid) : [],
    ]);
    return canHostOrCo({ staffRoles: staff?.roles ?? [], hostType: fanDoc.hostType, hostTeamId: fanDoc.hostTeamId, repClubIds, isAdmin: false });
  }
  const fanContext: FanContext | null = fanPorts
    ? { ports: fanPorts, uid: env.actor.uid, moderator: fanModerator, signIn: env.signIn ?? cpSignIn, ...(env.now != null ? { now: env.now } : {}) }
    : null;

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  if (!result) return <div class="cps-root"><PageSpinner /></div>;
  if (result.kind === 'missing') {
    // 「找不到比賽」也用同一個返回（顧問 §3.466 第 8 題）
    return (
      <CpFrame title={ct('liveMatchTitle')} onBack={goBack}>
        <CpGate icon={<InfoIcon />} text={reasonText(ct, 'MATCH_NOT_FOUND')} />
      </CpFrame>
    );
  }

  const match = result.match;
  const nowMs = env.now ?? tick;
  // 開賽時間與場地分開擺（不再拼成一句）；場地所有狀態都放。這一頁沒有賽事文件，venueIdx 對不到名稱時留空。
  const venue = summaryVenue({ st: match.status, v: match.venueName, vi: match.venueIdx });
  let kickoff: LiveKickoff | null = null;
  if (match.status === 'scheduled') {
    if (match.kickoffAt == null) {
      kickoff = { time: ct('timeTbd'), nextDay: null, tbd: true };
    } else {
      // 「隔日 {time}」那條模板拆成前段小字＋窄體時間，不新增字串
      const mark = '\u0001';
      const label = kickoffTimeLabel(match.kickoffAt, (timeText) => `${mark}${timeText}`);
      const nextDay = label.startsWith(mark);
      kickoff = {
        time: nextDay ? label.slice(mark.length) : label,
        nextDay: nextDay ? ct('nextDayTime', { time: '' }).trim() : null,
        tbd: false,
      };
    }
  }
  let off: LiveOff | null = null;
  // 籤位模型 S1：任一邊待定＝「對戰待抽籤」卡（時間、場地，兩邊寫「待定」），不放比分盤、不放比賽紀錄（不讀名單）。
  // 待定又改期（postponed）也顯示這張卡：抽籤狀態優先，時間欄會寫「時間待定」（顧問 §3.1129 用詞裁定後刻意如此）。
  const pending = isMatchPending(match);
  if (pending && match.status !== 'cancelled') {
    off = { label: ct('drawPending'), cancelled: false, detail: match.kickoffAt == null ? ct('timeTbd') : calendarDateTime(match.kickoffAt) };
  } else if (match.status === 'cancelled') {
    off = { label: ct('matchCancelled'), cancelled: true, detail: match.cancelReason ? `${ct('reasonPrefix')}　${match.cancelReason}` : null };
  } else if (match.status === 'postponed') {
    // 改期帶日期（只看時刻會以為是當天）；沒有時間＝時間待定
    off = { label: ct('matchMoved'), cancelled: false, detail: match.kickoffAt == null ? ct('timeTbd') : calendarDateTime(match.kickoffAt) };
  }
  const pk = match.penaltyScore ? pkScoreLabel(match.penaltyScore.home, match.penaltyScore.away) : null;
  const corrected = showsCorrected({ st: match.status, cx: match.scoreCorrectedAt });
  const showFan = fanCandidate && !!fanDoc && fanDoc.fanLive !== false;

  return (
    <CpFrame title={ct('liveMatchTitle')} crumb={ct('title')} onBack={goBack}>
      <h1 class="cps-vh">{ct('liveMatchTitle')}</h1>
      <LiveMatchView
        match={asMatchDoc(match, (side) => sideLabel(side, ct))}
        clock={toLiveClock(match, nowMs)}
        events={events}
        voids={voids}
        homeRoster={homeRoster}
        awayRoster={awayRoster}
        crests={[
          crest(match.home.teamId ?? '', match.home.name, match.home.logo),
          crest(match.away.teamId ?? '', match.away.name, match.away.logo),
        ]}
        pk={pk}
        penalty={match.penaltyScore}
        corrected={corrected}
        kickoff={kickoff}
        venue={venue}
        off={off}
        hasLog={!pending && match.rev > match.resetRev}
        stageText={match.status === 'walkover' ? ct('matchForfeit') : undefined}
        showVoided
        onLog={(next) => {
          openRef.current = next;
          if (!next) {
            readGen.current += 1;
            return;
          }
          void readLog(true);
        }}
        media={match.status !== 'cancelled' && (match.live?.length || match.hl?.length || showFan) ? (
          <div class="lvl-bar">
            <LiveLinkChips
              ct={ct}
              links={match.live ?? []}
              ended={match.status === 'finished' || match.status === 'confirmed' || match.status === 'walkover'}
              onPick={(pick) => setVideo(liveRequest(ct, pick, [sideLabel(match.home, ct), sideLabel(match.away, ct)], match.live ?? []))}
            />
            {match.hl?.length ? (
              <HighlightButton
                ct={ct}
                count={match.hl.length}
                onClick={() => setVideo(highlightRequest(ct, `${sideLabel(match.home, ct)}　${match.status === 'scheduled' || match.status === 'postponed' ? 'vs' : `${match.score.home} : ${match.score.away}`}　${sideLabel(match.away, ct)}`, match.hl ?? []))}
              />
            ) : null}
            {showFan ? (
              <FanButton
                ct={ct}
                count={fans}
                onClick={() => setFanOpen({ cid, mtId, vs: `${sideLabel(match.home, ct)}　vs　${sideLabel(match.away, ct)}` })}
              />
            ) : null}
          </div>
        ) : null}
      />
      <VideoDialogHost ct={ct} request={video} onClose={() => setVideo(null)} />
      <FanDialogHost ct={ct} context={fanContext} request={fanOpen} onClose={() => setFanOpen(null)} />
    </CpFrame>
  );
}

export default function LiveMatchPage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  const mtId = injected?.route?.mtId ?? routed.params?.mtId ?? '';
  if (injected) return <LiveMatchScreen env={injected} cid={cid} mtId={mtId} />;
  return (
    <LiveBoundary loadClubs={false}>
      {(actor, repo) => (
        actor.authPending ? (
          <div class="cps-root"><PageSpinner /></div>
        ) : (
          <LiveMatchScreen
            env={{ actor, repo, actions: liveCpActions, route: { cid, mtId } }}
            cid={cid}
            mtId={mtId}
          />
        )
      )}
    </LiveBoundary>
  );
}
