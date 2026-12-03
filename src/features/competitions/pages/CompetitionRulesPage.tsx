// 賽事規則：報名與比賽期間，加上每個組別的隊數、名單、年齡、真名、中午休息、積分、同分排序、棄權。
// 每次進頁讀：賽事 1 筆、組別查詢（至少 1 筆，每組 1 筆）、登入時自己的職員文件 1 筆。
// 主辦（後端 hostComp 會放行的人）可在這裡改積分、同分排序與棄權（cpHost setDivisionRules）。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { Button } from '@/ui/Button';
import { PageSpinner } from '@/ui/PageSpinner';
import { RadioGroup } from '@/ui/RadioGroup';
import { Stepper } from '@/ui/Stepper';
import { Switch } from '@/ui/Switch';
import { Textarea } from '@/ui/Textarea';
import { toast } from '@/ui/Toast';
import { canHostOrCo, hostEditsOpen, isCpAdmin } from '../access';
import { liveCpActions } from '../actions';
import type { CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { ctOrKey, useCompetitionsT, type CompetitionsT } from '../i18n';
import { LiveBoundary } from '../live';
import { representativeClubs } from '../rep-clubs';
import {
  editOf,
  resolveDivisionRules,
  rulesInputOf,
  sameEdit,
  type ResolvedDivisionRules,
  type RulesEdit,
} from '../data/division-rules';
import { formatInAppDates } from '../data/list-cards';
import { criterionKey, rankingRuleKeys } from '../data/tie-present';
import type { CompetitionDoc, DivisionDoc, StaffDoc } from '../data/types';
import { CpError, CpLoadFailed, errorOf, loadFailOf, type CpLoadFail } from '../ui/feedback';
import { CpCard, CpFrame, CpI18nPending, CpRow } from '../ui/shell';
import { RegPeriodRow } from '../ui/reg-period';

interface RulesData {
  competition: CompetitionDoc | null;
  divisions: DivisionDoc[];
  staff: StaffDoc | null;
}

function rulesOf(division: DivisionDoc): ResolvedDivisionRules {
  return resolveDivisionRules({
    playersOnField: division.playersOnField,
    ranking: division.ranking,
    matchMinutes: division.matchMinutes,
    rules: division.rulesRaw,
  });
}

function ageText(ct: CompetitionsT, minAge: number | null, maxAge: number | null): string {
  if (minAge != null && maxAge != null) return ct('rulesAgeRange', { min: minAge, max: maxAge });
  if (minAge != null) return ct('rulesAgeMin', { min: minAge });
  if (maxAge != null) return ct('rulesAgeMax', { max: maxAge });
  return ct('rulesAgeNone');
}

function tieLines(ct: CompetitionsT, r: ResolvedDivisionRules): string[] {
  if (r.tieBreak.preset === 'h2hFirst' || r.tieBreak.preset === 'goalDiffFirst') {
    return rankingRuleKeys(r.tieBreak.preset).map((key) => ct(key));
  }
  return r.tieBreak.criteria.flatMap((criterion, index) => {
    const key = criterionKey(criterion);
    return key ? [`${index + 1}. ${ct(key)}`] : [];
  });
}

function DivisionRules({ ct, division, onEdit }: { ct: CompetitionsT; division: DivisionDoc; onEdit: (() => void) | null }): JSX.Element {
  const r = rulesOf(division);
  const wo = r.walkover;
  return (
    <CpCard class="d2-div">
      <div class="cps-head-row">
        <h2 class="cps-h">{division.name}</h2>
      </div>
      <dl class="cps-rows" style="margin-top:12px">
        <CpRow k={ct('maxTeams')}>{ct('rulesTeams', { n: division.maxTeams })}</CpRow>
        <CpRow k={ct('rulesRoster')}>{ct('rulesRosterRange', { min: division.rosterMin, max: division.rosterMax })}</CpRow>
        <CpRow k={ct('rulesAge')}>{ageText(ct, division.minAge, division.maxAge)}</CpRow>
        <CpRow k={ct('rulesRealName')}>{division.requireRealName ? ct('rulesRealNameYes') : ct('rulesRealNameNo')}</CpRow>
        <CpRow k={ct('schedBreak')}>
          {division.schedBreak ? `${division.schedBreak.start}–${division.schedBreak.end}` : ct('rulesBreakNone')}
        </CpRow>
        <CpRow k={ct('rulesPoints')}>
          <span class="cps-line">{ct('rulesPointsLine', { win: r.points.win, draw: r.points.draw, loss: r.points.loss })}</span>
          {r.points.note ? <span class="cps-cap cps-pre">{r.points.note}</span> : null}
        </CpRow>
        <CpRow k={ct('rulesTie')}>
          {tieLines(ct, r).map((line) => <span key={line} class="cps-line">{line}</span>)}
        </CpRow>
        <CpRow k={ct('rulesWalkover')}>
          <span class="cps-line">
            {ct('rulesWoScore', { for: wo.scoreFor, against: wo.scoreAgainst })}
            {'　'}{wo.countInGoalStats ? ct('rulesWoGoalsIn') : ct('rulesWoGoalsOut')}
          </span>
          <span class="cps-line">
            {wo.penaltyPoints < 0
              ? ct('rulesWoPointsNeg', { award: wo.awardPoints, penalty: -wo.penaltyPoints })
              : ct('rulesWoPoints', { award: wo.awardPoints, penalty: wo.penaltyPoints })}
          </span>
          {wo.note ? <span class="cps-cap cps-pre">{wo.note}</span> : null}
        </CpRow>
      </dl>
      {onEdit ? (
        <div class="cps-actions">
          <Button variant="secondary" aria-label={`${ct('rulesEdit')}：${division.name}`} onClick={onEdit}>{ct('rulesEdit')}</Button>
        </div>
      ) : null}
    </CpCard>
  );
}

function RulesEditor({
  ct,
  env,
  cid,
  division,
  onClose,
  onSaved,
}: {
  ct: CompetitionsT;
  env: CpInjectedEnv;
  cid: string;
  division: DivisionDoc;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const resolved = rulesOf(division);
  const [base] = useState<RulesEdit>(() => editOf(resolved));
  const [edit, setEdit] = useState<RulesEdit>(base);
  const [needReason, setNeedReason] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ reason: string; params: Record<string, unknown> } | null>(null);
  const patch = (next: Partial<RulesEdit>) => setEdit((prev) => ({ ...prev, ...next }));
  const reasonLen = [...reason.trim()].length;
  const unchanged = sameEdit(base, edit);
  const ties = [
    { value: 'h2hFirst', label: ct('rulesTieH2h') },
    { value: 'goalDiffFirst', label: ct('rulesTieGd') },
    ...(base.tiePreset == null ? [{ value: 'keep', label: ct('rulesTieKeep') }] : []),
  ];

  async function save(): Promise<void> {
    if (busy || unchanged) return;
    if (needReason && (reasonLen < 2 || reasonLen > 100)) {
      setError({ reason: 'REASON_REQUIRED', params: {} });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await env.actions.setDivisionRules({
        cid,
        dvId: division.dvId,
        rules: rulesInputOf(resolved, edit),
        reason: needReason ? reason.trim() : undefined,
      });
      toast.show({ message: ct('rulesSaved') });
      onSaved();
    } catch (err) {
      const info = errorOf(err);
      // 第一次被要求原因：只展開原因欄與說明，不另顯示錯誤句。
      if (info.reason === 'REASON_REQUIRED' && !needReason) {
        setNeedReason(true);
        return;
      }
      setError(info);
    } finally {
      setBusy(false);
    }
  }

  return (
    <CpCard>
      <div class="cps-sheet-body" data-cp-rules-editor={division.dvId}>
        <h2 class="cps-h">{division.name}</h2>
        <div class="d2-lines d2-lines--48 cph-ctl">
          <Stepper id="cpr-win" label={ct('rulesWin')} value={edit.win} min={0} max={20} disabled={busy} onValueChange={(win) => patch({ win })} />
          <Stepper id="cpr-draw" label={ct('rulesDraw')} value={edit.draw} min={0} max={20} disabled={busy} onValueChange={(draw) => patch({ draw })} />
          <Stepper id="cpr-loss" label={ct('rulesLoss')} value={edit.loss} min={-20} max={20} disabled={busy} onValueChange={(loss) => patch({ loss })} />
        </div>
        <RadioGroup
          label={ct('rulesTie')}
          value={edit.tiePreset ?? 'keep'}
          disabled={busy}
          onValueChange={(value) => patch({ tiePreset: value === 'h2hFirst' || value === 'goalDiffFirst' ? value : null })}
          options={ties}
        />
        <h3 class="cpm-h">{ct('rulesWalkover')}</h3>
        <div class="d2-lines d2-lines--48 cph-ctl">
          <Stepper id="cpr-wo-for" label={ct('rulesWoFor')} value={edit.scoreFor} min={0} max={99} disabled={busy} onValueChange={(scoreFor) => patch({ scoreFor })} />
          <Stepper id="cpr-wo-against" label={ct('rulesWoAgainst')} value={edit.scoreAgainst} min={0} max={99} disabled={busy} onValueChange={(scoreAgainst) => patch({ scoreAgainst })} />
          <Stepper id="cpr-wo-award" label={ct('rulesWoAward')} value={edit.awardPoints} min={-20} max={20} disabled={busy} onValueChange={(awardPoints) => patch({ awardPoints })} />
          <Stepper id="cpr-wo-penalty" label={ct('rulesWoPenalty')} value={edit.penaltyPoints} min={-20} max={20} disabled={busy} onValueChange={(penaltyPoints) => patch({ penaltyPoints })} />
          <Switch class="cph-switch" label={ct('rulesWoGoalsIn')} checked={edit.countInGoalStats} disabled={busy} onCheckedChange={(countInGoalStats) => patch({ countInGoalStats })} />
        </div>
        <Textarea
          label={ct('rulesWoNote')}
          value={edit.walkoverNote}
          maxLength={200}
          rows={2}
          variant="fixed"
          disabled={busy}
          onValueChange={(walkoverNote) => patch({ walkoverNote })}
        />
        {needReason ? (
          <>
            <p class="cps-note" data-cp-rules-reason="hint">{ct('rulesReasonHint')}</p>
            <Textarea
              label={ct('rulesReason')}
              required
              value={reason}
              maxLength={100}
              rows={2}
              variant="fixed"
              disabled={busy}
              onValueChange={setReason}
            />
          </>
        ) : null}
        {error ? <CpError reason={error.reason} params={error.params} /> : null}
        <div class="cps-footer">
          <Button variant="secondary" disabled={busy} onClick={onClose}>{ct('cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={unchanged} onClick={() => { void save(); }}>{ct('save')}</Button>
        </div>
      </div>
    </CpCard>
  );
}

function RulesView({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const [data, setData] = useState<RulesData | null>(null);
  const [fail, setFail] = useState<CpLoadFail | null>(null);
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const uid = env.actor.uid;

  // 後端整段覆寫 division.rules、沒有版本比對（審查 P2-1）：開編輯卡前先重讀組別（1 次查詢），用最新值當基準，
  // 避免把共同主辦在別處改過的段落用進頁時的舊值蓋回。重讀失敗就不開，提示稍後再試。
  async function openEditor(dvId: string): Promise<void> {
    if (opening || editing) return;
    setOpening(dvId);
    try {
      const divisions = await env.repo.listDivisions(cid);
      setData((prev) => (prev ? { ...prev, divisions } : prev));
      if (divisions.some((row) => row.dvId === dvId)) setEditing(dvId);
    } catch {
      toast.show({ message: ct('rulesReloadFailed'), tone: 'error' });
    } finally {
      setOpening(null);
    }
  }

  useEffect(() => {
    if (env.actor.authPending) return undefined;
    let alive = true;
    setFail(null);
    void (async () => {
      const [competition, divisions, staff] = await Promise.all([
        env.repo.getCompetition(cid),
        env.repo.listDivisions(cid),
        uid ? env.repo.getStaff(cid, uid) : Promise.resolve(null),
      ]);
      if (alive) setData({ competition, divisions, staff });
    })().catch((err: unknown) => {
      if (alive) setFail(loadFailOf(err));
    });
    return () => {
      alive = false;
    };
  }, [cid, uid, env.actor.authPending, env.repo, tick]);

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const back = () => route(`/competitions/${cid}`);
  if (fail) {
    return <CpLoadFailed title={ct('cpRulesTitle')} fail={fail} onRetry={() => setTick((n) => n + 1)} />;
  }
  if (env.actor.authPending || !data) return <div class="cps-root"><PageSpinner /></div>;
  const competition = data.competition;
  if (!competition) {
    return <CpLoadFailed title={ct('cpRulesTitle')} fail="missing" />;
  }
  const now = env.now ?? Date.now();
  const isAdmin = isCpAdmin(env.actor.role);
  const hostOps = canHostOrCo({
    staffRoles: data.staff?.roles ?? [],
    hostType: competition.hostType,
    hostTeamId: competition.hostTeamId,
    repClubIds: representativeClubs(env.actor).map((club) => club.id),
    isAdmin,
  });
  // 對齊後端 hostComp＋assertNotEnded＋取消擋下：下架只留管理員、刪除中不給、結束後照末場確認寬限。
  const canEdit = hostOps
    && competition.status !== 'cancelled'
    && !(competition.hidden && !isAdmin)
    && (competition.deletingAt ?? null) == null
    && hostEditsOpen(competition, isAdmin, now);
  const editingDivision = editing ? data.divisions.find((row) => row.dvId === editing) ?? null : null;
  return (
    <CpFrame title={ct('cpRulesTitle')} context={competition.name} onBack={back}>
      <CpCard>
        <dl class="cps-rows">
          <RegPeriodRow ct={ct} competition={competition} now={now} />
          <CpRow k={ct('matchPeriod')}>
            <span class="cps-line">{formatInAppDates(competition)}</span>
          </CpRow>
        </dl>
      </CpCard>
      {/* 主辦改規則：就地換成編輯卡（不用底部面板，面板在頁面根節點外，加減器樣式吃不到） */}
      {data.divisions.map((division) => (canEdit && editingDivision?.dvId === division.dvId ? (
        <RulesEditor
          key={division.dvId}
          ct={ct}
          env={env}
          cid={cid}
          division={division}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            // 重讀期間不留舊資料，避免在新值回來前又用舊值開編輯卡（審查 P2-1）。
            setData(null);
            setTick((n) => n + 1);
          }}
        />
      ) : (
        <DivisionRules key={division.dvId} ct={ct} division={division} onEdit={canEdit && !editing && !opening ? () => { void openEditor(division.dvId); } : null} />
      )))}
    </CpFrame>
  );
}

export default function CompetitionRulesPage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  if (injected) return <RulesView env={injected} cid={cid} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <RulesView env={{ actor, repo, actions: liveCpActions, route: { cid } }} cid={cid} />}
    </LiveBoundary>
  );
}
