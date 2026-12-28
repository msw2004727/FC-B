// 依分類列出權限開關。層級權限與個別授權共用。
import { CATEGORIES, isFixedFor, isNewItem, matches, type PermItem } from '../data/perm-model';
import { Empty, Switch, Tag, type Note } from './bits';

export const itemNote = (item: PermItem): Note => ({
  title: item.name, body: <><p>{item.desc}</p>{item.risk && <p class="rcf-danger">高風險：{item.risk}</p>}</>,
});

export function PermList({ items, on, saved, query, now, role, owned, locked = false, closeOnly = false, tagOf, onToggle, onOpen, onClose, onInfo }: {
  items: readonly PermItem[]; on: ReadonlySet<string>; saved: ReadonlySet<string>; query: string; now: number;
  /** 層級代號：標「關了仍可用」。 */
  role?: string;
  /** 個別授權時，層級本來就有的。 */
  owned?: ReadonlySet<string>;
  locked?: boolean;
  /** 只能關閉：沒存的項目不能開。 */
  closeOnly?: boolean; tagOf?: (code: string) => string | null;
  onToggle: (code: string) => void; onOpen: (items: readonly PermItem[]) => void; onClose: (items: readonly PermItem[]) => void; onInfo: (note: Note) => void;
}) {
  const groups = CATEGORIES.map(category => ({ category, rows: items.filter(item => item.category === category.id && matches(item, query)) }))
    .filter(group => group.rows.length);
  if (!groups.length) return <Empty>找不到符合的權限</Empty>;
  return <div class="rcf-cats">{groups.map(({ category, rows }) => (
    <section key={category.id} class="rcf-cat">
      <div class="rcf-cat-h"><b>{category.name}</b>
        <span class="n">{rows.filter(item => on.has(item.code) || owned?.has(item.code)).length} / {rows.length}</span>
        {!locked && !query.trim() && <>
          {!closeOnly && <button type="button" class="rcf-btn acc" aria-label={`${category.name}全開`} onClick={() => onOpen(rows)}>全開</button>}
          <button type="button" class="rcf-btn" aria-label={`${category.name}全關`} onClick={() => onClose(rows)}>全關</button>
        </>}
      </div>
      {rows.map(item => {
        const active = on.has(item.code);
        const has = owned?.has(item.code) ?? false;
        const tag = tagOf?.(item.code);
        return <div key={item.code} class={`rcf-it${active !== saved.has(item.code) ? ' chg' : ''}`}>
          <span class="l">{item.name}</span>
          <button type="button" class="rcf-q" aria-label={`${item.name}說明`} onClick={() => onInfo(itemNote(item))}>?</button>
          <span class="sp" />
          {tag ? <Tag tone="warn">{tag}</Tag>
            : has ? <Tag tone="gray">層級已有</Tag>
            : role && isFixedFor(item.code, role) ? <Tag tone="warn">關了仍可用</Tag>
            : isNewItem(item, now) && !item.risk ? <Tag tone="ok">新</Tag> : null}
          {item.risk && <Tag tone="risk">高風險</Tag>}
          <Switch label={item.name} on={active || has} disabled={locked || (closeOnly && !saved.has(item.code)) || (has && !active && !saved.has(item.code))} onToggle={() => onToggle(item.code)} />
        </div>;
      })}
    </section>
  ))}</div>;
}
