// 賽事規則：報名與比賽期間，加上每個組別的隊數、名單、年齡、真名、中午休息、積分、同分排序、棄權。
// 每次進頁讀：賽事 1 筆、組別查詢（至少 1 筆，每組 1 筆）、登入時自己的職員文件 1 筆。
// 有補充規則時（賽事 rulesTextAt）另讀 texts/rules 1 筆。
// 主辦（後端 hostComp 會放行的人）可在這裡改積分、同分排序與棄權（cpHost setDivisionRules）。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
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
import { editOf, rulesInputOf, sameEdit, type RulesEdit } from '../data/division-rules';
import type { CompetitionDoc, DivisionDoc, StaffDoc } from '../data/types';
import { DivisionRulesBody, rulesOf } from '../ui/division-rules';
import { CpError, CpLoadFailed, errorOf, loadFailOf, type CpLoadFail } from '../ui/feedback';
import { InfoList } from '../ui/info-list';
import { CpCard, CpFrame, CpI18nPending, NextIcon } from '../ui/shell';
import { RulesTextCard } from '../ui/rules-text';

interface RulesData {
  competition: CompetitionDoc | null;
  divisions: DivisionDoc[];
  staff: StaffDoc | null;
}

function DivisionRules({ ct, division, onEdit }: { ct: CompetitionsT; division: DivisionDoc; onEdit: (() => void) | null }): JSX.Element {
  return (
    <CpCard class="d2-div">
      <div class="cps-head-row">
        <h2 class="cps-h">{division.name}</h2>
      </div>
      <div style="margin-top:12px">
        <DivisionRulesBody ct={ct} division={division} />
      </div>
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
  // 背號重複開關（站長 12-07）：只改它不算計分改動，伺服器不要求理由、不重算。
  const [dup, setDup] = useState<boolean>(division.allowDupJersey);
  const { route } = useLocation();
  const [needReason, setNeedReason] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ reason: string; params: Record<string, unknown> } | null>(null);
  const patch = (next: Partial<RulesEdit>) => setEdit((prev) => ({ ...prev, ...next }));
  const reasonLen = [...reason.trim()].length;
  const unchanged = sameEdit(base, edit) && dup === division.allowDupJersey;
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
      const res = (await env.actions.setDivisionRules({
        cid,
        dvId: division.dvId,
        rules: rulesInputOf(resolved, edit),
        reason: needReason ? reason.trim() : undefined,
        // 只在有變時帶；沒帶伺服器就不動這個欄位。
        allowDupJersey: dup !== division.allowDupJersey ? dup : undefined,
      })) as { warnings?: unknown } | undefined;
      // 後端只警告不擋（POINTS_ORDER：勝分低於和分、或負分高於和分），存好後提醒主辦再看一次（規則頁 P3④）。
      const warned = Array.isArray(res?.warnings) && res.warnings.includes('POINTS_ORDER');
      toast.show(warned ? { message: ct('rulesPointsOrder'), tone: 'warning' } : { message: ct('rulesSaved') });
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
          <Switch class="cph-switch" label={ct('allowDupJersey')} checked={dup} disabled={busy} onCheckedChange={setDup} />
        </div>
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
        <Button variant="ghost" size="sm" trailing={<NextIcon />} disabled={busy} onClick={() => route(`/competitions/new?edit=${cid}`)}>{ct('rulesEditOther')}</Button>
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
  // 返回（規則頁 B P3②）：原本 route(賽事頁) 會多推一筆紀錄，到詳情頁再按瀏覽器返回又回到規則頁。
  // 改用共用返回：前面有本站的頁就退回上一頁；從分享連結直接進來（起點）才取代成賽事頁。
  const back = useGoBack(`/competitions/${cid}`);
  const [data, setData] = useState<RulesData | null>(null);
  const [fail, setFail] = useState<CpLoadFail | null>(null);
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  // 改完組別規則後重讀：保留畫面（補充規則卡的草稿不會被卸掉），重讀完成前不給開編輯卡（審查 P2-1）。
  const [reloading, setReloading] = useState(false);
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
      if (alive) {
        setData({ competition, divisions, staff });
        setReloading(false);
      }
    })().catch((err: unknown) => {
      if (alive) {
        setReloading(false);
        setFail(loadFailOf(err));
      }
    });
    return () => {
      alive = false;
    };
  }, [cid, uid, env.actor.authPending, env.repo, tick]);

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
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
        <InfoList ct={ct} competition={competition} now={now} />
      </CpCard>
      <RulesTextCard ct={ct} env={env} cid={cid} competition={competition} canEdit={canEdit} />
      {/* 0 個組別（規則頁 P3⑥）：組別規則那一段寫空狀態，不留白 */}
      {data.divisions.length === 0 ? <CpCard><p class="cps-note" data-cp-rules-empty="">{ct('rulesNoDivisions')}</p></CpCard> : null}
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
            setReloading(true);
            setTick((n) => n + 1);
          }}
        />
      ) : (
        <DivisionRules key={division.dvId} ct={ct} division={division} onEdit={canEdit && !editing && !opening && !reloading ? () => { void openEditor(division.dvId); } : null} />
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
