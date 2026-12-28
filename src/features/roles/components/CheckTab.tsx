// 檢查：系統檢查與查權限。
import { useEffect, useRef, useState } from 'preact/hooks';
import { readAppVersion } from '@/core/app-meta';
import { countCustomRoles, loadDuties, loadGrants, loadLog, serverNow, type Duties } from '../data/perm-api';
import { explain, oldDetail, runChecks, type CheckAction, type CheckReport, type CheckRow, type OldRow } from '../data/perm-check';
import { ROLES, grantAll, roleName, type GrantView } from '../data/perm-model';
import { CodeLines, Loading, Retry, Row, Seg, type Note } from './bits';
import { MemberSearch } from './MemberSearch';
import type { Perm } from './use-perm';

export interface Who { uid?: string; name: string; role: string }
export interface CheckState { report: CheckReport | null; grants: GrantView[] }
const LABELS: Record<Exclude<CheckAction['kind'], 'note'>, string> = { fill: '查看並補上', role: '去調整', grant: '去調整', perm: '去設定' };

export function CheckTab({ perm, seg, onSeg, who, onWho, state, onState, onAction, onOld, onNote }: {
  perm: Perm; seg: 'sys' | 'who'; onSeg: (seg: 'sys' | 'who') => void; who: Who | null; onWho: (who: Who | null) => void;
  state: CheckState; onState: (state: CheckState) => void;
  onAction: (action: Exclude<CheckAction, { kind: 'note' }>) => void; onOld: (row: OldRow) => void; onNote: (note: Note) => void;
}) {
  return <>
    <Seg items={[['sys', '系統檢查'], ['who', '查權限']] as const} value={seg} onPick={onSeg} />
    {seg === 'sys' ? <System {...{ perm, state, onState, onAction, onOld, onNote }} />
      : who ? <WhoView key={who.uid ?? who.role} perm={perm} who={who} onBack={() => onWho(null)} />
      : <MemberSearch action="查看" anyone onPick={user => onWho({ uid: user.uid, name: user.name || '未命名', role: user.role || 'user' })}>
        <div class="rcf-card"><h4>或直接看層級</h4><div class="rcf-chips">{ROLES.map(r => (
          <button key={r.key} type="button" class="rcf-chip" onClick={() => onWho({ name: r.label, role: r.key })}><i style={{ background: r.color }} />{r.label}</button>
        ))}</div></div>
      </MemberSearch>}
  </>;
}

const lines = (detail: string | string[]) => (Array.isArray(detail) ? detail.map(line => <span key={line}>{line}</span>) : detail);

function System({ perm, state, onState, onAction, onOld, onNote }: {
  perm: Perm; state: CheckState; onState: (state: CheckState) => void;
  onAction: (action: Exclude<CheckAction, { kind: 'note' }>) => void; onOld: (row: OldRow) => void; onNote: (note: Note) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (): Promise<void> => {
    setBusy(true); setFailed(false);
    try {
      const [roles, grants, log, customRoles] = await Promise.all([perm.reload(), loadGrants(), loadLog(), countCustomRoles()]);
      onState({
        grants: grants.items,
        report: runChecks({
          docs: roles.docs, strangers: roles.strangers, customRoles, grants: grants.items, grantsMore: grants.more, catalog: grants.catalog,
          log: log.entries, now: serverNow(), version: readAppVersion(),
        }),
      });
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  const act = (row: CheckRow) => {
    const { action } = row;
    if (!action) return null;
    if (action.kind !== 'note') return <button type="button" class="rcf-btn acc" onClick={() => onAction(action)}>{LABELS[action.kind]}</button>;
    return <button type="button" class="rcf-btn" onClick={() => onNote({
      title: action.title, body: <>{action.codes && <CodeLines kind={action.text ? 'wa' : 'off'} codes={action.codes} />}{action.text && <p>{action.text}</p>}</>,
    })}>說明</button>;
  };
  const card = (title: string, rows: CheckRow[]) => rows.length > 0 && <div class="rcf-card"><h4>{title}</h4>
    {rows.map(row => <Row key={row.title + row.detail} mark={row.level} title={row.title} detail={lines(row.detail)}>{act(row)}</Row>)}</div>;
  const report = state.report;
  if (busy) return <Loading />;
  if (failed) return <Retry onRetry={() => { void run(); }} />;
  if (!report) return <div class="rcf-card rcf-empty"><button type="button" class="primary-btn" onClick={() => { void run(); }}>開始檢查</button></div>;
  return <>
    <div class="rcf-stat" role="status">
      <div class="bad"><b>{report.bad.length}</b><span>要處理</span></div>
      <div class="wa"><b>{report.warn.length + report.old.length}</b><span>提醒</span></div>
      <div class="on"><b>{report.ok.length}</b><span>正常</span></div>
    </div>
    {card('要處理', report.bad)}
    {report.old.length > 0 && <div class="rcf-card"><h4>舊功能還開著</h4>{report.old.map(row => (
      <Row key={row.target + row.id} mark="wa" title={row.name} detail={lines(oldDetail(row.codes))}>
        <button type="button" class="rcf-btn acc" onClick={() => onOld(row)}>查看並關閉</button></Row>))}</div>}
    {card('檢查範圍', report.ok)}
    {card('提醒', report.warn)}
    <button type="button" class="outline-btn" onClick={() => { void run(); }}>重新檢查</button>
  </>;
}

function WhoView({ perm, who, onBack }: { perm: Perm; who: Who; onBack: () => void }) {
  const [data, setData] = useState<{ grant: GrantView | null; duties: Duties | null } | null>(who.uid ? null : { grant: null, duties: null });
  const [failed, setFailed] = useState(false);
  const [side, setSide] = useState<'can' | 'cannot'>('can');
  const alive = useRef(true);
  const read = async (): Promise<void> => {
    if (!who.uid) return;
    setFailed(false);
    try {
      const [grants, duties] = await Promise.all([loadGrants(who.uid), loadDuties(who.uid)]);
      if (alive.current) setData({ grant: grants.items[0] ?? null, duties });
    } catch { if (alive.current) setFailed(true); }
  };
  useEffect(() => { void read(); return () => { alive.current = false; }; }, []);
  const role = data?.grant?.role ?? who.role;
  const report = data && explain(role, perm.docs, data.grant, data.duties, serverNow());
  const count = data?.grant ? grantAll(data.grant).length : 0;
  return <>
    <div class="rcf-who"><span class="av" aria-hidden="true">{who.name.slice(0, 1)}</span>
      <div class="t"><b>{who.name}</b><small>{[who.uid ? roleName(role) : '層級', count ? `個別授權 ${count} 項` : ''].filter(Boolean).join('・')}</small></div>
      <button type="button" class="rcf-btn" onClick={onBack}>換人</button></div>
    {failed ? <Retry onRetry={() => { void read(); }} /> : !report ? <Loading /> : <>
      <Seg items={[['can', '可以做'], ['cannot', '不能做']] as const} value={side} onPick={setSide} />
      {report[side].length === 0 && <div class="rcf-card rcf-empty">{side === 'can' ? '沒有任何管理權限' : '全部都可以做'}</div>}
      <div class="rcf-cats">{report[side].map(group => <div key={group.title} class="rcf-card rcf-cat"><h4>{group.title}</h4>
        {group.rows.map(row => <Row key={row.name} mark={side === 'can' ? 'on' : 'off'} title={row.name} detail={row.why} />)}</div>)}</div>
      {side === 'can' && data?.duties?.more && <div class="rcf-line"><span class="c">俱樂部或活動太多，沒有全部列出</span></div>}
    </>}
  </>;
}
