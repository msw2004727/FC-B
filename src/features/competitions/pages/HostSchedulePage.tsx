// 主辦排賽程。預覽帶 dryRun，產生賽程帶回預覽的 seed，結果與預覽相同。
// 排賽程 1a（站長 11-30）：產生前一定要先預覽目前這組設定；預覽在彈窗，名單未鎖定也能預覽。
// 排賽程 1L（站長 11-30）：名單未鎖定也能按產生，先跳鎖定說明，確認才送（帶 lockRosters，後端同一筆交易鎖定再產生）。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Input } from '@/ui/Input';
import { Modal } from '@/ui/Modal';
import { PageSpinner } from '@/ui/PageSpinner';
import { RadioGroup } from '@/ui/RadioGroup';
import { Select } from '@/ui/Select';
import { toast } from '@/ui/Toast';
import { canHostOrCo, hostEditsOpen, isCpAdmin } from '../access';
import { representativeClubs } from '../rep-clubs';
import { liveCpActions } from '../actions';
import type { CpGenerateScheduleInput } from '../data/cp-callables';
import {
  allVenueIdx,
  initialDays,
  parseScheduleForm,
  previewFromResult,
  type DayDraft,
  type ParsedSchedule,
} from '../data/host-write';
import { CP_READ_LIMIT } from '../data/types';
import type { CompetitionDoc, StaffDoc, SummaryEntry } from '../data/types';
import { matchDayOf } from '../data/match-day';
import { scheduleLabels } from '../ui/schedule-board';
import type { CpBundle, CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { ctOrKey, useCompetitionsT } from '../i18n';
import { LiveBoundary } from '../live';
import { CpError, CpGate, CpLoadFailed, errorOf, loadFailOf, reasonText } from '../ui/feedback';
import { DateField } from '../ui/fields';
import { AlertIcon, CpCard, CpFrame, CpI18nPending, CpRow, LockIcon, NextIcon, PlusIcon, TrashIcon } from '../ui/shell';
import { dangerConfirm } from '../ui/danger-confirm';
import { rememberCompName } from '../data/comp-name-hint';

interface HeldPreview {
  value: ParsedSchedule;
  seed: number;
  /** 預覽排進的隊數（鎖定說明彈窗「依目前核准的 {n} 隊排定」）。 */
  teams: number;
}

type PreviewCard = { kind: 'ok'; m: number; d: number; p: number; t: number; days: string[] } | { kind: 'bad'; n: number };

/** 1/9 週六（日期字串 YYYY-MM-DD 或比賽日） */
function dayLabel(year: number, month: number, day: number, weekdays: readonly string[]): string {
  return `${month}/${day} ${weekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? ''}`;
}

function ymdLabel(ymd: string, weekdays: readonly string[]): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return dayLabel(y!, m!, d!, weekdays);
}

/** 1/9 週六～1/10 週日・2 天；只有一天時只寫那天。 */
function rangeText(ct: ReturnType<typeof ctOrKey>, keys: string[], weekdays: readonly string[]): string {
  const sorted = [...new Set(keys)].sort();
  if (sorted.length === 0) return '';
  const from = ymdLabel(sorted[0]!, weekdays);
  if (sorted.length === 1) return from;
  return ct('schedRange', { from, to: ymdLabel(sorted[sorted.length - 1]!, weekdays), n: sorted.length });
}

/**
 * 頂端「目前賽程」卡（計畫書 §2.1）。場數用組別已讀的 scheduledMatches（產生時寫入，改期不變）；
 * 日期範圍與待定場數從摘要片即時算，不存衍生欄位。summary 為 null＝還在讀或沒讀（沒有賽程時不讀）。
 */
function ScheduleNowCard({ ct, title, count, summary, onManage }: {
  ct: ReturnType<typeof ctOrKey>;
  title: string;
  count: number;
  summary: SummaryEntry[] | null;
  onManage: () => void;
}): JSX.Element {
  if (count <= 0) {
    return (
      <CpCard>
        <h3 class="cp3-sec-h cph-now-h">{title}</h3>
        <p class="cph-now-none">{ct('schedNone')}</p>
      </CpCard>
    );
  }
  const weekdays = scheduleLabels(ct).weekdays;
  const timed = (summary ?? []).filter((row) => row.k != null);
  const tbd = (summary ?? []).filter((row) => row.k == null && row.st !== 'cancelled').length;
  const range = rangeText(ct, timed.map((row) => matchDayOf(row.k!).key), weekdays);
  return (
    <CpCard class="cps-card--ok">
      <div class="cps-head-row">
        <h3 class="cp3-sec-h cph-now-h">{title}</h3>
        <Button variant="ghost" size="sm" trailing={<NextIcon />} onClick={onManage}>{ct('hostListTitle')}</Button>
      </div>
      <dl class="cps-rows">
        <CpRow k={ct('schedRowCount')}>{ct('schedNMatches', { n: count })}</CpRow>
        {range ? <CpRow k={ct('schedMatchDay')}>{range}</CpRow> : null}
        {tbd > 0 ? <CpRow k={ct('timeTbd')}>{ct('schedNMatches', { n: tbd })}</CpRow> : null}
      </dl>
    </CpCard>
  );
}

/**
 * 摘要片一個比賽日一片（另有一片 tbd，排最後），listSummaryShards 最多讀 CP_READ_LIMIT.summary 片。
 * 讀滿上限時後面的日子與待定場次可能沒讀到：頂端卡只顯示場數，不顯示可能少算的範圍與待定（Opus 審 P2-2）。
 * 片數或天數任一達上限就算讀滿：空片會讓天數少於片數，只看天數會誤判（審查 P3 R2-1）。
 */
function summaryCut(rows: readonly SummaryEntry[], shards: number): boolean {
  const days = new Set(rows.map((row) => (row.k == null ? 'tbd' : matchDayOf(row.k).key)));
  return shards >= CP_READ_LIMIT.summary || days.size >= CP_READ_LIMIT.summary;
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
  return { competition, divisions, entries: [], roster: [], privates: [], staff };
}

function HostScheduleView({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const [bundle, setBundle] = useState<CpBundle | null>(env.bundle ?? null);
  const [phase, setPhase] = useState(env.bundle ? 'ready' : 'loading');
  const competition = bundle?.competition ?? null;
  const divisions = bundle?.divisions ?? [];
  const [legs, setLegs] = useState<1 | 2>(1);
  const [minutes, setMinutes] = useState('40');
  const [buffer, setBuffer] = useState('10');
  const daySerial = useRef(0);
  const [days, setDays] = useState<DayDraft[]>(() => {
    if (!competition) return [];
    const rows = initialDays(competition.firstMatchAt, competition.lastMatchAt);
    daySerial.current = rows.length;
    return rows;
  });
  const [venueOn, setVenueOn] = useState<number[]>(() => allVenueIdx(competition?.venues.length ?? 0));
  const [dvId, setDvId] = useState(divisions[0]?.dvId ?? '');
  const [held, setHeld] = useState<HeldPreview | null>(null);
  const [preview, setPreview] = useState<PreviewCard | null>(null);
  const [formError, setFormError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [busy, setBusy] = useState(false);
  // 送出中的是哪一顆（預覽／產生賽程／清除）：只讓那顆轉圈，busy 只負責停用
  const [acting, setActing] = useState<'preview' | 'generate' | 'clear' | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  // 預覽彈窗（臨時）：只讀不寫，關掉後表單與頂端卡不變。
  const [sheetOpen, setSheetOpen] = useState(false);
  // 名單未鎖定時按產生賽程：先開鎖定說明彈窗，按「鎖定並產生」才送出（排賽程 1L）。
  const [lockAsk, setLockAsk] = useState(false);
  // 曾經預覽過：沒有可用預覽時，用來分辨「請先預覽」與「設定改過，請重新預覽」。
  const everPreviewed = useRef(false);
  // 頂端卡的摘要片。null＝沒讀或還在讀。
  const [summary, setSummary] = useState<SummaryEntry[] | null>(null);
  // 實際讀到的摘要片文件數（含空片），用來判斷是否讀滿上限。
  const [summaryShards, setSummaryShards] = useState(0);
  const lock = useRef(false);
  const previewSeq = useRef(0);
  const seeded = useRef(Boolean(competition));

  // 這份資料是替哪個 uid 讀的。冷開時 uid 晚到，舊資料（staff 為空）不拿來判權限，先轉圈。
  const [loadedUid, setLoadedUid] = useState<string | null | undefined>(env.bundle ? env.actor.uid : undefined);

  useEffect(() => {
    // 登入判定中不讀：uid 到了才讀一次（冷開不先用空身分讀一輪）。
    if (env.bundle || env.actor.authPending) return undefined;
    let alive = true;
    const uid = env.actor.uid;
    void loadBundle(env, cid).then((next) => {
      if (!alive) return;
      setBundle(next);
      setLoadedUid(uid);
      setPhase(next ? 'ready' : 'missing');
    }).catch((err: unknown) => {
      if (alive) setPhase(loadFailOf(err));
    });
    return () => {
      alive = false;
    };
    // 正式頁只在 cid 或身分變時重讀。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.actor.authPending, env.actor.uid, env.actor.role, env.bundle]);

  const compName = competition?.name;
  useEffect(() => {
    // 頁首賽事名小字：記下來給人員、指派頁用（不為名稱多讀）。
    if (compName) rememberCompName(cid, compName);
  }, [cid, compName]);

  useEffect(() => {
    if (!competition || seeded.current) return;
    seeded.current = true;
    const rows = initialDays(competition.firstMatchAt, competition.lastMatchAt);
    daySerial.current = Math.max(daySerial.current, rows.length);
    setDays(rows);
    setVenueOn(allVenueIdx(competition.venues.length));
    setDvId(divisions[0]?.dvId ?? '');
  }, [competition, divisions]);

  // 頂端「目前賽程」卡：通過主辦、未結束、未下架三道門，而且至少一組已排賽程，才讀一次摘要片
  // （listSummaryShards，片數上限 CP_READ_LIMIT.summary＝14，一片一讀）。沒有賽程不讀。注入環境用 env.schedule，不打網路。
  const hasSchedule = divisions.some((division) => (division.scheduledMatches ?? 0) > 0);
  const summaryGate = Boolean(competition)
    && allowedOf(env, competition, bundle?.staff ?? null)
    && hostEditsOpen(competition!, isCpAdmin(env.actor.role), env.now ?? Date.now())
    && !(competition!.hidden && !isCpAdmin(env.actor.role));
  useEffect(() => {
    if (!summaryGate || !hasSchedule || summary != null) return undefined;
    if (env.bundle) {
      setSummary(env.schedule?.summary ?? []);
      return undefined;
    }
    let alive = true;
    void (async () => {
      try {
        const read = await env.repo.listSummaryShards(cid);
        if (alive) {
          setSummaryShards(read.shards);
          setSummary(read.rows);
        }
      } catch {
        // 讀不到只少日期範圍，場數仍由組別顯示；不擋排賽程。
        if (alive) setSummary([]);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, summaryGate, hasSchedule]);

  /** 預覽作廢時鎖定說明也一併關掉，免得下次預覽成功後說明彈窗自己跳出（Opus 審 P3-2）。 */
  function dropHeld(): void {
    setHeld(null);
    setLockAsk(false);
  }

  function clearHeld(): void {
    previewSeq.current += 1;
    dropHeld();
    setPreview(null);
  }

  function markLocked(): void {
    const at = env.now ?? Date.now();
    setBundle((cur) => (cur?.competition ? { ...cur, competition: { ...cur.competition, rostersLockedAt: at } } : cur));
  }

  /** 正式產生失敗後重讀賽事與組別（2 讀起，0 額外寫）。讀不到就維持畫面，後端仍會自己擋。 */
  async function refreshState(): Promise<void> {
    try {
      const [nextComp, nextDivs] = await Promise.all([env.repo.getCompetition(cid), env.repo.listDivisions(cid)]);
      if (!nextComp) return;
      setBundle((cur) => (cur ? { ...cur, competition: nextComp, divisions: nextDivs } : cur));
    } catch {
      // 維持畫面
    }
  }

  function showReason(reason: string, params?: Record<string, unknown>): void {
    toast.show({ message: reasonText(ct, reason, params), tone: 'error' });
    setFormError({ reason, params });
  }

  /** 排不下：在預覽彈窗說明。後端正式產生丟的參數是 count，舊寫法讀 unplacedCount，兩個都收。 */
  function showUnplaced(info: { reason: string; params: Record<string, unknown> }): boolean {
    const raw = info.params.unplacedCount ?? info.params.count;
    if (info.reason !== 'SCHEDULE_UNPLACED' || typeof raw !== 'number') return false;
    setPreview({ kind: 'bad', n: raw });
    dropHeld();
    setFormError(null);
    setSheetOpen(true);
    return true;
  }

  async function previewSchedule(): Promise<void> {
    if (lock.current || !competition) return;
    // 表單沒改過：直接再開上次的結果，不重算（不再呼叫後端）。
    if (held && preview?.kind === 'ok') {
      setSheetOpen(true);
      return;
    }
    const parsed = parseScheduleForm({
      dvId, legs, matchMinutes: minutes, bufferMinutes: buffer, days, venueIdx: venueOn,
    });
    if (!parsed.ok) {
      showReason(parsed.reason);
      dropHeld();
      setPreview(null);
      return;
    }
    const seq = previewSeq.current + 1;
    previewSeq.current = seq;
    lock.current = true;
    setBusy(true);
    setActing('preview');
    setFormError(null);
    const input: CpGenerateScheduleInput = {
      cid,
      dvId: parsed.value.dvId,
      legs: parsed.value.legs,
      matchMinutes: parsed.value.matchMinutes,
      bufferMinutes: parsed.value.bufferMinutes,
      days: parsed.value.days,
      venueIdx: parsed.value.venueIdx,
      dryRun: true,
    };
    try {
      const result = await env.actions.generateSchedule(input);
      if (previewSeq.current !== seq) return;
      const view = previewFromResult(result);
      if (view.kind === 'bad') {
        setPreview(view);
        dropHeld();
        setSheetOpen(true);
        return;
      }
      setPreview({ kind: 'ok', m: view.m, d: view.d, p: view.p, t: result.teamCount, days: result.daysUsed });
      setHeld({ value: parsed.value, seed: view.seed, teams: result.teamCount });
      everPreviewed.current = true;
      setSheetOpen(true);
    } catch (err) {
      if (previewSeq.current !== seq) return;
      const info = errorOf(err);
      if (showUnplaced(info)) return;
      dropHeld();
      setPreview(null);
      showReason(info.reason, info.params);
    } finally {
      lock.current = false;
      setBusy(false);
      setActing(null);
    }
  }

  // 站長 11-30：一定要先預覽「目前這組設定」才能產生（已有賽程要取代時也一樣，站長已確認）。
  // 沒預覽或設定改過：跳吐司、不送出。預覽過就帶預覽的 seed，結果與預覽相同。
  async function generate(): Promise<void> {
    if (lock.current || !competition) return;
    if (!held) {
      toast.show({ message: ct(everPreviewed.current ? 'schedPreviewStale' : 'schedPreviewFirst'), tone: 'error' });
      return;
    }
    // 排賽程 1L：名單未鎖定時先跳鎖定說明（預覽彈窗先關，換成說明彈窗；取消就回頁面），按「鎖定並產生」才送。
    if (!competition.rostersLockedAt) {
      setSheetOpen(false);
      setLockAsk(true);
      return;
    }
    await runGenerate(false);
  }

  /** lockRosters＝用戶已在鎖定說明彈窗按「鎖定並產生」。 */
  async function runGenerate(lockRosters: boolean): Promise<void> {
    if (lock.current || !held) return;
    const value = held.value;
    const seed = held.seed;
    // 文案盤點 B3：這組已有賽程時，產生會整組取代、場次 ID 全換（後端 generateSchedule 先刪舊場次），先跳危險確認。
    // 預覽彈窗與頁面底部的產生賽程都走這裡，文案不變。
    // 鎖定說明與取代確認同時適用時（未鎖定理論上不會已有賽程，例如別人剛清空或資料不同步）：先鎖定說明、再取代確認，
    // 取代確認是送出前最後一關，文案照舊；在取代確認按取消回到鎖定說明彈窗。
    const replacing = divisions.find((division) => division.dvId === value.dvId)?.scheduledMatches ?? 0;
    if (replacing > 0) {
      lock.current = true;
      const ok = await dangerConfirm(ct('schedReplaceAsk', { n: replacing }), { okText: ct('schedGenerate'), danger: true });
      lock.current = false;
      if (!ok) return;
    }
    // 危險確認框會掛進開著的 <dialog>（AppConfirm M-040）：確認期間預覽彈窗（或鎖定說明彈窗）要留著，按確定後才關；
    // 先關彈窗再跳確認，確認框會跟著彈窗一起被拆掉，lock 卡住、頁面再也按不動。
    setSheetOpen(false);
    setLockAsk(false);
    lock.current = true;
    setBusy(true);
    setActing('generate');
    setFormError(null);
    try {
      const result = await env.actions.generateSchedule({
        cid,
        dvId: value.dvId,
        legs: value.legs,
        matchMinutes: value.matchMinutes,
        bufferMinutes: value.bufferMinutes,
        days: value.days,
        venueIdx: value.venueIdx,
        seed,
        ...(lockRosters ? { lockRosters: true } : {}),
        dryRun: false,
      });
      // 後端這次一併鎖定了名單：頁面也改成已鎖定（之後再產生不再問鎖定）。
      if (result.lockedRosters === true) markLocked();
      const view = previewFromResult(result);
      if (view.kind === 'bad') {
        setPreview(view);
        dropHeld();
        setSheetOpen(true);
        return;
      }
      toast.show({
        message: ct('schedPreviewOk', { m: view.m, d: view.d, p: view.p }),
        tone: 'success',
      });
      route(`/competitions/${cid}/matches`);
    } catch (err) {
      const info = errorOf(err);
      if (showUnplaced(info)) return;
      showReason(info.reason, info.params);
      // 鎖定狀態、各組場數可能已被別人改了（例如 SCHEDULE_EXISTS、COMPETITION_NOT_OPEN）：重讀，下次照最新狀態問。
      void refreshState();
    } finally {
      lock.current = false;
      setBusy(false);
      setActing(null);
    }
  }

  async function clearSchedule(): Promise<void> {
    if (lock.current || !dvId) return;
    lock.current = true;
    setBusy(true);
    setActing('clear');
    try {
      await env.actions.clearSchedule({ cid, dvId });
      // 清掉之後這組沒有賽程，產生時不必再問要不要取代。
      setBundle((current) => (current ? {
        ...current,
        divisions: current.divisions.map((division) => (division.dvId === dvId ? { ...division, scheduledMatches: 0 } : division)),
      } : current));
      setFormError(null);
      setClearOpen(false);
      clearHeld();
    } catch (err) {
      const info = errorOf(err);
      showReason(info.reason, info.params);
    } finally {
      lock.current = false;
      setBusy(false);
      setActing(null);
    }
  }

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const staleUid = !env.bundle && phase === 'ready' && loadedUid !== env.actor.uid;
  if (env.actor.authPending || phase === 'loading' || staleUid) return <div class="cps-root"><PageSpinner /></div>;
  if (phase === 'error' || phase === 'hidden' || !competition) {
    return <CpLoadFailed title={ct('hostSchedTitle')} fail={phase === 'hidden' ? 'hidden' : 'error'} />;
  }
  // ASSUMPTION: 「無權限」沿用 reason.NOT_HOST，不另造句子。俱樂部賽事的目前代表算主辦。
  const allowed = allowedOf(env, competition, bundle?.staff ?? null);
  // 代表清單還在讀時先等，不先顯示沒有權限。
  if (!allowed && env.actor.repClubsPending === true) return <div class="cps-root"><PageSpinner /></div>;
  if (!allowed) {
    return (
      <CpFrame title={ct('hostSchedTitle')}>
        <CpGate icon={<LockIcon />} text={ct('reason.NOT_HOST')}>
          <Button variant="primary" onClick={() => route(`/competitions/${cid}`)}>{ct('backToCompetition')}</Button>
        </CpGate>
      </CpFrame>
    );
  }
  // 已結束：產生與清除賽程都先過後端 assertNotEnded（末場確認 3 天寬限、管理員不受限，#4 同一條）。
  if (!hostEditsOpen(competition, isCpAdmin(env.actor.role), env.now ?? Date.now())) {
    return (
      <CpFrame title={ct('hostSchedTitle')}>
        <CpGate icon={<LockIcon />} text={ct('reason.COMPETITION_ENDED')}>
          <Button variant="primary" onClick={() => route(`/competitions/${cid}`)}>{ct('backToCompetition')}</Button>
        </CpGate>
      </CpFrame>
    );
  }
  // 下架時排賽程只留管理員（後端 hostComp COMPETITION_HIDDEN，#14）。
  if (competition.hidden && !isCpAdmin(env.actor.role)) {
    return (
      <CpFrame title={ct('hostSchedTitle')}>
        <CpGate icon={<LockIcon />} text={ct('reason.COMPETITION_HIDDEN')}>
          <Button variant="primary" onClick={() => route(`/competitions/${cid}`)}>{ct('backToCompetition')}</Button>
        </CpGate>
      </CpFrame>
    );
  }

  const current = divisions.find((division) => division.dvId === dvId);
  const dvName = current?.name ?? '';
  const dvCount = current?.scheduledMatches ?? 0;
  const locked = Boolean(competition.rostersLockedAt);

  function patchDay(index: number, patch: Partial<DayDraft>): void {
    setDays((prev) => prev.map((day, i) => (i === index ? { ...day, ...patch } : day)));
    clearHeld();
  }

  return (
    <CpFrame title={ct('hostSchedTitle')} context={competition.name}>
      <ScheduleNowCard
        ct={ct}
        title={divisions.length > 1 ? ct('schedNowDv', { name: dvName }) : ct('schedNow')}
        count={dvCount}
        summary={summary == null ? null : summaryCut(summary, summaryShards) ? [] : summary.filter((row) => row.dv === dvId)}
        onManage={() => route(`/competitions/${cid}/matches`)}
      />
      <CpCard>
        <div class="cps-fields">
          {divisions.length > 1 ? (
            <Select
              label={ct('divisionPick')}
              value={dvId}
              disabled={busy}
              onValueChange={(value) => { setDvId(value); clearHeld(); }}
              options={divisions.map((division) => ({ value: division.dvId, label: division.name }))}
            />
          ) : null}
          <RadioGroup
            label={ct('schedFormat')}
            value={legs === 2 ? '2' : '1'}
            disabled={busy}
            onValueChange={(value) => { setLegs(value === '2' ? 2 : 1); clearHeld(); }}
            orientation="horizontal"
            options={[{ value: '1', label: ct('schedSingle') }, { value: '2', label: ct('schedDouble') }]}
          />
          <div class="cps-grid2">
            <Input label={ct('schedMinutes')} type="number" value={minutes} disabled={busy} onValueChange={(value) => { setMinutes(value); clearHeld(); }} />
            <Input label={ct('schedBuffer')} type="number" value={buffer} disabled={busy} onValueChange={(value) => { setBuffer(value); clearHeld(); }} />
          </div>
        </div>
      </CpCard>
      <CpCard>
        <h3 class="cp3-sec-h">{ct('schedMatchDay')}</h3>
        {days.map((day, index) => (
          <div class="cp3-dayform" key={day.id ?? `idx-${index}`}>
            <div class="cp3-dayform__h">
              <span>{ct('schedDayN', { n: index + 1 })}</span>
              {index > 0 ? (
                <button
                  type="button"
                  class="cps-iconbtn cps-iconbtn--flat"
                  aria-label={ct('removePlayer', { name: ct('schedDayN', { n: index + 1 }) })}
                  disabled={busy}
                  onClick={() => {
                    setDays((prev) => prev.filter((_, i) => i !== index));
                    clearHeld();
                  }}
                >
                  <TrashIcon />
                </button>
              ) : null}
            </div>
            {/* 日期｜開始｜結束 同一列（3fr 2fr 2fr） */}
            <div class="cph-day3">
              <DateField id={`cp-day-${day.id ?? index}`} label={ct('schedDate')} value={day.date} disabled={busy} onValueChange={(value) => patchDay(index, { date: value })} />
              <Input label={ct('schedStart')} value={day.start} disabled={busy} onValueChange={(value) => patchDay(index, { start: value })} />
              <Input label={ct('schedEnd')} value={day.end} disabled={busy} onValueChange={(value) => patchDay(index, { end: value })} />
            </div>
          </div>
        ))}
        <div class="cph-start">
          <Button
            variant="secondary"
            size="sm"
            leading={<PlusIcon />}
            disabled={busy}
            onClick={() => {
              daySerial.current += 1;
              const id = `day-${daySerial.current}`;
              setDays((prev) => [...prev, { id, date: '', start: '09:00', end: '18:00' }]);
              clearHeld();
            }}
          >
            {ct('schedAddDay')}
          </Button>
        </div>
      </CpCard>
      <CpCard>
        <h3 class="cp3-sec-h">{ct('schedVenues')}</h3>
        <div class="cp3-checks">
          {competition.venues.map((venue, index) => (
            <Checkbox
              key={`${venue.name}-${index}`}
              label={venue.name || ct('venue')}
              checked={venueOn.includes(index)}
              disabled={busy}
              onCheckedChange={(checked) => {
                setVenueOn((prev) => {
                  const next = prev.filter((item) => item !== index);
                  if (checked) next.push(index);
                  next.sort((a, b) => a - b);
                  return next;
                });
                clearHeld();
              }}
            />
          ))}
        </div>
      </CpCard>
      {sheetOpen && preview ? (
        <Modal
          open
          class="d2-panel"
          title={ct('schedPreviewTitle')}
          // 危險確認期間（lock）不准關：確認框掛在這個 dialog 裡，Tab 到 ✕ 再 Enter 會連確認框一起拆掉而卡住（Opus 審 P2-1）
          onClose={() => { if (!lock.current) setSheetOpen(false); }}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" onClick={() => { if (!lock.current) setSheetOpen(false); }}>{ct('schedClose')}</Button>
              {preview.kind === 'ok' ? (
                <Button variant="primary" onClick={() => { void generate(); }}>{ct('schedGenerateThis')}</Button>
              ) : null}
            </div>
          )}
        >
          {/* 站長 11-30：預覽只是模擬，要明示；名單沒鎖定時多一句產生時會一併鎖定 */}
          <div class="cph-sim" role="note">
            <span class="cps-line">{ct('schedSimNote')}</span>
            {!locked ? <span class="cps-line">{ct('schedSimLockOnGen')}</span> : null}
          </div>
          {preview.kind === 'ok' ? (
            <dl class="cps-rows">
              <CpRow k={ct('schedRowCount')}>{ct('schedNMatches', { n: preview.m })}</CpRow>
              <CpRow k={ct('schedMatchDay')}>{rangeText(ct, preview.days, scheduleLabels(ct).weekdays)}</CpRow>
              <CpRow k={ct('schedRowPerTeam')}>{ct('schedNMatches', { n: preview.p })}</CpRow>
              <CpRow k={ct('schedRowTeams')}>{ct('schedNTeams', { n: preview.t })}</CpRow>
            </dl>
          ) : (
            <p class="cp3-result--bad">{ct('schedPreviewBad', { n: preview.n })}</p>
          )}
        </Modal>
      ) : null}
      {formError ? <CpError reason={formError.reason} params={formError.params} /> : null}
      {formError?.reason === 'SCHEDULE_REPLACE_TOO_LARGE' ? (
        <div class="cph-end">
          <Button variant="danger" disabled={busy} onClick={() => setClearOpen(true)}>{ct('schedClear')}</Button>
        </div>
      ) : null}
      {lockAsk && held ? (
        <Modal
          open
          class="d2-panel"
          title={ct('schedLockAskTitle')}
          // 取代確認期間（lock）不准關：確認框掛在這個 dialog 裡（同預覽彈窗 Opus 審 P2-1）
          onClose={() => { if (!lock.current) setLockAsk(false); }}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" onClick={() => { if (!lock.current) setLockAsk(false); }}>{ct('cancel')}</Button>
              <Button variant="danger" onClick={() => { void runGenerate(true); }}>{ct('schedLockAskOk')}</Button>
            </div>
          )}
        >
          {/* 站長 11-30：鎖定前把原因與影響說清楚，用戶按確認或取消 */}
          <div class="cps-sheet-body cph-why">
            <p class="cps-note cps-del-warn"><AlertIcon /><span>{ct('schedLockAskWarn')}</span></p>
            <p>{ct('schedLockAskWhy', { n: held.teams })}</p>
            <div>
              <p>{ct('schedLockAskList')}</p>
              <ul class="cph-why-list">
                <li>{ct('schedLockNo1')}</li>
                <li>{ct('schedLockNo2')}</li>
                <li>{ct('schedLockNo3')}</li>
                <li>{ct('schedLockNo4')}</li>
              </ul>
            </div>
            <p>{ct('schedLockAskUndo')}</p>
          </div>
        </Modal>
      ) : null}
      {clearOpen ? (
        <Modal
          open
          class="d2-panel"
          title={ct('schedClear')}
          onClose={() => { if (!lock.current) setClearOpen(false); }}
          busy={busy}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={() => setClearOpen(false)}>{ct('cancel')}</Button>
              <Button variant="danger" disabled={busy} loading={acting === 'clear'} onClick={() => { void clearSchedule(); }}>{ct('schedClear')}</Button>
            </div>
          )}
        >
          <p class="cp3-modal-p">{ct('schedClearConfirm')}</p>
        </Modal>
      ) : null}
      {/* 預覽（次要）｜產生賽程（主要）並成一列，兩顆都能直接按（計畫書 §2.3）；
          名單沒鎖定時也能按產生，下面提示產生時會一併鎖定（排賽程 1L，站長 11-30） */}
      <div class="cph-split">
        <Button variant="secondary" disabled={busy} loading={acting === 'preview'} onClick={() => { void previewSchedule(); }}>{ct('schedPreview')}</Button>
        <Button variant="primary" disabled={busy} loading={acting === 'generate'} onClick={() => { void generate(); }}>{ct('schedGenerate')}</Button>
      </div>
      {!locked ? <p class="cph-hint cph-lockhint">{ct('schedLockOnGenHint')}</p> : null}
    </CpFrame>
  );
}

export default function HostSchedulePage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  if (injected) return <HostScheduleView env={injected} cid={cid} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <HostScheduleView env={{ actor, repo, actions: liveCpActions }} cid={cid} />}
    </LiveBoundary>
  );
}
