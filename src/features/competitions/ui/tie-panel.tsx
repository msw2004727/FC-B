// 同分比較、主辦裁定、撤銷裁定。說明入口只給主辦／共同主辦／管理員。
// 觀眾不呼叫 explainTie。裁定小標本身公開可點。

import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '@/ui/Button';
import { RadioGroup } from '@/ui/RadioGroup';
import { Textarea } from '@/ui/Textarea';
import { toast } from '@/ui/Toast';
import type { TieMethod } from '../data/cp-callables';
import { boundedReason, reasonProblem } from '../data/host-write';
import { isEntryPending } from '../data/side-label';
import {
  criterionKey,
  explainTieFromRaw,
  isDiffCriterion,
  isNegatedCriterion,
  pendingGroupIds,
  samePointTeamIds,
  tieStepViews,
  type ExplainTieResult,
} from '../data/tie-present';
import type { DivisionDoc, EntryDoc, ManualOverride, StandingDoc, SummaryEntry, TieDecisionMethod } from '../data/types';
import { formatTaipeiDateTime, formatTaipeiShort } from '../format';
import type { CompetitionsT } from '../i18n';
import { errorOf, reasonText } from './feedback';
import { StandingsTable } from './schedule-board';
import { CpCard } from './shell';

function formatValue(criterion: string, value: number | null): string {
  if (value == null) return '—';
  if (isNegatedCriterion(criterion)) return String(Math.abs(value));
  if (isDiffCriterion(criterion) && value > 0) return `+${value}`;
  return String(value);
}

function criterionLabel(ct: CompetitionsT, criterion: string): string {
  const key = criterionKey(criterion);
  return key ? ct(key) : ct('tieWhen');
}

function methodLabel(ct: CompetitionsT, method: TieDecisionMethod | null): string {
  if (method === 'drawLots') return ct('drawLog');
  return ct('hostRuling');
}

function Grip(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="6" cy="4" r="1" /><circle cx="10" cy="4" r="1" />
      <circle cx="6" cy="8" r="1" /><circle cx="10" cy="8" r="1" />
      <circle cx="6" cy="12" r="1" /><circle cx="10" cy="12" r="1" />
    </svg>
  );
}

function nameOf(doc: StandingDoc, teamId: string): string {
  return doc.rows.find((row) => row.teamId === teamId)?.name ?? teamId;
}

function groupField(groupId: string): { groupId?: string } {
  return groupId ? { groupId } : {};
}

function move(order: readonly string[], index: number, delta: number): string[] {
  const next = [...order];
  const target = index + delta;
  const from = next[index];
  const to = next[target];
  if (!from || !to) return next;
  next[index] = to;
  next[target] = from;
  return next;
}

/** 這一隊所屬那群的裁定；認不出是哪一群就用最近一次。 */
function overrideFor(doc: StandingDoc, teamId: string | null): ManualOverride | null {
  const all = [...(doc.manualOverride ? [doc.manualOverride] : []), ...(doc.moreOverrides ?? [])];
  return all.find((item) => teamId != null && item.order?.includes(teamId)) ?? doc.manualOverride;
}

function applyLocalRuling(
  doc: StandingDoc,
  order: readonly string[],
  method: TieMethod,
  reason: string,
  at: number,
): StandingDoc {
  const ranks = doc.rows.filter((row) => order.includes(row.teamId)).map((row) => row.rank);
  const base = ranks.length > 0 ? Math.min(...ranks) : 1;
  const place = new Map(order.map((id, index) => [id, base + index]));
  const others = [...(doc.manualOverride ? [doc.manualOverride] : []), ...(doc.moreOverrides ?? [])]
    .filter((item) => item.order != null && !item.order.some((id) => order.includes(id)));
  return {
    ...doc,
    version: doc.version + 1,
    manualOverride: { method, reason, at, order: [...order] },
    moreOverrides: others,
    rows: doc.rows.map((row) => {
      const rank = place.get(row.teamId);
      if (rank == null) return row;
      return { ...row, rank, decidedBy: method, hasUnresolvedTie: false, tiedWith: [] };
    }),
  };
}

function applyLocalClear(doc: StandingDoc, teamIds?: readonly string[]): StandingDoc {
  const left = teamIds
    ? [...(doc.manualOverride ? [doc.manualOverride] : []), ...(doc.moreOverrides ?? [])]
      .filter((item) => !item.order?.some((id) => teamIds.includes(id)))
    : [];
  return {
    ...doc,
    version: doc.version + 1,
    manualOverride: left[0] ?? null,
    moreOverrides: left.slice(1),
    rows: doc.rows.map((row) => (
      row.decidedBy && (!teamIds || teamIds.includes(row.teamId)) ? { ...row, decidedBy: null, hasUnresolvedTie: true } : row
    )),
  };
}

interface Related {
  id: string;
  when: string;
  line: string;
}

function relatedOf(ids: readonly string[], summary: readonly SummaryEntry[]): Related[] {
  const byId = new Map(summary.map((entry) => [entry.id, entry]));
  return ids.flatMap((id) => {
    const entry = byId.get(id);
    // 籤位模型 S1：只收兩邊都有隊伍的場次（待定場次不會有成績）。
    if (!entry || isEntryPending(entry)) return [];
    const when = entry.k == null ? '' : formatTaipeiShort(entry.k);
    const score = `${entry.s[0]}：${entry.s[1]}`;
    return [{ id, when, line: `${entry.h.n} ${score} ${entry.a.n}` }];
  });
}

function CompareCard({
  ct,
  doc,
  result,
  summary,
}: {
  ct: CompetitionsT;
  doc: StandingDoc;
  result: ExplainTieResult;
  summary: readonly SummaryEntry[];
}): JSX.Element {
  const views = tieStepViews(result);
  const teamIds = views[0]?.values.map((item) => item.teamId) ?? result.naturalOrder;
  const names = teamIds.map((id) => nameOf(doc, id));
  const rels = relatedOf(result.matchIds, summary);
  const hit = views.some((view) => view.hit);
  // 設計總監 04:20：三隊以上項目名自己一行、數字在下一行平均分欄（360 寬放不下「公平競賽（行為分）」加三欄）；兩隊照舊。
  const stack = teamIds.length >= 3;
  const cols = (n: number) => (stack
    ? `grid-template-columns:repeat(${n},minmax(34px,1fr))`
    : `grid-template-columns:minmax(0,1fr) repeat(${Math.max(n, 1)},4.5em)`);
  return (
    <CpCard>
      <h3 class="cpm-h">{names.join('、')}</h3>
      <div class={stack ? 'cpm-cmp cpm-cmp--stack' : 'cpm-cmp'}>
        <div
          class="cpm-cmp__r cpm-cmp__r--h"
          style={cols(names.length)}
        >
          <span />
          {names.map((name) => <span key={name}>{name}</span>)}
        </div>
        {views.map((view) => (
          <div
            key={view.criterion}
            class={`cpm-cmp__r${view.hit ? ' cpm-cmp__r--hit' : ''}${view.skip ? ' cpm-cmp__r--skip' : ''}`}
            style={cols(teamIds.length)}
          >
            <span class="cpm-cmp__k">{criterionLabel(ct, view.criterion)}</span>
            {teamIds.map((id) => {
              const found = view.values.find((item) => item.teamId === id);
              return <span key={id}>{formatValue(view.criterion, found?.value ?? null)}</span>;
            })}
          </div>
        ))}
      </div>
      {hit ? <p class="cpm-mark">{ct('tieHit')}</p> : null}
      {result.pending ? <p class="cpm-mark cpm-mark--wait">{ct('tieAllSame')}</p> : null}
      <h4 class="cpm-sec">{ct('tieRelated')}</h4>
      <ul class="cpm-rels">
        {rels.map((rel) => (
          <li key={rel.id}>
            {/* 相關場次目前只列出、不連到單場頁（Flash 初審 P3：避免看起來可點卻沒反應） */}
            <div class="cpm-rel">
              <span class="cpm-rel__t">{rel.when}</span>
              <span class="cpm-rel__n">{rel.line}</span>
            </div>
          </li>
        ))}
      </ul>
    </CpCard>
  );
}

function RulingForm({
  ct,
  doc,
  order,
  method,
  reason,
  message,
  busy,
  saving = false,
  onMethod,
  onOrder,
  onReason,
  onSave,
}: {
  ct: CompetitionsT;
  doc: StandingDoc;
  order: readonly string[];
  method: TieMethod;
  reason: string;
  message: string | null;
  busy: boolean;
  /** 儲存裁定送出中（busy 也涵蓋查詢比較，只負責停用） */
  saving?: boolean;
  onMethod: (value: TieMethod) => void;
  onOrder: (next: string[]) => void;
  onReason: (value: string) => void;
  onSave: () => void;
}): JSX.Element {
  return (
    <CpCard>
      <div class="cps-sheet-body">
        <div class="cpm-method">
          <RadioGroup
            label={ct('tieMethod')}
            value={method}
            orientation="horizontal"
            onValueChange={(value) => {
              if (value === 'host' || value === 'drawLots') onMethod(value);
            }}
            options={[
              { value: 'host', label: ct('hostRuling') },
              { value: 'drawLots', label: ct('drawLog') },
            ]}
          />
        </div>
        <div>
          <h3 class="cpm-sec cpm-sec--first">{ct('rankOrder')}</h3>
          <ol class="cpm-drag">
            {order.map((id, index) => {
              const name = nameOf(doc, id);
              return (
                <li key={id} class="cpm-drag__li">
                  <span class="cpm-grip"><Grip /></span>
                  <span class="cpm-drag__i">{index + 1}</span>
                  <span class="cpm-drag__n">{name}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy || index === 0}
                    aria-label={`${ct('moveUp')} ${name}`}
                    onClick={() => onOrder(move(order, index, -1))}
                  >{ct('moveUp')}</Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy || index === order.length - 1}
                    aria-label={`${ct('moveDown')} ${name}`}
                    onClick={() => onOrder(move(order, index, 1))}
                  >{ct('moveDown')}</Button>
                </li>
              );
            })}
          </ol>
        </div>
        <Textarea
          label={ct('ruleReason')}
          required
          value={reason}
          maxLength={200}
          rows={2}
          variant="fixed"
          onValueChange={onReason}
        />
        {message ? <p class="cps-note cps-warn" role="alert">{message}</p> : null}
        <Button variant="primary" disabled={busy} loading={saving} onClick={onSave}>{ct('saveRuling')}</Button>
      </div>
    </CpCard>
  );
}

function DecisionCard({
  ct,
  override,
  canHost,
  clearReason,
  message,
  busy,
  clearing = false,
  onClearReason,
  onClear,
}: {
  ct: CompetitionsT;
  override: ManualOverride | null;
  canHost: boolean;
  clearReason: string;
  message: string | null;
  busy: boolean;
  /** 撤銷裁定送出中 */
  clearing?: boolean;
  onClearReason: (value: string) => void;
  onClear: () => void;
}): JSX.Element {
  return (
    <CpCard>
      <p class="cpm-h">{methodLabel(ct, override?.method ?? null)}</p>
      {override?.reason ? <p class="cpm-reason"><b>{ct('reasonPrefix')}</b>　{override.reason}</p> : null}
      {override?.at != null ? <p class="cpm-reason"><b>{ct('tieWhen')}</b>　{formatTaipeiDateTime(override.at)}</p> : null}
      {canHost ? (
        <div class="cps-sheet-body">
          <Textarea
            label={ct('clearReason')}
            required
            value={clearReason}
            maxLength={200}
            rows={2}
            variant="fixed"
            onValueChange={onClearReason}
          />
          {message ? <p class="cps-note cps-warn" role="alert">{message}</p> : null}
          <Button variant="secondary" disabled={busy} loading={clearing} onClick={onClear}>{ct('clearRuling')}</Button>
        </div>
      ) : null}
    </CpCard>
  );
}

export function TieWorkspace({
  ct,
  docs,
  crests,
  divisions,
  canHost,
  canRule = canHost,
  cid,
  actions,
  summary,
  injected,
  now,
  onStandings,
  reload,
}: {
  ct: CompetitionsT;
  docs: readonly StandingDoc[];
  crests: readonly EntryDoc[];
  divisions: readonly DivisionDoc[];
  /** 看比較說明（後端 explainTie 只走 hostComp）。 */
  canHost: boolean;
  /** 裁定與撤銷（後端 resolveTie／clearTieDecision 另過 assertNotEnded）；省略＝同 canHost。 */
  canRule?: boolean;
  cid: string;
  actions: {
    explainTie(input: { cid: string; dvId: string; groupId?: string; teamIds: string[] }): Promise<unknown>;
    resolveTie(input: {
      cid: string;
      dvId: string;
      groupId?: string;
      order: string[];
      method: TieMethod;
      reason: string;
      expectedVersion: number;
    }): Promise<unknown>;
    clearTieDecision(input: {
      cid: string;
      dvId: string;
      groupId?: string;
      teamIds?: string[];
      reason: string;
      expectedVersion: number;
    }): Promise<unknown>;
  };
  summary: readonly SummaryEntry[];
  /** 注入賽程時只改本地積分，不重讀（避免蓋掉測試資料）。 */
  injected: boolean;
  now: number;
  onStandings: (docs: StandingDoc[]) => void;
  reload: () => Promise<void>;
}): JSX.Element {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [result, setResult] = useState<ExplainTieResult | null>(null);
  const [order, setOrder] = useState<string[]>([]);
  const [method, setMethod] = useState<TieMethod>('host');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [exists, setExists] = useState(false);
  const [clearReason, setClearReason] = useState('');
  const [decisionId, setDecisionId] = useState<string | null>(null);
  // 點了哪一隊的裁定標記：同組兩群都有裁定時，靠它認是哪一群
  const [decisionTeam, setDecisionTeam] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 送出中的是哪一顆（儲存裁定／撤銷裁定）：只讓那顆轉圈，busy 只負責停用
  const [acting, setActing] = useState<'save' | 'clear' | null>(null);

  const active = docs.find((doc) => doc.id === activeId) ?? null;
  const decision = docs.find((doc) => doc.id === decisionId) ?? null;

  function replaceDoc(next: StandingDoc): void {
    onStandings(docs.map((doc) => (doc.id === next.id ? next : doc)));
  }

  async function explain(doc: StandingDoc, teamId: string): Promise<void> {
    // Flash 初審 P2：查詢中不重複送出
    if (busy) return;
    const teamIds = samePointTeamIds(doc, teamId);
    if (teamIds.length < 2) return;
    setBusy(true);
    setMessage(null);
    setExists(false);
    setActiveId(doc.id);
    setDecisionId(null);
    setResult(null);
    const pending = pendingGroupIds(doc, teamId) ?? [];
    setOrder(pending);
    setReason('');
    // 換查另一群時方式回到主辦裁定，不沿用上一群選的抽籤。
    setMethod('host');
    try {
      const raw = await actions.explainTie({ cid, dvId: doc.divisionId, ...groupField(doc.groupId), teamIds });
      const parsed = explainTieFromRaw(raw);
      if (!parsed) {
        const text = reasonText(ct, 'UNKNOWN');
        toast.show({ message: text, tone: 'error' });
        setMessage(text);
        return;
      }
      setResult(parsed);
    } catch (err) {
      const info = errorOf(err);
      const text = reasonText(ct, info.reason, info.params);
      toast.show({ message: text, tone: 'error' });
      setMessage(text);
    } finally {
      setBusy(false);
    }
  }

  async function save(): Promise<void> {
    if (!active || busy) return;
    const problem = reasonProblem(reason);
    if (problem) {
      const params = problem === 'FIELD_LENGTH' ? { min: 1, max: 200 } : undefined;
      const text = reasonText(ct, problem, params);
      toast.show({ message: text, tone: 'error' });
      setMessage(text);
      return;
    }
    if (order.length < 2) {
      const text = reasonText(ct, 'TIE_NOT_PENDING');
      toast.show({ message: text, tone: 'error' });
      setMessage(text);
      return;
    }
    setBusy(true);
    setActing('save');
    setMessage(null);
    try {
      const text = reason.trim();
      await actions.resolveTie({
        cid,
        dvId: active.divisionId,
        ...groupField(active.groupId),
        order: [...order],
        method,
        reason: text,
        expectedVersion: active.version,
      });
      if (injected) replaceDoc(applyLocalRuling(active, order, method, text, now));
      else await reload();
      setActiveId(null);
      setResult(null);
      setExists(false);
    } catch (err) {
      const info = errorOf(err);
      if (info.reason === 'TIE_DECISION_EXISTS') {
        setExists(true);
        setMessage(ct('tieExistsHint'));
        toast.show({ message: ct('tieExistsHint'), tone: 'error' });
        return;
      }
      const text = reasonText(ct, info.reason, info.params);
      toast.show({ message: text, tone: 'error' });
      setMessage(text);
    } finally {
      setBusy(false);
      setActing(null);
    }
  }

  async function clearDecision(doc: StandingDoc, teamId: string | null = null): Promise<void> {
    if (busy) return;
    const problem = boundedReason(clearReason, 1, 200);
    if (problem) {
      const params = problem === 'FIELD_LENGTH' ? { min: 1, max: 200 } : undefined;
      const text = reasonText(ct, problem, params);
      toast.show({ message: text, tone: 'error' });
      setMessage(text);
      return;
    }
    // 只有一筆時不送：撤的就是那一筆
    const teamIds = doc.moreOverrides?.length ? overrideFor(doc, teamId)?.order : undefined;
    setBusy(true);
    setActing('clear');
    setMessage(null);
    try {
      await actions.clearTieDecision({
        cid,
        dvId: doc.divisionId,
        ...groupField(doc.groupId),
        ...(teamIds ? { teamIds } : {}),
        reason: clearReason.trim(),
        expectedVersion: doc.version,
      });
      if (injected) replaceDoc(applyLocalClear(doc, teamIds));
      else await reload();
      setDecisionId(null);
      setExists(false);
      setClearReason('');
    } catch (err) {
      const info = errorOf(err);
      const text = reasonText(ct, info.reason, info.params);
      toast.show({ message: text, tone: 'error' });
      setMessage(text);
    } finally {
      setBusy(false);
      setActing(null);
    }
  }

  return (
    <div class="cps-stack">
      <StandingsTable
        ct={ct}
        docs={docs}
        crests={crests}
        divisions={divisions}
        canExplain={canHost}
        onExplain={(doc, teamId) => { void explain(doc, teamId); }}
        onDecision={(doc, teamId) => {
          setDecisionId(doc.id);
          setDecisionTeam(teamId);
          setActiveId(null);
          setMessage(null);
          setClearReason('');
        }}
      />
      {message && active && !result ? <p class="cps-note cps-warn" role="alert">{message}</p> : null}
      {/* 新外觀卡 2-5：比較表與裁定表單接成一塊。錯誤句只在還沒有比較結果時出現，排在這一塊前面與原本的先後相同。 */}
      {active && (result || (canRule && order.length >= 2)) ? (
        <div class="cpm-tie">
          {result ? <CompareCard ct={ct} doc={active} result={result} summary={summary} /> : null}
          {canRule && order.length >= 2 ? (
            <RulingForm
              ct={ct}
              doc={active}
              order={order}
              method={method}
              reason={reason}
              message={exists ? ct('tieExistsHint') : message}
              busy={busy}
              saving={acting === 'save'}
              onMethod={setMethod}
              onOrder={setOrder}
              onReason={setReason}
              onSave={() => { void save(); }}
            />
          ) : null}
        </div>
      ) : null}
      {exists && active ? (
        <CpCard>
          <p class="cpm-hint">{ct('tieExistsHint')}</p>
          <div class="cps-sheet-body">
            <Textarea
              label={ct('clearReason')}
              required
              value={clearReason}
              maxLength={200}
              rows={2}
              variant="fixed"
              onValueChange={setClearReason}
            />
            <Button variant="secondary" disabled={busy} loading={acting === 'clear'} onClick={() => { void clearDecision(active); }}>{ct('clearRuling')}</Button>
          </div>
        </CpCard>
      ) : null}
      {decision ? (
        <DecisionCard
          ct={ct}
          override={overrideFor(decision, decisionTeam)}
          canHost={canRule}
          clearReason={clearReason}
          message={message}
          busy={busy}
          clearing={acting === 'clear'}
          onClearReason={setClearReason}
          onClear={() => { void clearDecision(decision, decisionTeam); }}
        />
      ) : null}
    </div>
  );
}
