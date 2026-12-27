// 個別授權：已授權名單、搜尋會員、常用組合、期限。
import { useEffect, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { toast } from '@/ui/Toast';
import { loadGrants, saveGrant, serverNow, type GrantsLoad } from '../data/perm-api';
import {
  GRANT_ITEMS, PACKS, applyDraft, canGrantTo, closeAll, diffDraft, diffSets, diffSize, expiryLabel, grantAll, grantOn, itemOf, nameOf, nearestExpiry,
  openAll, riskOf, roleName, rolesOn, toggleCode, type Diff, type GrantView, type PermItem,
} from '../data/perm-model';
import { Dialog, Loading, Retry, Row, Search, Tag, toggleIn, type Note } from './bits';
import { MemberSearch } from './MemberSearch';
import { PermList } from './PermList';
import { SaveBar } from './RolesTab';
import { isDirty, type GrantDraft, type Perm } from './use-perm';

const DAYS = [[null, '長期'], [1, '1 天'], [7, '7 天'], [30, '30 天']] as const;
const daysText = (days: GrantDraft['days']): string => DAYS.find(([value]) => value === days)![1];

export interface GrantStore { list: GrantsLoad | null; failed: boolean; load: () => Promise<void>; put: (item: GrantView) => void }
export function useGrants(active: boolean): GrantStore {
  const [list, setList] = useState<GrantsLoad | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async (): Promise<void> => {
    setFailed(false);
    try { setList(await loadGrants()); } catch { setFailed(true); }
  };
  useEffect(() => { if (active && !list && !failed) void load(); }, [active]);
  return {
    list, failed, load,
    put: item => setList(prev => prev && ({ ...prev, items: [...prev.items.filter(x => x.uid !== item.uid), item] })),
  };
}

export function GrantsTab({ perm, store, uid, onPick, onWhy, onNote }: {
  perm: Perm; store: GrantStore; uid: string | null; onPick: (uid: string | null) => void; onWhy: (grant: GrantView) => void; onNote: (note: Note) => void;
}) {
  if (uid) return <Editor key={uid} {...{ perm, store, uid, onWhy, onNote }} onBack={() => onPick(null)} />;
  const now = serverNow();
  const held = (store.list?.items ?? []).filter(item => item.codes?.length || Object.keys(item.expiry).length)
    .sort((a, b) => (nearestExpiry(a) ?? Infinity) - (nearestExpiry(b) ?? Infinity) || a.name.localeCompare(b.name, 'zh-Hant'));
  const unsaved = Object.entries(perm.grantDrafts).filter(([, item]) => isDirty(item));
  return <MemberSearch action="調整" onPick={user => onPick(user.uid)}>
    {unsaved.length > 0 && <div class="rcf-card"><h4>還沒儲存</h4>{unsaved.map(([key, item]) => (
      <Row key={key} title={item.name || '會員'}><button type="button" class="rcf-btn acc" onClick={() => onPick(key)}>繼續</button></Row>))}</div>}
    {store.failed ? <Retry onRetry={() => { void store.load(); }} /> : !store.list ? <Loading /> : <div class="rcf-card">
      <h4>{held.length ? `已授權 ${held.length}${store.list.more ? '+' : ''} 人` : '還沒有人有個別授權'}</h4>
      {held.map(item => {
        const until = nearestExpiry(item);
        return <Row key={item.uid} title={<>{item.name || '找不到的會員'}<Tag tone="gray">{item.role ? roleName(item.role) : '已不存在'}</Tag></>}
          detail={grantAll(item).map(nameOf).join('、') || '沒有項目'}>
          {!item.enabled ? <Tag tone="gray">已停用</Tag> : until !== undefined && <Tag tone="warn">{expiryLabel(until, now)}</Tag>}
          {canGrantTo(item.role) && !item.deleting && <button type="button" class="rcf-btn acc" onClick={() => onPick(item.uid)}>調整</button>}
        </Row>;
      })}
      {store.list.more && <div class="rcf-line"><span class="c">人數太多，沒有全部列出，請用搜尋</span></div>}
    </div>}
  </MemberSearch>;
}

function Editor({ perm, store, uid, onBack, onWhy, onNote }: {
  perm: Perm; store: GrantStore; uid: string; onBack: () => void; onWhy: (grant: GrantView) => void; onNote: (note: Note) => void;
}) {
  const [grant, setGrant] = useState<GrantView | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [pack, setPack] = useState<number | null>(null);
  const memo: GrantDraft = perm.grantDrafts[uid] ?? { name: grant?.name ?? '', draft: {}, days: null, renew: false };
  const edit = (patch: Partial<GrantDraft>): void => perm.setGrantDraft(uid, { ...memo, ...patch });

  const read = async (): Promise<GrantView | null> => {
    const item = (await loadGrants(uid)).items[0] ?? null;
    if (perm.alive.current && item) { setGrant(item); store.put(item); perm.tidyGrant(item); }
    return item;
  };
  const start = (): void => { setFailed(false); read().catch(() => setFailed(true)); };
  useEffect(() => {
    start();
    return pushOverlay(() => { onBack(); return true; });
  }, []);
  if (failed) return <Retry onRetry={start} />;
  if (!grant) return <Loading />;
  if (!canGrantTo(grant.role)) return <div class="rcf-card rcf-empty">{grant.role === 'super_admin' ? '總管固定擁有全部權限' : '這個帳號不能調整'}</div>;

  const now = serverNow();
  const saved = grantOn(grant);
  const owned = rolesOn(grant.role!, perm.docs[grant.role!]);
  const { draft, days } = memo;
  const on = applyDraft(saved, draft);
  const diff = diffDraft(saved, draft);
  const limited = GRANT_ITEMS.map(item => item.code).filter(code => saved.has(code) && on.has(code) && code in grant.expiry);
  const renew = memo.renew ? limited : [];
  const enabled = memo.setEnabled ?? grant.enabled;
  const changed = diffSize(diff) + renew.length + Number(enabled !== grant.enabled);

  const open = (items: readonly PermItem[]): void => {
    const next = openAll(saved, draft, items, owned);
    edit({ draft: next.draft });
    if (next.skipped) onNote({ title: `${next.skipped} 項高風險沒有一起開`, body: <p>需要的話請逐項打開，儲存前會再確認一次。</p> });
  };
  const review = (base: GrantView, change: { diff: Diff; renew: string[]; setEnabled?: boolean }, verb = '儲存'): void => {
    const turnedOn = change.setEnabled === true && !base.enabled;
    // 重新啟用時，原本就在名單裡的高風險也要再確認；後端用存著的名稱比對，舊名稱要一起送。
    const revived = turnedOn ? (base.codes ?? []).filter(code => riskOf(code) && !change.diff.off.includes(itemOf(code)!.code)) : [];
    perm.setReview({
      verb, who: base.name || '會員', diff: change.diff, renew: change.renew, alsoRisk: [...change.renew, ...revived.map(code => itemOf(code)!.code)],
      notes: change.setEnabled === undefined ? [] : [change.setEnabled ? '重新啟用這位會員的授權' : '停用這位會員的授權'],
      ...(change.diff.on.length || change.renew.length ? { days: daysText(days) } : {}),
      send: async input => {
        const next = await saveGrant({
          requestId: input.requestId, uid, before: base, enable: change.diff.on, disable: change.diff.off, confirmed: [...new Set([...input.confirmed, ...revived])],
          ...(change.renew.length ? { renew: change.renew } : {}), ...(change.diff.on.length || change.renew.length ? { days } : {}),
          ...(change.setEnabled === undefined ? {} : { setEnabled: change.setEnabled }), ...(input.reason ? { reason: input.reason } : {}),
        });
        perm.setGrantDraft(uid, null);
        if (next) { const item = { ...base, ...next }; setGrant(item); store.put(item); }
        else await read();
      },
      onStale: message => {
        perm.setReview(null);
        read().then(latest => {
          if (!latest) return;
          const fresh = grantOn(latest);
          const mine = verb === '儲存' ? diffDraft(fresh, draft) : { on: [], off: grantAll(latest) };
          if (!diffSize(mine) && !change.renew.length && change.setEnabled === undefined) { perm.setGrantDraft(uid, null); toast.show({ message, tone: 'info' }); return; }
          perm.setConflict({
            who: latest.name || '會員', theirs: diffSets(grantOn(base), fresh), mine,
            onDrop: () => { perm.setGrantDraft(uid, null); perm.setConflict(null); },
            onMerge: () => {
              perm.setConflict(null);
              const still = grantOn(latest);
              review(latest, {
                diff: mine, renew: change.renew.filter(code => still.has(code) && code in latest.expiry),
                ...(change.setEnabled !== undefined && change.setEnabled !== latest.enabled ? { setEnabled: change.setEnabled } : {}),
              }, verb);
            },
          });
        }, () => toast.show({ message: '讀取失敗，請再試一次', tone: 'error' }));
      },
    });
  };
  return <>
    <div class="rcf-who"><span class="av" aria-hidden="true">{(grant.name || '？').slice(0, 1)}</span>
      <div class="t"><b>{grant.name || '會員'}</b><small>{roleName(grant.role)}</small></div>
      <button type="button" class="rcf-btn" disabled={!grantAll(grant).length} onClick={() => review(grant, { diff: { on: [], off: grantAll(grant) }, renew: [] }, '收回')}>全部收回</button>
      <button type="button" class="rcf-btn acc" onClick={() => onWhy(grant)}>查權限</button></div>
    {grant.deleting && <div class="rcf-card rcf-empty">這位會員正在刪除帳號，不能調整</div>}
    {!grant.enabled && <label class="rcf-card rcf-pick"><input type="checkbox" checked={enabled} onChange={() => edit({ setEnabled: enabled ? undefined : true })} />
      <span>授權目前停用，勾選後重新啟用</span></label>}
    <div class="rcf-card">
      <h4>常用組合</h4><div class="rcf-chips">{PACKS.map((item, index) => <button key={item.name} type="button" class="rcf-chip" onClick={() => setPack(index)}>{item.name}</button>)}</div>
      <h4 class="next">期限</h4><div class="rcf-chips">{DAYS.map(([value, label]) => <button key={label} type="button" class={`rcf-chip${days === value ? ' on' : ''}`}
        aria-pressed={days === value} onClick={() => edit({ days: value })}>{label}</button>)}</div>
      {limited.length > 0 && <label class="rcf-pick rcf-gap"><input type="checkbox" checked={memo.renew} onChange={() => edit({ renew: !memo.renew })} />
        <span>現有限時的 {limited.length} 項也改用這個期限</span></label>}
    </div>
    <Search label="搜尋權限" value={query} onInput={setQuery} />
    <PermList items={GRANT_ITEMS} on={on} saved={saved} owned={owned} query={query} now={now} locked={grant.deleting}
      tagOf={code => (saved.has(code) ? expiryLabel(grant.expiry[code], now) : null)}
      onToggle={code => edit({ draft: toggleCode(saved, draft, code, owned) })} onOpen={open} onClose={items => edit({ draft: closeAll(saved, draft, items) })} onInfo={onNote} />
    {!grant.deleting && <SaveBar changed={changed} onCancel={() => perm.setGrantDraft(uid, null)}
      onReview={() => review(grant, { diff, renew, ...(enabled === grant.enabled ? {} : { setEnabled: enabled }) })} />}
    {pack !== null && <PackDialog pack={PACKS[pack]!} skip={new Set([...owned, ...on])} onClose={() => setPack(null)}
      onUse={codes => { edit({ draft: codes.reduce((d, code) => (applyDraft(saved, d).has(code) ? d : toggleCode(saved, d, code, owned)), draft) }); setPack(null); }} />}
  </>;
}

function PackDialog({ pack, skip, onUse, onClose }: { pack: typeof PACKS[number]; skip: ReadonlySet<string>; onUse: (codes: string[]) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(pack.codes.filter(code => !riskOf(code) && !skip.has(code))));
  return <Dialog title={pack.name} onClose={onClose} footer={<>
    <button type="button" class="outline-btn" onClick={onClose}>取消</button>
    <button type="button" class="primary-btn" disabled={!picked.size} onClick={() => onUse([...picked])}>加入變更</button></>}>
    {pack.codes.map(code => <label key={code} class="rcf-pick">
      <input type="checkbox" checked={picked.has(code) || skip.has(code)} disabled={skip.has(code)} onChange={() => setPicked(prev => toggleIn(prev, code))} />
      <span>{nameOf(code)}</span><span class="sp" />{skip.has(code) ? <Tag tone="gray">已經有</Tag> : riskOf(code) && <Tag tone="risk">高風險</Tag>}</label>)}
  </Dialog>;
}
