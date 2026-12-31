// 紀錄：誰在什麼時候改了什麼；可以回到某次變更之前。
import { useEffect, useState } from 'preact/hooks';
import { loadGrants, loadLog, loadUserName, serverNow, type LogCursor, type LogEntry } from '../data/perm-api';
import { entryDiff, entryText, planRestoreGrant, planRestoreRole, type Restore } from '../data/perm-check';
import { applyDraft, backstageNotes, canGrantTo, diffSize, grantOutcome, itemOf, reviveView, roleName, roleOutcome, rolesOn, type GrantView } from '../data/perm-model';
import { toast } from '@/ui/Toast';
import { CodeLines, Empty, Loading, Retry, type Note } from './bits';
import type { Perm } from './use-perm';

const when = (at: number): string => (at ? new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(at) : '剛剛');
const targetName = (entry: LogEntry): string => (entry.kind === 'role' ? roleName(entry.target) : `${entry.name || '會員'}（個別授權）`);
const batchSize = (entry: LogEntry): number => (Array.isArray(entry.data.batchRoles) ? entry.data.batchRoles.length : 1);
/** 期限到了自動收回、只改期限、補上資料，這三種不能還原。 */
const canRestore = (entry: LogEntry): boolean => {
  if (entry.kind === 'role') return (entry.data.before as { codes?: unknown } | undefined)?.codes !== null;
  return entry.data.action !== 'expire' && (diffSize(entryDiff(entry)) > 0 || (typeof entry.data.previousEnabled === 'boolean' && entry.data.previousEnabled !== entry.data.enabled));
};

export function LogTab({ perm, onNote, onGrantSaved }: { perm: Perm; onNote: (note: Note) => void; onGrantSaved: (item: GrantView) => void }) {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [next, setNext] = useState<LogCursor | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});

  const read = async (cursor?: LogCursor): Promise<void> => {
    setBusy(true); setFailed(false);
    try {
      const page = await loadLog(cursor);
      if (!perm.alive.current) return;
      const known = new Map((cursor ? entries ?? [] : []).map(entry => [`${entry.target}/${entry.id}`, entry]));
      page.entries.forEach(entry => known.set(`${entry.target}/${entry.id}`, entry));
      const all = [...known.values()].sort((a, b) => (b.at || Infinity) - (a.at || Infinity));
      setEntries(all); setNext(page.next);
      const actors = [...new Set(all.map(entry => entry.actorUid).filter(uid => uid && uid !== 'system'))];
      const pairs = await Promise.all(actors.map(async uid => [uid, await loadUserName(uid).catch(() => '')] as const));
      if (perm.alive.current) setNames(Object.fromEntries(pairs));
    } catch { if (perm.alive.current) setFailed(true); } finally { if (perm.alive.current) setBusy(false); }
  };
  useEffect(() => { void read(); }, []);

  const actor = (entry: LogEntry): string => (entry.data.action === 'expire' ? '系統' : names[entry.actorUid] || '總管');
  const nothing = (plan: Restore | null): plan is null => {
    if (plan && (diffSize(plan.diff) || plan.baseline || plan.setEnabled !== undefined)) return false;
    toast.show({ message: plan?.notes[0] ?? '現在就是那時候的內容', tone: 'info' });
    return true;
  };
  const again = (message: string): void => { perm.setReview(null); void perm.refresh(message); };

  const restoreRole = (entry: LogEntry): void => {
    const role = entry.target;
    const view = perm.docsRef.current[role];
    if (!view) return;
    const plan = planRestoreRole(entry, view);
    if (nothing(plan)) return;
    const changes = [{ role, before: view, enable: plan.diff.on, disable: plan.diff.off, ...(plan.baseline ? { restoreBaseline: true } : {}) }];
    perm.setReview({
      verb: '還原', who: roleName(role), role, diff: plan.diff, count: perm.counts?.[role] ?? null, notes: plan.notes,
      limitNotes: backstageNotes([{
        role, off: plan.diff.off,
        after: applyDraft(rolesOn(role, view), Object.fromEntries([...plan.diff.on.map(code => [code, true]), ...plan.diff.off.map(code => [code, false])])),
      }]),
      send: async input => {
        const fresh = await perm.commit(changes, input, input.confirmed.map(code => ({ role, code })), entry.id);
        void read();
        return fresh;
      },
      check: async () => {
        const outcome = roleOutcome(changes, (await perm.reload()).docs);
        if (outcome === 'saved') void read();
        return outcome;
      },
      onStale: again,
    });
  };
  const restoreGrant = async (entry: LogEntry): Promise<void> => {
    let grant: GrantView | undefined;
    try { grant = (await loadGrants(entry.target)).items[0]; } catch { toast.show({ message: '讀取失敗，請再試一次', tone: 'error' }); return; }
    if (!grant || !canGrantTo(grant.role) || (grant.deleting && !grant.canClose)) { toast.show({ message: '這個帳號不能調整', tone: 'info' }); return; }
    const plan = planRestoreGrant(entry, grant, serverNow());
    if (nothing(plan)) return;
    if (grant.deleting && (plan.diff.on.length || plan.setEnabled === true)) {
      toast.show({ message: '申請刪除帳號中，只能收回', tone: 'info' });
      return;
    }
    if (plan.diff.on.length && !grant.enabled && plan.setEnabled !== true) {
      toast.show({ message: '授權已暫停，請先恢復', tone: 'info' });
      return;
    }
    const base = grant;
    const revive = plan.setEnabled === true ? reviveView(base, serverNow(), plan.diff.off) : null;
    const request = {
      uid: base.uid, before: base, enable: plan.diff.on, disable: plan.diff.off, restoredFrom: entry.id,
      ...(plan.setEnabled === undefined ? {} : { setEnabled: plan.setEnabled }),
    };
    perm.setReview({
      verb: '還原', who: base.name || '會員', diff: plan.diff, alsoRisk: (revive?.risky ?? []).map(code => itemOf(code)!.code),
      ...(revive ? { revive } : {}),
      notes: [...plan.notes, ...(plan.setEnabled === undefined ? [] : [plan.setEnabled ? '會恢復授權' : '會暫停授權'])],
      send: async input => {
        const item = await perm.commitGrant({
          ...request, requestId: input.requestId, confirmed: [...new Set([...input.confirmed, ...(revive?.risky ?? [])])],
          ...(input.reason ? { reason: input.reason } : {}),
        }, base);
        if (item) onGrantSaved(item);
        void read();
        return item !== null;
      },
      check: async () => {
        const item = (await loadGrants(base.uid)).items[0];
        if (!item) return 'other';
        const outcome = grantOutcome(request, item);
        if (outcome === 'saved') { perm.tidyGrant(item, true); onGrantSaved(item); void read(); }
        return outcome;
      },
      onStale: again,
    });
  };
  const detail = (entry: LogEntry): void => {
    const { on, off } = entryDiff(entry);
    onNote({ title: targetName(entry), body: <>
      <p class="rcf-sub">{actor(entry)}　{when(entry.at)}</p>
      {on.length > 0 && <><div class="rcf-sec">開啟 {on.length} 項</div><CodeLines kind="on" codes={on} /></>}
      {off.length > 0 && <><div class="rcf-sec">關閉 {off.length} 項</div><CodeLines kind="off" codes={off} /></>}
      {!on.length && !off.length && <p>{entryText(entry)}</p>}
      {entry.reason && <><div class="rcf-sec">原因</div><p>{entry.reason}</p></>}
    </> });
  };
  if (!entries) return failed ? <Retry onRetry={() => { void read(); }} /> : <Loading />;
  if (!entries.length && !next) return <Empty>還沒有紀錄</Empty>;
  return <div class="rcf-card">
    {entries.map(entry => <div key={`${entry.target}/${entry.id}`} class="rcf-row">
      <button type="button" class="t" onClick={() => detail(entry)}><b>{targetName(entry)}</b><small>{entryText(entry)}</small>
        <small>{actor(entry)}　{when(entry.at)}{batchSize(entry) > 1 ? `　同一批，共 ${batchSize(entry)} 個層級` : entry.reason ? `　${entry.reason}` : ''}</small></button>
      {canRestore(entry) && <button type="button" class="rcf-btn acc" aria-label={`還原${targetName(entry)}`}
        onClick={() => { if (entry.kind === 'role') restoreRole(entry); else void restoreGrant(entry); }}>還原</button>}
    </div>)}
    {failed && <div class="rcf-line"><span class="c">讀取失敗，請再試一次</span></div>}
    {next && <button type="button" class="rcf-btn rcf-more" disabled={busy} onClick={() => { void read(next); }}>{busy ? '載入中…' : '看更早的'}</button>}
  </div>;
}
