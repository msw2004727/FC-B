// 主辦排賽程。預覽帶 dryRun，產生賽程帶回預覽的 seed，結果與預覽相同。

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
import type { CompetitionDoc, StaffDoc } from '../data/types';
import type { CpBundle, CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { ctOrKey, useCompetitionsT } from '../i18n';
import { LiveBoundary } from '../live';
import { CpError, CpGate, CpLoadFailed, errorOf, loadFailOf, reasonText } from '../ui/feedback';
import { DateField } from '../ui/fields';
import { CpCard, CpFrame, CpI18nPending, LockIcon, PlusIcon, TrashIcon } from '../ui/shell';
import { dangerConfirm } from '../ui/danger-confirm';
import { rememberCompName } from '../data/comp-name-hint';

interface HeldPreview {
  value: ParsedSchedule;
  seed: number;
}

type PreviewCard = { kind: 'ok'; m: number; d: number; p: number } | { kind: 'bad'; n: number };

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

  function clearHeld(): void {
    previewSeq.current += 1;
    setHeld(null);
    setPreview(null);
  }

  function showReason(reason: string, params?: Record<string, unknown>): void {
    toast.show({ message: reasonText(ct, reason, params), tone: 'error' });
    setFormError({ reason, params });
  }

  async function previewSchedule(): Promise<void> {
    if (lock.current || !competition) return;
    const parsed = parseScheduleForm({
      dvId, legs, matchMinutes: minutes, bufferMinutes: buffer, days, venueIdx: venueOn,
    });
    if (!parsed.ok) {
      showReason(parsed.reason);
      setHeld(null);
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
        setHeld(null);
        return;
      }
      setPreview({ kind: 'ok', m: view.m, d: view.d, p: view.p });
      setHeld({ value: parsed.value, seed: view.seed });
    } catch (err) {
      if (previewSeq.current !== seq) return;
      const info = errorOf(err);
      const count = info.params.unplacedCount;
      if (info.reason === 'SCHEDULE_UNPLACED' && typeof count === 'number') {
        setPreview({ kind: 'bad', n: count });
        setHeld(null);
        toast.show({ message: ct('schedPreviewBad', { n: count }), tone: 'error' });
        setFormError(null);
        return;
      }
      setHeld(null);
      setPreview(null);
      showReason(info.reason, info.params);
    } finally {
      lock.current = false;
      setBusy(false);
      setActing(null);
    }
  }

  async function generate(): Promise<void> {
    if (lock.current || !held) return;
    // 文案盤點 B3：這組已有賽程時，產生會整組取代、場次 ID 全換（後端 generateSchedule 先刪舊場次），先跳危險確認。
    const replacing = divisions.find((division) => division.dvId === held.value.dvId)?.scheduledMatches ?? 0;
    if (replacing > 0) {
      lock.current = true;
      const ok = await dangerConfirm(ct('schedReplaceAsk', { n: replacing }), { okText: ct('schedGenerate'), danger: true });
      lock.current = false;
      if (!ok) return;
    }
    lock.current = true;
    setBusy(true);
    setActing('generate');
    setFormError(null);
    try {
      const result = await env.actions.generateSchedule({
        cid,
        dvId: held.value.dvId,
        legs: held.value.legs,
        matchMinutes: held.value.matchMinutes,
        bufferMinutes: held.value.bufferMinutes,
        days: held.value.days,
        venueIdx: held.value.venueIdx,
        seed: held.seed,
        dryRun: false,
      });
      const view = previewFromResult(result);
      if (view.kind === 'bad') {
        setPreview(view);
        setHeld(null);
        toast.show({ message: ct('schedPreviewBad', { n: view.n }), tone: 'error' });
        return;
      }
      toast.show({
        message: ct('schedPreviewOk', { m: view.m, d: view.d, p: view.p }),
        tone: 'success',
      });
      route(`/competitions/${cid}/matches`);
    } catch (err) {
      const info = errorOf(err);
      showReason(info.reason, info.params);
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

  function patchDay(index: number, patch: Partial<DayDraft>): void {
    setDays((prev) => prev.map((day, i) => (i === index ? { ...day, ...patch } : day)));
    clearHeld();
  }

  return (
    <CpFrame title={ct('hostSchedTitle')} context={competition.name}>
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
      {preview?.kind === 'ok' ? (
        <CpCard class="cps-card--ok"><p class="cp3-result">{ct('schedPreviewOk', { m: preview.m, d: preview.d, p: preview.p })}</p></CpCard>
      ) : null}
      {preview?.kind === 'bad' ? (
        <CpCard class="cps-card--warn"><p class="cp3-result--bad">{ct('schedPreviewBad', { n: preview.n })}</p></CpCard>
      ) : null}
      {formError ? <CpError reason={formError.reason} params={formError.params} /> : null}
      {formError?.reason === 'SCHEDULE_REPLACE_TOO_LARGE' ? (
        <div class="cph-end">
          <Button variant="danger" disabled={busy} onClick={() => setClearOpen(true)}>{ct('schedClear')}</Button>
        </div>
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
      {/* 預覽｜產生賽程 並成一列：還沒預覽時預覽是主要、產生賽程停用；預覽過後產生賽程是主要、預覽是次要 */}
      <div class="cph-split">
        <Button variant={held == null ? 'primary' : 'secondary'} disabled={busy} loading={acting === 'preview'} onClick={() => { void previewSchedule(); }}>{ct('schedPreview')}</Button>
        <Button variant="primary" disabled={busy || held == null} loading={acting === 'generate'} onClick={() => { void generate(); }}>{ct('schedGenerate')}</Button>
      </div>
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
