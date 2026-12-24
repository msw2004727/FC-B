// 私訊抽屜：名單組成與排序（純函式，另有排序選擇的本機記憶）。第二版起書籤每一頁都在，不再有隱藏頁面規則。
import type { PmThread } from '../data/pm-repo';
import type { PmGroupThread } from '../data/pm-chat-api';
import { resolvePeerUid } from '../components/pm-bubble-model';
import { pmMillis } from '../components/pm-time';
import { pmSystemText } from '../components/pm-system-text';
import { lt } from '@/i18n/i18n';

export type DmTab = 'friends' | 'following' | 'groups' | 'other';

/** 社群名單一列的最小形狀（friends-cache 的 SocialEntry 子集）。 */
export interface DmEntryLike {
  f: boolean;
  fr: boolean;
  n?: string;
}

export interface DmRow {
  uid: string;
  name: string;
  avatar: string;
  lastBody: string | null;
  recalled: boolean;
  lastAt: number | null;
  unread: number;
}

/** 依 peerUid 對上已訂閱的私訊對話（不另讀）。 */
export function indexThreads(threads: PmThread[], myUid: string): Map<string, PmThread> {
  const map = new Map<string, PmThread>();
  threads.forEach((thread) => {
    const peer = resolvePeerUid(thread, myUid);
    if (peer && !map.has(peer)) map.set(peer, thread);
  });
  return map;
}

/**
 * 頁籤名單：好友＝互為好友；關注＝我關注、還不是好友（同個人頁好友頁籤的「關注」篩選）。
 * 排序：有對話的依最後訊息時間新→舊在前，沒對話的依名字。
 */
export function buildDmRows(
  entries: Record<string, DmEntryLike>,
  tab: 'friends' | 'following',
  threadsByPeer: Map<string, PmThread>,
  avatars: Record<string, string>,
  fallbackName: string,
): DmRow[] {
  const rows: DmRow[] = [];
  Object.entries(entries).forEach(([uid, entry]) => {
    const inTab = tab === 'friends' ? entry.fr : entry.f && !entry.fr;
    if (!inTab) return;
    const thread = threadsByPeer.get(uid);
    const threadName = typeof thread?.peerName === 'string' ? thread.peerName : '';
    const threadAvatar = typeof thread?.peerAvatar === 'string' ? thread.peerAvatar : '';
    const body = typeof thread?.lastMessageBody === 'string' ? thread.lastMessageBody : '';
    const recalled = thread?.lastMessageStatus === 'recalled';
    const unread = Math.max(0, Number(thread?.unreadCount ?? 0) || 0);
    rows.push({
      uid,
      name: entry.n || threadName || fallbackName,
      avatar: avatars[uid] || threadAvatar,
      lastBody: thread && (body || recalled) ? body : null,
      recalled,
      lastAt: thread ? pmMillis(thread.lastMessageAt) : null,
      unread,
    });
  });
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  rows.sort((a, b) => {
    if (a.lastAt != null || b.lastAt != null) {
      if (a.lastAt == null) return 1;
      if (b.lastAt == null) return -1;
      if (a.lastAt !== b.lastAt) return b.lastAt - a.lastAt;
    }
    return collator.compare(a.name, b.name);
  });
  return rows;
}

/**
 * 「其他」頁籤（站長 12-11 選乙：第四個頁籤）：已訂閱的 1:1 對話裡，對方不是好友、我也沒關注的人
 * （陌生人先私訊、已解除好友、只有對方關注我）。只用收件匣已訂閱的 pmThreads，不另讀。
 * 名字與頭像取對話副本上的 peerName／peerAvatar；排序依最後訊息時間新→舊。
 */
export function buildOtherRows(
  entries: Record<string, DmEntryLike>,
  threadsByPeer: Map<string, PmThread>,
  fallbackName: string,
): DmRow[] {
  const rows: DmRow[] = [];
  threadsByPeer.forEach((thread, uid) => {
    const entry = entries[uid];
    if (entry && (entry.fr || entry.f)) return;
    const body = typeof thread.lastMessageBody === 'string' ? thread.lastMessageBody : '';
    const recalled = thread.lastMessageStatus === 'recalled';
    rows.push({
      uid,
      name: (typeof thread.peerName === 'string' && thread.peerName) || entry?.n || fallbackName,
      avatar: typeof thread.peerAvatar === 'string' ? thread.peerAvatar : '',
      lastBody: body || recalled ? body : null,
      recalled,
      lastAt: pmMillis(thread.lastMessageAt),
      unread: Math.max(0, Number(thread.unreadCount ?? 0) || 0),
    });
  });
  rows.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
  return rows;
}

export interface DmGroupRow {
  groupId: string;
  name: string;
  memberCount: number;
  /** 「阿明：xxx」；自己說的只有內文；系統訊息原文。沒有訊息時 null。 */
  lastLine: string | null;
  recalled: boolean;
  lastAt: number | null;
  unread: number;
}

/** 抽屜排序（站長 12-14）：recent＝最後收到時間（各頁籤原本的排序）；unread＝有未讀的在前、同組依原本順序。 */
export type DmSort = 'recent' | 'unread';

/** 排序選擇記在本機，所有頁籤共用；讀不到或值不合法回到預設 recent。 */
export const DM_SORT_KEY = 'fcb:dm-sort';

export function readDmSort(): DmSort {
  try {
    return window.localStorage.getItem(DM_SORT_KEY) === 'unread' ? 'unread' : 'recent';
  } catch {
    return 'recent';
  }
}

export function writeDmSort(sort: DmSort): void {
  try {
    window.localStorage.setItem(DM_SORT_KEY, sort);
  } catch {
    // 無痕或停用儲存：只在這次有效。
  }
}

/** recent 原樣回傳（build* 已排好）；unread 用穩定排序把有未讀的提到前面，同組維持最後收到時間的順序。 */
export function sortDmRows<T extends { unread: number }>(rows: readonly T[], mode: DmSort): readonly T[] {
  if (mode === 'recent') return rows;
  return [...rows].sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0));
}

/** 頁籤未讀總數（> 0 時頁籤亮紅點；數字只給讀屏）。 */
export function sumUnread(rows: readonly { unread: number }[]): number {
  return rows.reduce((sum, r) => sum + (r.unread > 0 ? r.unread : 0), 0);
}

/** 群組列表：最後訊息新→舊。 */
export function buildGroupRows(threads: readonly PmGroupThread[], recalledText: string): DmGroupRow[] {
  return threads
    .map((t) => {
      const recalled = t.lastMessageStatus === 'recalled';
      const raw = String(t.lastMessageBody ?? '');
      const body = recalled ? recalledText : t.lastMessageStatus === 'system' ? pmSystemText(raw) : raw;
      const sender = String(t.lastSenderName ?? '');
      const hasLast = t.lastMessageAt != null && (body !== '' || recalled);
      return {
        groupId: t.groupId,
        name: t.name,
        memberCount: Math.max(0, Number(t.memberCount) || 0),
        lastLine: hasLast ? (sender ? lt('{name}：{text}', undefined, { name: sender, text: body }) : body) : null,
        recalled,
        lastAt: t.lastMessageAt != null ? pmMillis(t.lastMessageAt) : null,
        unread: Math.max(0, Number(t.unreadCount ?? 0) || 0),
      };
    })
    .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
}
