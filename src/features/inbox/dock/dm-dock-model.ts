// 私訊抽屜：名單組成與排序（純函式）。第二版起書籤每一頁都在，不再有隱藏頁面規則。
import type { PmThread } from '../data/pm-repo';
import type { PmGroupThread } from '../data/pm-chat-api';
import { resolvePeerUid } from '../components/pm-bubble-model';
import { pmMillis } from '../components/pm-time';

export type DmTab = 'friends' | 'following' | 'groups';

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
  tab: Exclude<DmTab, 'groups'>,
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

/** 群組列表：最後訊息新→舊。 */
export function buildGroupRows(threads: readonly PmGroupThread[], recalledText: string): DmGroupRow[] {
  return threads
    .map((t) => {
      const recalled = t.lastMessageStatus === 'recalled';
      const body = recalled ? recalledText : String(t.lastMessageBody ?? '');
      const sender = String(t.lastSenderName ?? '');
      const hasLast = t.lastMessageAt != null && (body !== '' || recalled);
      return {
        groupId: t.groupId,
        name: t.name,
        memberCount: Math.max(0, Number(t.memberCount) || 0),
        lastLine: hasLast ? (sender ? `${sender}：${body}` : body) : null,
        recalled,
        lastAt: t.lastMessageAt != null ? pmMillis(t.lastMessageAt) : null,
        unread: Math.max(0, Number(t.unreadCount ?? 0) || 0),
      };
    })
    .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
}
