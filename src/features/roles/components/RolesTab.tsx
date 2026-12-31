// 層級權限：依層級、依權限、比較。
import { useState } from 'preact/hooks';
import { toast } from '@/ui/Toast';
import { MEMBER_SEARCH_CODE, USER_MEMBER_SEARCH_CODE } from '@/features/profile/data/member-search-scope';
import { newRequestId, serverNow } from '../data/perm-api';
import {
  CATEGORIES, PERM_ROWS, ROLES, applyDraft, baselineOn, closeAll, codeFor, diffDraft, diffSets, diffSize, isFixedFor, itemOf, itemsOf, matches, nameOf,
  openAll, orphans, roleName, roleOutcome, rolesOn, tidyDraft, toggleCode, type PermItem, type PermRow,
} from '../data/perm-model';
import type { PermissionRoleChange } from '@/data/contract/callables';
import { CodeLines, Dialog, Empty, Go, LimitNotes, Line, Mark, RiskBox, Search, Seg, Switch, Tag, toggleIn, type Note } from './bits';
import { PermList } from './PermList';
import type { Perm } from './use-perm';
import { SaveButtons, UnsureBox, savedToast, useSave } from './use-save';

export type RoleMode = 'role' | 'perm' | 'cmp';
const ONLY_USER = '教練以上由其他權限決定';
/** 有任一項的層級在後台會用到找人。 */
const BACKSTAGE_CODES = [
  'admin.users.entry', 'admin.messages.compose', 'admin.messages.entry', 'team.manage_all',
  'admin.repair.event_blocklist', 'admin.inactive.entry',
];
const isMemberSearchCode = (code: string): boolean => code === USER_MEMBER_SEARCH_CODE || code === MEMBER_SEARCH_CODE;

/** 這次關掉「搜尋所有會員」、且關掉後仍有後台權限的層級，各列一句。 */
const backstageNotes = (changes: readonly { role: string; off: readonly string[]; after: ReadonlySet<string> }[]): string[] =>
  changes.filter(change => change.off.some(isMemberSearchCode) && BACKSTAGE_CODES.some(code => change.after.has(code)))
    .map(change => `${roleName(change.role)}在後台也會找不到非好友的會員，包括用戶管理、站內信和黑名單。`);

export function RolesTab({ perm, mode, role, onMode, onRole, onFill, onNote }: {
  perm: Perm; mode: RoleMode; role: string; onMode: (mode: RoleMode) => void; onRole: (role: string) => void;
  onFill: (role: string) => void; onNote: (note: Note) => void;
}) {
  return <>
    <Seg items={[['role', '依層級'], ['perm', '依權限'], ['cmp', '比較']] as const} value={mode} onPick={onMode} />
    {mode === 'role' ? <ByRole key={role} {...{ perm, role, onRole, onFill, onNote }} /> : mode === 'perm' ? <ByPerm perm={perm} /> : <Compare perm={perm} />}
  </>;
}

/** 送出某層級的草稿；別人先改過時重讀，列出雙方變更再決定。 */
function reviewRole(perm: Perm, role: string, baseline: boolean, reason = ''): void {
  const before = perm.docsRef.current[role]!;
  const saved = rolesOn(role, before);
  const draft = perm.drafts[role] ?? {};
  const diff = diffDraft(saved, draft);
  const changes = (saveBaseline: boolean): PermissionRoleChange[] =>
    [{ role, before, enable: diff.on, disable: diff.off, ...(saveBaseline ? { saveBaseline } : {}) }];
  perm.setReview({
    verb: '儲存', who: roleName(role), role, diff, baseline, reason, count: perm.counts?.[role] ?? null, after: applyDraft(saved, draft),
    limitNotes: backstageNotes([{ role, off: diff.off, after: applyDraft(saved, draft) }]),
    send: input => perm.commit(changes(input.saveBaseline), input, input.confirmed.map(code => ({ role, code }))),
    check: async input => roleOutcome(changes(input.saveBaseline), (await perm.reload()).docs),
    onStale: (message, input) => {
      perm.setReview(null);
      perm.reload().then(({ docs }) => {
        const view = docs[role]!;
        const latest = rolesOn(role, view);
        const mine = diffDraft(latest, draft);
        const base = baselineOn(role, view);
        // 基本款還和內容不同，才算還有事要做。
        const toBase = input.saveBaseline && (!base || diffSize(diffSets(base, latest)) > 0);
        if (!diffSize(mine) && !toBase) { perm.setDraft(role, {}); toast.show({ message, tone: 'info' }); return; }
        const old = baselineOn(role, before);
        perm.setConflict({
          who: roleName(role), theirs: diffSets(saved, latest), mine,
          theirNotes: !!old !== !!base || (old && base && diffSize(diffSets(old, base))) ? ['更新基本款'] : [],
          mineNotes: toBase ? ['同時存成基本款'] : [],
          onDrop: () => { perm.setDraft(role, {}); perm.setConflict(null); },
          onMerge: () => { perm.setConflict(null); reviewRole(perm, role, input.saveBaseline, input.reason); },
        });
      }, () => toast.show({ message: '讀取失敗，請再試一次', tone: 'error' }));
    },
  });
}

function ByRole({ perm, role, onRole, onFill, onNote }: {
  perm: Perm; role: string; onRole: (role: string) => void; onFill: (role: string) => void; onNote: (note: Note) => void;
}) {
  const [query, setQuery] = useState('');
  const [askBase, setAskBase] = useState(false);
  const items = itemsOf(role);
  const view = perm.docs[role];
  const saved = rolesOn(role, view);
  const draft = perm.drafts[role] ?? {};
  const on = perm.effective(role);
  const changed = diffSize(perm.pending(role));
  const missing = role !== 'super_admin' && view?.codes === null;
  const locked = role === 'super_admin' || missing;
  const base = view ? baselineOn(role, view) : null;
  const toBase = base && diffSets(on, base);
  const baseDiff = toBase ? diffSize(toBase) : 0;
  const plain = !locked && !query.trim();

  const open = (rows: readonly PermItem[]): void => {
    const next = openAll(saved, draft, rows);
    perm.setDraft(role, next.draft);
    if (next.skipped) onNote({ title: `${next.skipped} 項高風險沒有一起開`, body: <p>需要的話請逐項打開，儲存前會再確認一次。</p> });
  };
  const close = (rows: readonly PermItem[]): void => {
    perm.setDraft(role, closeAll(saved, draft, rows));
    const fixed = rows.filter(item => isFixedFor(item.code, role) && on.has(item.code)).map(item => item.code);
    if (fixed.length) onNote({ title: `${fixed.length} 項關了仍可用`, body: <><CodeLines kind="wa" codes={fixed} /><p>關掉只會藏起按鈕，並沒有收回權限。</p></> });
  };
  return <>
    <div class="rcf-roles">{ROLES.map(item => (
      <button key={item.key} type="button" class={`rcf-chip${item.key === role ? ' on' : ''}`} aria-pressed={item.key === role} onClick={() => onRole(item.key)}>
        <i style={{ background: item.color }} />{item.label}
        {diffSize(perm.pending(item.key)) > 0 && <em>未存</em>}
      </button>
    ))}</div>
    <div>
      <div class="rcf-bar"><b>{roleName(role)}</b><span class="n">已開 {items.filter(item => on.has(item.code)).length} / {items.length}</span>
        {role === 'super_admin' && <Tag tone="gray">固定全部擁有</Tag>}
        {plain && <><button type="button" class="rcf-btn acc" onClick={() => open(items)}>全部開啟</button>
          <button type="button" class="rcf-btn" onClick={() => close(items)}>全部關閉</button></>}
      </div>
      {missing && <div class="rcf-card rcf-empty" role="alert">這個層級缺少權限資料
        <button type="button" class="rcf-btn acc" onClick={() => onFill(role)}>查看並補上</button></div>}
      {plain && <div class="rcf-bar">
        <span class="n">{!base ? '還沒有基本款' : baseDiff ? `與基本款差 ${baseDiff} 項` : '和基本款相同'}</span>
        <button type="button" class="rcf-btn" disabled={!baseDiff}
          onClick={() => perm.setDraft(role, tidyDraft(saved, Object.fromEntries(items.map(item => [item.code, base!.has(item.code)]))))}>套用基本款</button>
        <button type="button" class="rcf-btn acc" disabled={!!base && !baseDiff}
          onClick={() => (changed ? reviewRole(perm, role, true) : setAskBase(true))}>存成基本款</button>
      </div>}
      <Search label="搜尋權限" value={query} onInput={setQuery} />
      {role === 'user' && <div class="rcf-bar"><Tag tone="ok">只限自己主辦或受託的活動</Tag></div>}
      <PermList items={items} on={on} saved={saved} query={query} now={serverNow()} role={role} locked={locked}
        onToggle={code => perm.setDraft(role, toggleCode(saved, draft, code))} onOpen={open} onClose={close} onInfo={onNote} />
      {!locked && <SaveBar changed={changed} onCancel={() => perm.setDraft(role, {})} onReview={() => reviewRole(perm, role, false)} />}
    </div>
    {askBase && <BaselineDialog perm={perm} role={role} onClose={() => setAskBase(false)} />}
  </>;
}

export function SaveBar({ changed, onCancel, onReview }: { changed: number; onCancel: () => void; onReview: () => void }) {
  return <div class="rcf-save">{changed
    ? <><b aria-live="polite">{changed} 項變更</b><button type="button" class="outline-btn" onClick={onCancel}>取消</button>
      <button type="button" class="primary-btn" onClick={onReview}>查看並儲存</button></>
    : <><b class="q">沒有變更</b><button type="button" class="primary-btn" disabled>儲存</button></>}</div>;
}

/** 只更新基本款，不改任何人的權限。 */
function BaselineDialog({ perm, role, onClose }: { perm: Perm; role: string; onClose: () => void }) {
  const save = useSave();
  const [request] = useState(newRequestId);
  const [view] = useState(() => perm.docs[role]!);
  const diff = diffSets(baselineOn(role, view) ?? new Set(), rolesOn(role, view));
  const changes = [{ role, before: view, saveBaseline: true }];
  const submit = (): void => {
    void save.run({
      send: () => perm.commit(changes, { requestId: request, reason: '' }, []),
      check: async () => roleOutcome(changes, (await perm.reload()).docs),
      onSaved: fresh => { savedToast(fresh, '已存成基本款'); onClose(); },
      onStale: () => { onClose(); void perm.refresh('剛才有人改過，已更新，請再看一次'); },
    });
  };
  return <Dialog title={`更新「${roleName(role)}」基本款`} busy={save.busy} onClose={onClose}
    footer={<SaveButtons save={save} label="存成基本款" ready onSave={submit} onClose={onClose} />}>
    {save.unsure && <UnsureBox />}
    <p class="rcf-sub">只更新基本款，不會改任何人的權限</p>
    {diff.on.length > 0 && <><div class="rcf-sec">加入 {diff.on.length} 項</div><CodeLines kind="on" codes={diff.on} /></>}
    {diff.off.length > 0 && <><div class="rcf-sec">移除 {diff.off.length} 項</div><CodeLines kind="off" codes={diff.off} /></>}
  </Dialog>;
}

const stateOf = (perm: Pick<Perm, 'docs'>, row: PermRow, role: string): boolean | null => {
  const code = codeFor(row, role);
  return code === null ? null : rolesOn(role, perm.docs[role]).has(code);
};
const UserOnly = ({ rows, children }: { rows: readonly PermRow[]; children: (row: PermRow) => preact.JSX.Element }) => (rows.length
  ? <section class="rcf-cat"><div class="rcf-cat-h"><b>一般用戶專用</b><span class="n">{ONLY_USER}</span></div>{rows.map(children)}</section> : null);

function ByPerm({ perm }: { perm: Perm }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<PermRow | null>(null);
  const hits = PERM_ROWS.filter(row => matches(row.item, query));
  const groups = CATEGORIES.map(c => ({ c, rows: hits.filter(row => !row.only && row.item.category === c.id) })).filter(g => g.rows.length);
  return <>
    <Search label="搜尋權限" value={query} onInput={setQuery} />
    {!hits.length && <Empty>找不到符合的權限</Empty>}
    <div class="rcf-cats">
      {groups.map(({ c, rows }) => <section key={c.id} class="rcf-cat">
        <div class="rcf-cat-h"><b>{c.name}</b></div>
        {rows.map(row => <button key={row.item.code} type="button" class="rcf-it" onClick={() => setOpen(row)}>
          <span class="l">{row.item.name}</span><span class="sp" />{row.item.risk && <Tag tone="risk">高風險</Tag>}
          <span class="c">{ROLES.filter(r => stateOf(perm, row, r.key)).length} 個層級</span>
          <Go />
        </button>)}
      </section>)}
      <UserOnly rows={hits.filter(row => row.only)}>{row => <button key={row.item.code} type="button" class="rcf-it" onClick={() => setOpen(row)}>
        <span class="l">{row.item.name}</span><span class="sp" /><span class="c">{stateOf(perm, row, 'user') ? '開' : '關'}</span><Go /></button>}</UserOnly>
    </div>
    {open && <PermDialog perm={perm} row={open} onClose={() => setOpen(null)} />}
  </>;
}

/** 一個權限一次改多個層級；同一筆交易，不會只存一半。 */
export function PermDialog({ perm, row, onClose }: { perm: Perm; row: PermRow; onClose: () => void }) {
  const { item } = row;
  // 打開時看到的內容固定住，送出時用它比對；別人先改過才換成最新。
  const [docs, setDocs] = useState(perm.docs);
  const was = new Set(ROLES.filter(r => stateOf({ docs }, row, r.key)).map(r => r.key));
  const [want, setWant] = useState<Record<string, boolean>>({});
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [theirs, setTheirs] = useState<{ role: string; on: boolean; code: string }[] | null>(null);
  const save = useSave();
  const { busy, unsure } = save;
  const [request, setRequest] = useState(newRequestId);
  const isOn = (role: string): boolean => want[role] ?? was.has(role);
  const add = ROLES.filter(r => isOn(r.key) && !was.has(r.key));
  const del = ROLES.filter(r => !isOn(r.key) && was.has(r.key));
  const entry = itemOf(item.code)?.entry;
  const withEntry = entry ? add.filter(r => r.key !== 'user' && !rolesOn(r.key, docs[r.key]).has(entry)) : [];
  const risky = item.risk ? add.filter(r => r.key !== 'user') : [];
  const people = perm.counts ? add.reduce((sum, r) => sum + (perm.counts![r.key] ?? 0), 0) : null;
  // 改了選擇就要重新勾選，鍵值含層級組合。
  const key = risky.map(r => r.key).join(',');
  const fixed = del.filter(r => isFixedFor(item.code, r.key));
  const lost = del.flatMap(r => {
    const on = rolesOn(r.key, docs[r.key]);
    const code = codeFor(row, r.key)!;
    on.delete(code);
    return orphans(on).filter(o => o.entry === code).map(o => ({ role: r, codes: o.codes }));
  });
  const ready = add.length + del.length > 0 && (!risky.length || ticked.has(key));

  /** 別人先改過：換成最新內容，保留選擇。 */
  const rebase = (): void => {
    perm.reload().then(({ docs: latest }) => {
      setTheirs(ROLES.filter(r => r.key !== 'super_admin').flatMap(r => {
        const { on, off } = diffSets(rolesOn(r.key, docs[r.key]), rolesOn(r.key, latest[r.key]));
        return [...on.map(code => ({ role: r.key, on: true, code })), ...off.map(code => ({ role: r.key, on: false, code }))];
      }));
      setWant(prev => Object.fromEntries(Object.entries(prev).filter(([role, value]) => stateOf({ docs: latest }, row, role) !== value)));
      setDocs(latest);
      setTicked(new Set());
      setRequest(newRequestId());
    }, () => toast.show({ message: '讀取失敗，請再試一次', tone: 'error' }));
  };
  const submit = (): void => {
    if (!ready) return;
    const changes = [...add, ...del].map(({ key: role }) => {
      const code = codeFor(row, role)!;
      const before = docs[role]!;
      return isOn(role) ? { role, before, enable: [code, ...(withEntry.some(r => r.key === role) ? [entry!] : [])] } : { role, before, disable: [code] };
    });
    void save.run({
      send: () => perm.commit(changes, { requestId: request, reason: '' }, risky.map(r => ({ role: r.key, code: item.code }))),
      check: async () => roleOutcome(changes, (await perm.reload()).docs),
      onSaved: fresh => { savedToast(fresh); onClose(); },
      onStale: rebase,
    });
  };
  return <Dialog title={item.name} busy={busy} onClose={onClose}
    footer={<SaveButtons save={save} label="儲存" ready={ready} onSave={submit} onClose={onClose} />}>
    {unsure && <UnsureBox />}
    {theirs && <div class="rcf-still"><div class="rcf-sec">剛才有人改過，請再看一次</div>
      <div class="rcf-sec">別人的變更</div>
      {theirs.map(line => <Line key={line.role + line.code} kind={line.on ? 'on' : 'off'}>{`${roleName(line.role)}：${nameOf(line.code)}`}</Line>)}
      {!theirs.length && <p>基本款或其他設定</p>}
      {add.length + del.length > 0 && <div class="rcf-sec">你的變更</div>}
      {[...add, ...del].map(r => <Line key={r.key} kind={isOn(r.key) ? 'on' : 'off'}>{`${r.label}：${item.name}`}</Line>)}
    </div>}
    <p class="rcf-sub">{item.desc}</p>
    {ROLES.filter(r => !row.only || r.key === 'user').map(r => {
      const code = codeFor(row, r.key);
      const missing = r.key !== 'super_admin' && docs[r.key]?.codes === null;
      return <div key={r.key} class="rcf-line tall"><i style={{ background: r.color }} /><span>{r.label}</span>
        {r.key === 'user' && code && !isMemberSearchCode(code) && <span class="c">只限自己的</span>}<span class="sp" />
        {!code ? <span class="c">不適用</span> : missing ? <span class="c">缺少權限資料</span>
          : <Switch label={r.label} on={isOn(r.key)} disabled={r.key === 'super_admin' || busy || unsure}
            onToggle={() => { setWant(prev => ({ ...prev, [r.key]: !isOn(r.key) })); setRequest(newRequestId()); }} />}
      </div>;
    })}
    <RiskBox disabled={unsure} ticked={ticked} onTick={k => setTicked(prev => toggleIn(prev, k))} rows={risky.length ? [{
      key, title: `開給${risky.map(r => r.label).join('、')}${people === null ? '' : `，共 ${people.toLocaleString()} 人`}`, detail: item.risk!,
    }] : []} />
    {withEntry.length > 0 && <div class="rcf-line rcf-gap"><span class="c">會一起打開{nameOf(entry!)}</span></div>}
    {fixed.length > 0 && <div class="rcf-line rcf-gap"><span class="c">{fixed.map(r => r.label).join('、')}關了仍可用</span></div>}
    <LimitNotes notes={backstageNotes(del.map(r => ({ role: r.key, off: [codeFor(row, r.key)!], after: rolesOn(r.key, docs[r.key]) })))} />
    {lost.map(({ role, codes }) => <div key={role.key} class="rcf-still"><div class="rcf-sec">{role.label}的入口關了，這些還開著</div><CodeLines kind="wa" codes={codes} /></div>)}
  </Dialog>;
}

function Compare({ perm }: { perm: Perm }) {
  const [pair, setPair] = useState<[string, string]>(['coach', 'captain']);
  const pick = (index: 0 | 1) => <select class="rcf-in" aria-label={index ? '第二個層級' : '第一個層級'} value={pair[index]}
    onChange={event => { const next: [string, string] = [...pair]; next[index] = event.currentTarget.value; setPair(next); }}>
    {ROLES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select>;
  const both = PERM_ROWS.filter(row => !row.only).map(row => ({ row, values: pair.map(role => stateOf(perm, row, role)) }));
  const rows = both.filter(({ values: [a, b] }) => a !== null && b !== null && a !== b);
  // 一邊不適用（不是沒開）：另一邊開著才列，標「－」。
  const single = both.filter(({ values: [a, b] }) => (a === null) !== (b === null) && (a || b));
  const mixed = (pair[0] === 'user') !== (pair[1] === 'user');
  const table = (title: string, list: typeof both) => <section class="rcf-cat">
    <div class="rcf-cat-h"><b>{title}</b><span class="n" />{pair.map((role, i) => <span key={i} class="rcf-mh2">{roleName(role)}</span>)}</div>
    {list.map(({ row, values }) => <div key={row.item.code} class="rcf-it"><span class="l">{row.item.name}</span><span class="sp" />{row.item.risk && <Tag tone="risk">高風險</Tag>}
      {values.map((value, i) => <span key={i} class="rcf-mh2">{value === null ? <span role="img" aria-label={`${roleName(pair[i]!)}不適用`}>－</span>
        : <Mark kind={value ? 'on' : 'off'} label={`${roleName(pair[i]!)}${value ? '開' : '關'}`} />}</span>)}</div>)}
  </section>;
  return <>
    <div class="rcf-cmp">{pick(0)}{pick(1)}</div>
    <div class="rcf-cats">
      {rows.length ? table(`不同 ${rows.length} 項`, rows) : <Empty>{mixed ? '兩邊都適用的項目都相同' : '兩個層級完全相同'}</Empty>}
      {single.length > 0 && table(`一般用戶不適用 ${single.length} 項`, single)}
      {mixed && <UserOnly rows={PERM_ROWS.filter(row => row.only)}>{row => (
        <div key={row.item.code} class="rcf-it"><span class="l">{row.item.name}</span><span class="sp" /><span class="c">{stateOf(perm, row, 'user') ? '開' : '關'}</span></div>
      )}</UserOnly>}
    </div>
  </>;
}
