// 從好友名單勾選人（建立群組、群組加人共用）。只列互為好友的人；名單與頭像走 friends-cache（工作階段一次），不另讀。
// 第三版：上方模糊搜尋（名字部分比對、不分大小寫、全半形與空白容錯）；身分走 useUserRoles（與好友頁共用 5 分鐘快取）。
import type { JSX } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';

import { useUserRoles } from '@/data/user-roles';
import { useLegacyT } from '@/i18n/i18n';
import { Avatar } from '@/ui/Avatar';
import { loadFriendsModule } from '@/features/profile/friends/use-friends';
import { PmRoleTag, pmRoleCardClass, pmSpecialRole } from './pm-role';
import './pm-picker.css';

type FriendsModule = Awaited<ReturnType<typeof loadFriendsModule>>;

export interface PickerFriend {
  uid: string;
  name: string;
  avatar: string;
}

/** 好友名單（依名字排序）；讀取中回 null、失敗回 []。 */
export function usePickerFriends(uid: string): PickerFriend[] | null {
  const [mod, setMod] = useState<FriendsModule | null>(null);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    let off: (() => void) | null = null;
    const run = async (): Promise<void> => {
      const m = await loadFriendsModule();
      if (!alive) return;
      off = m.subscribeFriends(() => setTick((n) => n + 1));
      await m.loadGraph(uid);
      if (!alive) return;
      setMod(m);
      const pics = await m.loadAvatars(uid).catch(() => ({}));
      if (alive) setAvatars(pics);
    };
    run().catch(() => {
      if (alive) setFailed(true);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [uid]);

  const view = mod ? mod.peekGraph(uid) : null;
  return useMemo(() => {
    if (failed) return [];
    if (!view) return null;
    const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
    return Object.entries(view.entries as Record<string, { fr?: boolean; n?: string }>)
      .filter(([, e]) => e.fr)
      .map(([id, e]) => ({ uid: id, name: e.n || '', avatar: avatars[id] || '' }))
      .sort((a, b) => collator.compare(a.name, b.name));
  }, [view, avatars, failed]);
}

/** 搜尋用正規化：全形轉半形（NFKC）、轉小寫、去掉所有空白。中文直接 includes。 */
export function pmSearchKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

export function pmNameMatches(name: string, query: string): boolean {
  const q = pmSearchKey(query);
  return q === '' || pmSearchKey(name).includes(q);
}

export function PmFriendPicker(props: {
  friends: PickerFriend[] | null;
  exclude?: ReadonlySet<string>;
  max: number;
  selected: string[];
  onChange: (next: string[]) => void;
}): JSX.Element {
  const lt = useLegacyT();
  const unknown = lt('未知用戶', '未知用戶');
  const [query, setQuery] = useState('');
  const pool = (props.friends ?? []).filter((f) => !props.exclude?.has(f.uid));
  const list = pool.filter((f) => pmNameMatches(f.name, query));
  const roles = useUserRoles(pool.map((f) => f.uid));
  const chosen = new Set(props.selected);
  const full = props.selected.length >= props.max;

  if (props.friends === null) {
    return (
      <ul class="pmp-list" aria-busy="true">
        {Array.from({ length: 5 }, (_, i) => (
          <li key={i} class="dm-skel"><span class="dm-skel-av" /><span class="dm-skel-lines"><span /></span></li>
        ))}
      </ul>
    );
  }
  if (pool.length === 0) {
    return <div class="pmp-empty">{lt('沒有可加入的好友', '沒有可加入的好友')}</div>;
  }
  return (
    <>
    <label class="pmp-search">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="10.75" cy="10.75" r="5.75" />
        <path d="m15.2 15.2 4.3 4.3" />
      </svg>
      <input
        type="search"
        class="pmp-search-input"
        placeholder={lt('搜尋好友', '搜尋好友')}
        aria-label={lt('搜尋好友', '搜尋好友')}
        value={query}
        onInput={(event) => setQuery(event.currentTarget.value)}
      />
    </label>
    {list.length === 0 && <div class="pmp-empty">{lt('找不到符合的好友', '找不到符合的好友')}</div>}
    <ul class="pmp-list">
      {list.map((f) => {
        const on = chosen.has(f.uid);
        const disabled = !on && full;
        const role = pmSpecialRole(roles[f.uid]);
        return (
          <li key={f.uid}>
            <button
              type="button"
              class={`pmp-row${on ? ' is-on' : ''}${pmRoleCardClass(role)}`}
              role="checkbox"
              aria-checked={on}
              aria-disabled={disabled || undefined}
              onClick={() => {
                if (disabled) return;
                props.onChange(on ? props.selected.filter((u) => u !== f.uid) : [...props.selected, f.uid]);
              }}
            >
              <Avatar name={f.name || unknown} pictureUrl={f.avatar || null} size="md" decorative class="pmp-av" />
              <span class="pmp-name" data-no-translate>{f.name || unknown}</span>
              <PmRoleTag role={role} />
              <span class="pmp-check" aria-hidden="true">
                <svg viewBox="0 0 24 24" focusable="false"><path d="M6.5 12.5l3.6 3.6 7.4-8" /></svg>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
    </>
  );
}
