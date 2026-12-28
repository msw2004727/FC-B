import '../components/roles-config.css';
import { useEffect, useState } from 'preact/hooks';
import { useGoBack } from '@/core/back-guard';
import { getLastKnownAuthUid } from '@/data/auth';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import { useViewer } from '@/features/profile/data/viewer';
import { useT } from '@/i18n/i18n';
import { PageSpinner } from '@/ui/PageSpinner';
import { loadGrants } from '../data/perm-api';
import type { CheckAction, OldRow } from '../data/perm-check';
import { PERM_ROWS, diffSize, fillCodes, grantOutcome, itemOf, roleName, roleOutcome, type PermRow } from '../data/perm-model';
import { CodeLines, Dialog, NoteDialog, Retry, type Note } from '../components/bits';
import { CheckTab, type CheckState, type Who } from '../components/CheckTab';
import { GrantsTab, useGrants } from '../components/GrantsTab';
import { LogTab } from '../components/LogTab';
import { ReviewDialog } from '../components/ReviewDialog';
import { PermDialog, RolesTab, type RoleMode } from '../components/RolesTab';
import { usePerm, type Conflict } from '../components/use-perm';

const TABS = [['role', '層級權限'], ['grant', '個別授權'], ['check', '檢查'], ['log', '紀錄']] as const;
type Tab = typeof TABS[number][0];

export default function RolesAdminPage() {
  const t = useT();
  const viewer = useViewer();
  const goBack = useGoBack('/');
  const [grantUid, setGrantUid] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('role');
  const waiting = !viewer.uid ? getLastKnownAuthUid() !== null : !isViewerPermissionsLoaded(viewer);
  const allowed = !!viewer.uid && viewer.role === 'super_admin';
  return <div class="legacy-ui rcf-page"><section class="page active" id="page-admin-roles" data-min-role="super_admin">
    <div class="page-header">
      <button type="button" class="back-btn" aria-label="返回" onClick={() => (tab === 'grant' && grantUid ? setGrantUid(null) : goBack())}>
        <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button><h2>{t('roles.title')}</h2>
    </div>
    <div class="rcf">{waiting ? <PageSpinner /> : !allowed ? <div role="alert">只有總管可以進入</div>
      : <Content key={viewer.uid!} uid={viewer.uid!} {...{ tab, setTab, grantUid, setGrantUid }} />}</div>
  </section></div>;
}

function Content({ uid, tab, setTab, grantUid, setGrantUid }: {
  uid: string; tab: Tab; setTab: (tab: Tab) => void; grantUid: string | null; setGrantUid: (uid: string | null) => void;
}) {
  const perm = usePerm(uid);
  const grants = useGrants(tab === 'grant');
  const [mode, setMode] = useState<RoleMode>('role');
  const [role, setRole] = useState('user');
  const [seg, setSeg] = useState<'sys' | 'who'>('sys');
  const [who, setWho] = useState<Who | null>(null);
  const [check, setCheck] = useState<CheckState>({ report: null, grants: [] });
  const [note, setNote] = useState<Note | null>(null);
  const [permRow, setPermRow] = useState<PermRow | null>(null);
  /** 檢查結果是那一刻的快照；改完就請使用者重新檢查。 */
  const stale = (): void => setCheck({ report: null, grants: [] });
  useEffect(stale, [perm.saves]);
  if (perm.failed && !perm.ready) return <Retry onRetry={perm.start} />;
  if (!perm.ready) return <PageSpinner />;

  const again = (message: string): void => { perm.setReview(null); stale(); void perm.refresh(message); };
  const fill = (target: string): void => {
    const view = perm.docsRef.current[target]!;
    const codes = fillCodes(target, view);
    const changes = [{ role: target, before: view, enable: codes, createMissing: true }];
    perm.setReview({
      verb: '補上', who: roleName(target), role: target, diff: { on: codes, off: [] }, count: perm.counts?.[target] ?? null,
      notes: [view.baseline ? '依照基本款' : '依照程式內建的預設'],
      send: input => perm.commit(changes, input, input.confirmed.map(code => ({ role: target, code }))),
      check: async () => roleOutcome(changes, (await perm.reload()).docs),
      onStale: again,
    });
  };
  const closeOld = (row: OldRow): void => {
    const grant = check.grants.find(item => item.uid === row.id);
    const before = perm.docsRef.current[row.id];
    const changes = before ? [{ role: row.id, before, disable: row.codes }] : null;
    const request = grant && { uid: row.id, before: grant, disable: row.codes };
    perm.setReview({
      verb: '關閉', who: `${row.name}的舊功能`, diff: { on: [], off: row.codes }, ...(row.target === 'role' ? { role: row.id, count: perm.counts?.[row.id] ?? null } : {}),
      send: async input => {
        if (changes) return perm.commit(changes, input, []);
        const item = await perm.commitGrant({ ...request!, requestId: input.requestId, confirmed: [], ...(input.reason ? { reason: input.reason } : {}) }, grant!);
        void grants.load();
        return item !== null;
      },
      check: async () => {
        if (changes) return roleOutcome(changes, (await perm.reload()).docs);
        const item = (await loadGrants(row.id)).items[0];
        if (!item) return 'other';
        const outcome = grantOutcome(request!, item);
        if (outcome === 'saved') { perm.tidyGrant(item, true); void grants.load(); }
        return outcome;
      },
      onStale: again,
    });
  };
  const act = (action: Exclude<CheckAction, { kind: 'note' }>): void => {
    if (action.kind === 'fill') fill(action.role);
    else if (action.kind === 'role') { setTab('role'); setMode('role'); setRole(action.role); }
    else if (action.kind === 'grant') { setTab('grant'); setGrantUid(action.uid); }
    else setPermRow(PERM_ROWS.find(row => row.item === itemOf(action.code)) ?? null);
  };
  return <>
    <div class="rcf-tabs" role="tablist">{TABS.map(([key, label]) => (
      <button key={key} type="button" role="tab" aria-selected={tab === key} class={tab === key ? 'on' : ''}
        onClick={() => { setTab(key); if (key === 'grant') setGrantUid(null); }}>{label}</button>
    ))}</div>
    {tab === 'role' && <RolesTab perm={perm} mode={mode} role={role} onMode={setMode} onRole={setRole} onFill={fill} onNote={setNote} />}
    {tab === 'grant' && <GrantsTab perm={perm} store={grants} uid={grantUid} onPick={setGrantUid} onNote={setNote}
      onWhy={grant => { setWho({ uid: grant.uid, name: grant.name || '會員', role: grant.role ?? 'user' }); setSeg('who'); setTab('check'); }} />}
    {tab === 'check' && <CheckTab perm={perm} seg={seg} onSeg={setSeg} who={who} onWho={setWho} state={check} onState={setCheck}
      onAction={act} onOld={closeOld} onNote={setNote} />}
    {tab === 'log' && <LogTab perm={perm} onNote={setNote} onGrantSaved={grants.put} />}
    {note && <NoteDialog note={note} onClose={() => setNote(null)} />}
    {permRow && <PermDialog perm={perm} row={permRow} onClose={() => setPermRow(null)} />}
    {perm.review && <ReviewDialog review={perm.review} onClose={() => perm.setReview(null)} />}
    {perm.conflict && <ConflictDialog conflict={perm.conflict} onClose={() => perm.setConflict(null)} />}
  </>;
}

/** 關掉視窗不會丟草稿：變更還留在畫面上。 */
function ConflictDialog({ conflict, onClose }: { conflict: Conflict; onClose: () => void }) {
  const { theirs, mine, theirNotes, mineNotes } = conflict;
  const notes = (list: string[]) => list.map(note => <div key={note} class="rcf-line"><span class="c">{note}</span></div>);
  return <Dialog title={`剛才有人改過「${conflict.who}」`} onClose={onClose} footer={<>
    <button type="button" class="outline-btn" onClick={conflict.onDrop}>放棄我的</button>
    <button type="button" class="primary-btn" onClick={conflict.onMerge}>合併後再看</button></>}>
    <div class="rcf-sec">別人的變更（已生效）</div>
    <CodeLines kind="on" codes={theirs.on} /><CodeLines kind="off" codes={theirs.off} />
    {notes(theirNotes)}
    {!diffSize(theirs) && !theirNotes.length && <p>基本款、期限或其他設定</p>}
    <div class="rcf-sec">你的變更（還沒存）</div>
    <CodeLines kind="on" codes={mine.on} /><CodeLines kind="off" codes={mine.off} />
    {notes(mineNotes)}
    {!diffSize(mine) && !mineNotes.length && <p>期限或暫停設定</p>}
  </Dialog>;
}
