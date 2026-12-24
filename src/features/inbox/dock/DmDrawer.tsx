// 私訊抽屜（2026-12-11 站長第二版）：由左滑出（和主選單 #side-drawer 同一條曲線與時長），底板毛玻璃、每位好友一張玻璃卡片。
// 頁籤：好友／關注／群組（群組要等後端開放：pm-chat-api available=false 時只有前兩個）。
// 讀取只在打開時發生：好友名單（socialGraph，工作階段一次，超過 10 分鐘再打開才重讀）＋頭像（工作階段一次）；
// 最後一句與未讀用收件匣已訂閱的 pmThreads（limit 50），不另讀；群組列表只在抽屜開著時訂閱 users/{uid}/pmGroupThreads。
import type { JSX } from 'preact';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import { useUserRoles } from '@/data/user-roles';
import { useLegacyT } from '@/i18n/i18n';
import { Avatar } from '@/ui/Avatar';
import { BusySpinner } from '@/ui/BusySpinner';
import { toast } from '@/ui/Toast';
import { loadFriendsModule } from '@/features/profile/friends/use-friends';
import { serverHoldCode, serverHoldText } from '@/features/text-check/server-hold';

import { ensureInboxStore, useInboxStore } from '../data/inbox-store';
import {
  PM_GROUP_MAX_MEMBERS,
  PM_GROUP_NAME_MAX,
  getPmChatApi,
  normalizePmGroupName,
  type PmGroupThread,
} from '../data/pm-chat-api';
import { openPmDialog } from '../components/pm-dialog-store';
import { openPmGroupDialog } from '../components/pm-group-store';
import { GroupIcon } from '../components/pm-group-icon';
import { PmFriendPicker, usePickerFriends } from '../components/PmFriendPicker';
import { PmRoleTag, pmRoleCardClass, pmSpecialRole } from '../components/pm-role';
import { pmShortStamp } from '../components/pm-time';
import {
  buildDmRows,
  buildGroupRows,
  buildOtherRows,
  indexThreads,
  readDmSort,
  sortDmRows,
  sumUnread,
  writeDmSort,
  type DmEntryLike,
  type DmSort,
  type DmTab,
} from './dm-dock-model';
import './dm-drawer.css';

type FriendsModule = Awaited<ReturnType<typeof loadFriendsModule>>;
type LoadState = 'loading' | 'ready' | 'error';

const GRAPH_STALE_MS = 10 * 60_000;
const SKELETON_ROWS = 6;

export interface DmDrawerProps {
  uid: string;
  open: boolean;
  onClose: () => void;
}

function Skeleton(): JSX.Element {
  return (
    <ul class="dm-list" aria-busy="true">
      {Array.from({ length: SKELETON_ROWS }, (_, i) => (
        <li key={i} class="dm-skel">
          <span class="dm-skel-av" />
          <span class="dm-skel-lines"><span /><span /></span>
        </li>
      ))}
    </ul>
  );
}

/** 建立群組：名稱＋從好友勾選成員（上限含自己 20 人）。 */
function CreateGroup({ uid, onBack, onDone }: { uid: string; onBack: () => void; onDone: (groupId: string, name: string) => void }): JSX.Element {
  const lt = useLegacyT();
  const friends = usePickerFriends(uid);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const max = PM_GROUP_MAX_MEMBERS - 1;
  const safeName = normalizePmGroupName(name);
  const ready = !!safeName && picked.length > 0 && !busy;

  const submit = async (): Promise<void> => {
    if (!ready || !safeName) return;
    setBusy(true);
    try {
      const { groupId } = await getPmChatApi().createPmGroup({ name: safeName, memberUids: picked });
      onDone(groupId, safeName);
    } catch (err) {
      console.warn('[dm-drawer] create group failed', err);
      const hold = serverHoldCode(err);
      toast.show({
        message: hold ? await serverHoldText(hold) : lt('建立失敗，請稍後再試', '建立失敗，請稍後再試'),
        tone: 'error',
      });
      setBusy(false);
    }
  };

  return (
    <div class="dm-create">
      <header class="dm-create-head">
        <button type="button" class="dm-close" aria-label={lt('返回', '返回')} onClick={onBack}>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>
        </button>
        <strong>{lt('建立群組', '建立群組')}</strong>
      </header>
      <div class="dm-create-body">
        <input
          class="dm-create-name"
          value={name}
          maxLength={PM_GROUP_NAME_MAX}
          placeholder={lt('群組名稱', '群組名稱')}
          aria-label={lt('群組名稱', '群組名稱')}
          onInput={(event) => setName(event.currentTarget.value)}
        />
        <div class="dm-create-label">
          <span>{lt('選擇好友', '選擇好友')}</span>
          <span class="dm-create-count">{picked.length}/{max}</span>
        </div>
        <div class="dm-create-scroll">
          <PmFriendPicker friends={friends} max={max} selected={picked} onChange={setPicked} />
        </div>
      </div>
      <div class="dm-create-foot">
        {/* 建群要等後端（站長 12-11：轉圈同報名鈕＋「群組正在努力建立中...」）。 */}
        <button
          type="button"
          class={`dm-create-go${busy ? ' is-busy' : ''}`}
          disabled={!ready}
          aria-busy={busy}
          onClick={() => void submit()}
        >
          {busy ? (
            <>
              <BusySpinner />
              <span>{lt('群組正在努力建立中...', '群組正在努力建立中...')}</span>
            </>
          ) : picked.length > 0 ? lt('建立群組（{n} 人）', '建立群組（{n} 人）', { n: picked.length + 1 }) : lt('建立群組', '建立群組')}
        </button>
      </div>
    </div>
  );
}

/**
 * 頁籤下方的排序下拉（站長 12-14 同意 v2 預覽：靠左、浮層從左展開、打勾）。
 * 鍵盤與收合照 competitions/ui/menu-select：↑↓ 打開／移動、Home／End、Enter／空白選、點外面或 Tab 移出就收。
 * Esc 只收下拉不關抽屜：抽屜的 Esc 掛在 document 捕獲階段，這裡改掛 window 捕獲階段先攔下。
 */
function SortMenu({ value, onChange, drawerOpen }: { value: DmSort; onChange: (v: DmSort) => void; drawerOpen: boolean }): JSX.Element {
  const lt = useLegacyT();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const label = lt('排序', '排序');
  const options: { value: DmSort; label: string }[] = [
    { value: 'recent', label: lt('最後收到時間', '最後收到時間') },
    { value: 'unread', label: lt('未讀訊息', '未讀訊息') },
  ];
  const current = options.find((o) => o.value === value) ?? options[0]!;

  const close = (returnFocus: boolean): void => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: Event): void => {
      if (rootRef.current && event.target instanceof Node && rootRef.current.contains(event.target)) return;
      setOpen(false);
    };
    const onEsc = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onEsc, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onEsc, true);
    };
  }, [open]);

  // 抽屜收合時下拉一起收（抽屜是收合狀態常駐掛著，不收的話 window 的 Esc 監聽會留著）。
  useEffect(() => {
    if (!drawerOpen) setOpen(false);
  }, [drawerOpen]);

  // 打開時焦點移到目前選中的項目。
  useEffect(() => {
    if (!open || !listRef.current) return;
    const target = listRef.current.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')
      ?? listRef.current.querySelector<HTMLButtonElement>('[role="option"]');
    target?.focus();
  }, [open]);

  const choose = (next: DmSort): void => {
    if (next !== value) onChange(next);
    close(true);
  };

  const onKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLDivElement>): void => {
    if (event.target === buttonRef.current) {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      setOpen(true);
      return;
    }
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
    const index = items.findIndex((item) => item === event.target);
    if (index < 0) return;
    let target: HTMLButtonElement | undefined;
    if (event.key === 'ArrowDown') target = items[(index + 1) % items.length];
    else if (event.key === 'ArrowUp') target = items[index === 0 ? items.length - 1 : index - 1];
    else if (event.key === 'Home') target = items[0];
    else if (event.key === 'End') target = items[items.length - 1];
    else if (event.key === 'Enter' || event.key === ' ') {
      const picked = options[index];
      if (!picked) return;
      event.preventDefault();
      choose(picked.value);
      return;
    } else return;
    event.preventDefault();
    target?.focus();
  };

  const onFocusOut = (event: JSX.TargetedFocusEvent<HTMLDivElement>): void => {
    if (!open) return;
    const next = event.relatedTarget;
    if (next instanceof Node && rootRef.current && !rootRef.current.contains(next)) setOpen(false);
  };

  return (
    <div class="dm-sort" ref={rootRef} onKeyDown={onKeyDown} onFocusOut={onFocusOut}>
      <button
        type="button"
        ref={buttonRef}
        class="dm-sort-btn"
        aria-haspopup="listbox"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={listId}
        aria-label={`${label} ${current.label}`}
        onClick={() => setOpen((was) => !was)}
      >
        <svg class="dm-sort-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 5v14M4 16l3 3 3-3M13 7h7M13 12h5M13 17h3" /></svg>
        <span>{current.label}</span>
        <svg class="dm-sort-caret" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <div class="dm-sort-menu" id={listId} role="listbox" aria-label={label} ref={listRef} hidden={!open}>
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="option"
              class="dm-sort-opt"
              aria-selected={selected ? 'true' : 'false'}
              tabIndex={open && selected ? 0 : -1}
              onClick={() => choose(o.value)}
            >
              <span>{o.label}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DmDrawer({ uid, open, onClose }: DmDrawerProps): JSX.Element {
  const lt = useLegacyT();
  const store = useInboxStore();
  const api = getPmChatApi();
  const groupsOn = api.available;
  const panelRef = useRef<HTMLElement | null>(null);
  const [mod, setMod] = useState<FriendsModule | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<DmTab>('friends');
  const [sort, setSort] = useState<DmSort>(readDmSort);
  const [creating, setCreating] = useState(false);
  const [groups, setGroups] = useState<PmGroupThread[] | null>(null);
  const [groupsFailed, setGroupsFailed] = useState(false);
  const [, setTick] = useState(0);

  const load = async (force: boolean): Promise<void> => {
    setState('loading');
    let m: FriendsModule | null = null;
    try {
      m = await loadFriendsModule();
      setMod(m);
      const cached = m.peekGraph(uid);
      const stale = !cached || Date.now() - cached.loadedAt > GRAPH_STALE_MS;
      await m.loadGraph(uid, { force: force || stale });
      setState('ready');
      m.loadAvatars(uid).then(setAvatars).catch(() => undefined);
    } catch (err) {
      console.warn('[dm-drawer] load failed', err);
      // 重讀失敗但手上有舊名單：照舊顯示。
      setState(m?.peekGraph(uid) ? 'ready' : 'error');
    }
  };

  // 打開時才讀；收件匣共用訂閱若還沒啟動（閒置前就打開）就順手啟動，不另開監聽。
  useEffect(() => {
    if (!open) return;
    ensureInboxStore(uid);
    load(false).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, uid]);

  // 群組列表：只在抽屜開著時訂閱。
  useEffect(() => {
    if (!open || !groupsOn) return undefined;
    setGroupsFailed(false);
    return api.subscribeGroupThreads(uid, (next) => setGroups(next), (err) => {
      console.warn('[dm-drawer] groups load failed', err);
      setGroupsFailed(true);
    });
  }, [open, groupsOn, uid, api]);

  useEffect(() => {
    if (!open) setCreating(false);
  }, [open]);

  useEffect(() => {
    if (!mod) return undefined;
    return mod.subscribeFriends(() => setTick((n) => n + 1));
  }, [mod]);

  // 返回鍵／Esc 關閉（返回鍵比照其他彈窗：推一筆同網址紀錄）。
  useEffect(() => {
    if (!open) return undefined;
    const release = pushOverlay(() => {
      onClose();
      return true;
    });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }));
    return () => {
      release();
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose]);

  const graph = mod ? mod.peekGraph(uid) : null;
  const entries = useMemo(
    () => (graph?.entries ?? {}) as Record<string, DmEntryLike>,
    [graph],
  );
  const threadsByPeer = useMemo(() => indexThreads(store.threads, uid), [store.threads, uid]);
  const unknown = lt('未知用戶', '未知用戶');
  const recalledText = lt('訊息已撤回', '訊息已撤回');
  const friends = useMemo(
    () => buildDmRows(entries, 'friends', threadsByPeer, avatars, unknown),
    [entries, threadsByPeer, avatars, unknown],
  );
  const following = useMemo(
    () => buildDmRows(entries, 'following', threadsByPeer, avatars, unknown),
    [entries, threadsByPeer, avatars, unknown],
  );
  const others = useMemo(
    () => buildOtherRows(entries, threadsByPeer, unknown),
    [entries, threadsByPeer, unknown],
  );
  const groupRows = useMemo(() => (groups ? buildGroupRows(groups, recalledText) : []), [groups, recalledText]);
  // 身分：users 文件依 uid 分批讀（30 個一批、每人 1 讀），與好友頁共用 5 分鐘快取；只在抽屜開著時掛載。
  // 「其他」的人（站長 12-11：也要層級底色與標籤，PM 同意甲）只在切到「其他」頁籤之後才加進來查，
  // 快取裡已有的不重讀；上限是 pmThreads 的 50 個對話。
  const [otherViewed, setOtherViewed] = useState(false);
  useEffect(() => {
    if (tab === 'other') setOtherViewed(true);
  }, [tab]);
  const roleUids = useMemo(
    () => Array.from(new Set([...friends, ...following, ...(otherViewed ? others : [])].map((r) => r.uid))),
    [friends, following, others, otherViewed],
  );
  const roles = useUserRoles(roleUids);
  const now = Date.now();
  // 未讀只亮紅點不顯示數字（站長 12-14）；則數留給讀屏。
  const unreadLabel = (n: number): string => lt('{n} 則未讀', '{n} 則未讀', { n });
  const changeSort = (next: DmSort): void => {
    setSort(next);
    writeDmSort(next);
  };

  const openChat = (row: { uid: string; name: string; avatar: string }): void => {
    onClose();
    openPmDialog({
      uid: row.uid,
      ...(row.name && row.name !== unknown ? { name: row.name } : {}),
      ...(row.avatar ? { pictureUrl: row.avatar } : {}),
    });
  };

  const empty = (title: string, hint: string): JSX.Element => (
    <div class="dm-state">
      <strong>{title}</strong>
      <span class="dm-state-hint">{hint}</span>
    </div>
  );

  let body: JSX.Element;
  if (tab === 'groups') {
    body = (
      <>
        <button type="button" class="dm-card dm-new" onClick={() => setCreating(true)}>
          <span class="dm-new-ic" aria-hidden="true">
            <svg viewBox="0 0 24 24" focusable="false"><path d="M12 6.5v11M6.5 12h11" /></svg>
          </span>
          <span class="dm-row-name">{lt('建立群組', '建立群組')}</span>
        </button>
        {groups === null && !groupsFailed ? (
          <Skeleton />
        ) : groupsFailed ? (
          <div class="dm-state"><span>{lt('名單讀取失敗', '名單讀取失敗')}</span></div>
        ) : groupRows.length === 0 ? (
          <div class="dm-state is-soft"><span>{lt('還沒有群組', '還沒有群組')}</span></div>
        ) : (
          <ul class="dm-list">
            {sortDmRows(groupRows, sort).map((row) => (
              <li key={row.groupId}>
                <button
                  type="button"
                  class={`dm-card dm-row${row.unread > 0 ? ' is-unread' : ''}${row.lastLine == null ? ' is-quiet' : ''}`}
                  data-group-id={row.groupId}
                  onClick={() => {
                    onClose();
                    openPmGroupDialog({ groupId: row.groupId, name: row.name });
                  }}
                >
                  <span class="dm-group-av" aria-hidden="true"><GroupIcon /></span>
                  <span class="dm-row-main">
                    <span class="dm-row-top">
                      <span class="dm-row-name" data-no-translate>{row.name}</span>
                      <span class="dm-row-count">({row.memberCount})</span>
                      {row.lastAt != null && <span class="dm-row-time">{pmShortStamp(row.lastAt, now)}</span>}
                    </span>
                    {/* 有未讀時紅點一律畫出來，就算最後一句是空字串（審查 P3-1）。 */}
                    {(row.lastLine != null || row.unread > 0) && (
                      <span class="dm-row-sub">
                        <span class="dm-row-last" data-no-translate={!row.recalled || undefined}>{row.lastLine ?? ''}</span>
                        {row.unread > 0 && <span class="dm-row-dot" role="img" aria-label={unreadLabel(row.unread)} />}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  } else if (state === 'loading' && !graph) {
    body = <Skeleton />;
  } else if (state === 'error' && !graph) {
    body = (
      <div class="dm-state">
        <span>{lt('名單讀取失敗', '名單讀取失敗')}</span>
        <button type="button" class="dm-state-btn" onClick={() => load(true).catch(() => undefined)}>
          {lt('重試', '重試')}
        </button>
      </div>
    );
  } else {
    const isOther = tab === 'other';
    const rows = sortDmRows(tab === 'friends' ? friends : tab === 'following' ? following : others, sort);
    body = rows.length === 0
      ? tab === 'friends'
        ? empty(lt('還沒有好友', '還沒有好友'), lt('到活動名單點對方頭像，進個人頁加好友保持聯繫', '到活動名單點對方頭像，進個人頁加好友保持聯繫'))
        : isOther
          ? empty(lt('沒有其他對話', '沒有其他對話'), lt('不是好友、也沒有關注的人傳來的私訊會在這裡', '不是好友、也沒有關注的人傳來的私訊會在這裡'))
          : empty(lt('還沒有關注的人', '還沒有關注的人'), lt('關注後，對方開的活動會出現在上方鈴鐺', '關注後，對方開的活動會出現在上方鈴鐺'))
      : (
        <ul class="dm-list">
          {rows.map((row) => {
            const role = pmSpecialRole(roles[row.uid]);
            return (
            <li key={row.uid}>
              <button
                type="button"
                class={`dm-card dm-row${row.unread > 0 ? ' is-unread' : ''}${row.lastBody == null ? ' is-quiet' : ''}${pmRoleCardClass(role)}`}
                data-peer-uid={row.uid}
                onClick={() => openChat(row)}
              >
                <Avatar name={row.name} pictureUrl={row.avatar || null} size="md" decorative class="dm-row-av" />
                <span class="dm-row-main">
                  <span class="dm-row-top">
                    <span class="dm-row-name" data-no-translate>{row.name}</span>
                    <PmRoleTag role={role} />
                    {/* 有身分時只顯示身分標籤（和好友頁籤一致，避免兩個標籤擠掉名字）；一般會員才標「非好友」。 */}
                    {isOther && !role && <span class="dm-row-tag">{lt('非好友', '非好友')}</span>}
                    {row.lastAt != null && <span class="dm-row-time">{pmShortStamp(row.lastAt, now)}</span>}
                  </span>
                  {/* 有未讀時紅點一律畫出來，就算最後一句是空字串（審查 P3-1）。 */}
                  {(row.lastBody != null || row.unread > 0) && (
                    <span class="dm-row-sub">
                      <span class="dm-row-last" data-no-translate={!row.recalled || undefined}>
                        {row.recalled ? recalledText : row.lastBody ?? ''}
                      </span>
                      {row.unread > 0 && <span class="dm-row-dot" role="img" aria-label={unreadLabel(row.unread)} />}
                    </span>
                  )}
                </span>
              </button>
            </li>
            );
          })}
        </ul>
      );
  }

  const tabs: DmTab[] = groupsOn ? ['friends', 'following', 'groups', 'other'] : ['friends', 'following', 'other'];
  const tabLabel = (key: DmTab): string => {
    if (key === 'friends') return lt('好友', '好友');
    if (key === 'following') return lt('關注', '關注');
    if (key === 'other') return lt('其他', '其他');
    // 頁籤專用短字：「群組」在別處英文是 Group chat，四個頁籤放不下（12-11 量 en 360 擠出關閉鈕）。
    return lt('群組（頁籤）', '群組');
  };
  const tabCount = (key: DmTab): number | null => {
    if (key === 'groups') return groups ? groups.length : null;
    if (!graph) return null;
    if (key === 'other') return others.length;
    return key === 'friends' ? friends.length : following.length;
  };
  const tabUnread = (key: DmTab): number => {
    if (key === 'groups') return sumUnread(groupRows);
    return sumUnread(key === 'friends' ? friends : key === 'following' ? following : others);
  };

  return (
    <div
      class={`dm-drawer${open ? ' is-open' : ''}`}
      aria-hidden={!open}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        class="dm-panel"
        role="dialog"
        aria-modal="true"
        aria-label={lt('好友與私訊', '好友與私訊')}
        tabIndex={-1}
        ref={panelRef}
      >
        {creating ? (
          <CreateGroup
            uid={uid}
            onBack={() => setCreating(false)}
            onDone={(groupId, name) => {
              onClose();
              openPmGroupDialog({ groupId, name });
            }}
          />
        ) : (
          <>
            <header class={`dm-head${tabs.length > 3 ? ' is-four' : ''}`}>
              <div class={`dm-tabs${tabs.length > 3 ? ' is-four' : ''}`} role="tablist">
                {tabs.map((key) => {
                  const count = tabCount(key);
                  const unread = tabUnread(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={tab === key}
                      class={`dm-tab${tab === key ? ' is-active' : ''}`}
                      data-tab={key}
                      onClick={() => setTab(key)}
                    >
                      {tabLabel(key)}
                      {count != null && <span class="dm-tab-n">{count}</span>}
                      {/* 四個頁籤規則一致：有未讀就在字右上亮紅點（站長 12-14，取代原本只有「其他」顯示紅色數字）。 */}
                      {unread > 0 && <span class="dm-tab-dot" role="img" aria-label={unreadLabel(unread)} />}
                    </button>
                  );
                })}
              </div>
              <button type="button" class="dm-close" aria-label={lt('關閉', '關閉')} onClick={onClose}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M14.5 5.5 8 12l6.5 6.5" />
                </svg>
              </button>
            </header>
            <div class="dm-tools"><SortMenu value={sort} onChange={changeSort} drawerOpen={open} /></div>
            <div class="dm-body" role="tabpanel">{body}</div>
          </>
        )}
      </aside>
    </div>
  );
}

export default DmDrawer;
