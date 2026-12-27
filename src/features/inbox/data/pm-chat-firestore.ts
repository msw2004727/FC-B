// 私訊群組／表情的 Firestore 前端實作（施工卡 F1）。
// 讀：pmGroups 列表、pmGroupThreads、members 子集合、messages 子集合（只讀）。
// 寫：一律走 Callable pmGroupAction／reactPrivateMessage；本檔不做任何 Firestore 寫入。
// 掛載方式：由 DmDock 在 uid 變更時 setPmChatApi(createFirestorePmChatApi(uid))。

import { callFn } from '@/data/callables';
import { getFirebase } from '@/data/firebase';

import type {
  PmChatApi,
  PmGroupInfo,
  PmGroupMessage,
  PmGroupThread,
  PmReactionMap,
} from './pm-chat-api';

const PM_THREAD_LIMIT = 50;
const PM_MESSAGE_LIMIT = 50;

function makeClientOpId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID().replace(/-/g, '');
  }
  const raw = Date.now().toString(36) + Math.random().toString(36).slice(2);
  return raw.length >= 8 ? raw.slice(0, 32) : raw.padEnd(8, '0');
}

interface GroupDocData {
  groupId?: string;
  name?: string;
  ownerUid?: string;
  memberUids?: string[];
  memberCount?: number;
  memberColors?: Record<string, number>;
  seq?: number;
  lastMessageId?: string;
  lastMessagePreview?: string;
  lastMessageFromName?: string;
  lastMessageStatus?: string;
  lastMessageAt?: unknown;
  status?: string;
}

interface ThreadDocData {
  groupId?: string;
  joinedSeq?: number;
  readSeq?: number;
}

interface MemberDocData {
  uid?: string;
  role?: string;
  siteRole?: string;
  name?: string;
  avatar?: string;
  joinedSeq?: number;
  readSeq?: number;
  readAt?: number;
}

interface MessageDocData {
  id?: string;
  messageId?: string;
  seq?: number;
  type?: string;
  systemAction?: string;
  fromUid?: string;
  senderName?: string;
  senderAvatar?: string;
  body?: string;
  preview?: string;
  status?: string;
  reactions?: PmReactionMap;
  clientMsgId?: string;
  createdAt?: unknown;
}

type GroupRow = GroupDocData & { id: string };

export function createFirestorePmChatApi(myUid: string): PmChatApi {
  const safeUid = String(myUid ?? '').trim();
  if (!safeUid) throw new Error('createFirestorePmChatApi: myUid is required');
  const latestSeq = new Map<string, number>();

  const trackSeq = (groupId: string, seq: unknown): void => {
    if (!groupId) return;
    const n = Number(seq);
    if (!Number.isFinite(n) || n <= 0) return;
    const prev = latestSeq.get(groupId) ?? 0;
    if (n > prev) latestSeq.set(groupId, n);
  };

  return {
    available: true,

    async reactPrivateMessage({ conversationId, messageId, reaction }) {
      await callFn('reactPrivateMessage', {
        conversationId: String(conversationId ?? ''),
        messageId: String(messageId ?? ''),
        reaction: reaction ?? null,
      });
    },

    subscribeGroupThreads(uid, onChange, onError) {
      const safeTargetUid = String(uid ?? '').trim() || safeUid;
      let cancelled = false;
      let unsubGroups: (() => void) | null = null;
      let unsubThreads: (() => void) | null = null;
      // null＝首份結果還沒到。兩份到齊才送出，不讓未讀瞬間變成整串訊息數。
      let groups: GroupRow[] | null = null;
      let threads: Map<string, ThreadDocData> | null = null;
      let threadsFailed = false;

      const emit = (): void => {
        if (cancelled || !groups || !(threads || threadsFailed)) return;
        const list: PmGroupThread[] = [];
        for (const g of groups) {
          if (g.status === 'deleted') continue;
          const gid = String(g.groupId ?? g.id ?? '');
          if (!gid) continue;
          const t = threads?.get(gid);
          const seq = Number(g.seq ?? 0);
          const readSeq = Number(t?.readSeq ?? 0);
          list.push({
            groupId: gid,
            name: String(g.name ?? ''),
            memberCount: Number(g.memberCount ?? (Array.isArray(g.memberUids) ? g.memberUids.length : 0)),
            lastMessageBody: g.lastMessagePreview,
            lastSenderName: g.lastMessageFromName,
            lastMessageStatus: g.lastMessageStatus,
            lastMessageAt: g.lastMessageAt,
            // 讀不到閱讀進度就不猜未讀。
            unreadCount: threadsFailed ? 0 : Math.max(0, (Number.isFinite(seq) ? seq : 0) - (Number.isFinite(readSeq) ? readSeq : 0)),
          });
        }
        onChange(list);
      };

      void (async () => {
        const [fs, ctx] = await Promise.all([
          import('firebase/firestore'),
          getFirebase(),
        ]);
        if (cancelled) return;
        const gq = fs.query(
          fs.collection(ctx.db, 'pmGroups'),
          fs.where('memberUids', 'array-contains', safeTargetUid),
          fs.orderBy('lastMessageAt', 'desc'),
          fs.limit(PM_THREAD_LIMIT),
        );
        unsubGroups = fs.onSnapshot(
          gq,
          (snap) => {
            groups = snap.docs.map((d) => ({ ...(d.data() as GroupDocData), id: d.id }));
            emit();
          },
          (err) => onError(err),
        );
        const tq = fs.collection(ctx.db, `users/${safeTargetUid}/pmGroupThreads`);
        unsubThreads = fs.onSnapshot(
          tq,
          (snap) => {
            const next = new Map<string, ThreadDocData>();
            snap.docs.forEach((d) => next.set(d.id, d.data() as ThreadDocData));
            threads = next;
            emit();
          },
          (err) => {
            // 閱讀進度讀不到不算群組讀取失敗：清單照給、未讀 0。
            console.warn('[pm-chat] thread progress load failed', err);
            threadsFailed = true;
            emit();
          },
        );
      })().catch((err) => onError(err));

      return () => {
        cancelled = true;
        try { unsubGroups?.(); } catch { /* ignore */ }
        try { unsubThreads?.(); } catch { /* ignore */ }
      };
    },

    subscribeGroup(groupId, onChange, onError) {
      const safeId = String(groupId ?? '').trim();
      if (!safeId) throw new Error('subscribeGroup: groupId is required');
      let cancelled = false;
      let unsubGroup: (() => void) | null = null;
      let unsubMembers: (() => void) | null = null;
      let groupData: GroupDocData | null = null;
      let groupExists = false;
      let groupReady = false;
      let members: MemberDocData[] = [];
      let membersReady = false;

      const emit = (): void => {
        if (cancelled) return;
        if (!groupReady || !membersReady) return;
        if (!groupExists || !groupData) { onChange(null); return; }
        if (groupData.status === 'deleted') { onChange(null); return; }
        const info: PmGroupInfo = {
          groupId: safeId,
          name: String(groupData.name ?? ''),
          ownerUid: String(groupData.ownerUid ?? ''),
          members: members.map((m) => ({
            uid: String(m.uid ?? ''),
            name: String(m.name ?? ''),
            avatar: m.avatar || undefined,
            lastReadAt: typeof m.readAt === 'number' ? m.readAt : undefined,
            siteRole: m.siteRole || undefined,
            role: m.role === 'owner' || m.role === 'member' ? m.role : undefined,
            readSeq: typeof m.readSeq === 'number' ? m.readSeq : undefined,
          })),
          memberColors: groupData.memberColors ?? {},
        };
        onChange(info);
      };

      void (async () => {
        const [fs, ctx] = await Promise.all([
          import('firebase/firestore'),
          getFirebase(),
        ]);
        if (cancelled) return;
        const gref = fs.doc(ctx.db, `pmGroups/${safeId}`);
        unsubGroup = fs.onSnapshot(
          gref,
          (snap) => {
            groupExists = snap.exists();
            groupData = snap.exists() ? (snap.data() as GroupDocData) : null;
            if (groupData) trackSeq(safeId, groupData.seq);
            groupReady = true;
            emit();
          },
          (err) => onError(err),
        );
        const mq = fs.collection(ctx.db, `pmGroups/${safeId}/members`);
        unsubMembers = fs.onSnapshot(
          mq,
          (snap) => {
            members = snap.docs.map((d) => ({ ...(d.data() as MemberDocData), uid: d.id }));
            membersReady = true;
            emit();
          },
          (err) => onError(err),
        );
      })().catch((err) => onError(err));

      return () => {
        cancelled = true;
        try { unsubGroup?.(); } catch { /* ignore */ }
        try { unsubMembers?.(); } catch { /* ignore */ }
      };
    },

    subscribeGroupMessages(groupId, onChange, onError) {
      const safeId = String(groupId ?? '').trim();
      if (!safeId) throw new Error('subscribeGroupMessages: groupId is required');
      let cancelled = false;
      let unsub: (() => void) | null = null;

      void (async () => {
        const [fs, ctx] = await Promise.all([
          import('firebase/firestore'),
          getFirebase(),
        ]);
        if (cancelled) return;
        let joinedSeq = 0;
        try {
          const tSnap = await fs.getDoc(fs.doc(ctx.db, `users/${safeUid}/pmGroupThreads/${safeId}`));
          if (tSnap.exists()) {
            joinedSeq = Number((tSnap.data() as ThreadDocData)?.joinedSeq ?? 0);
          } else {
            const mSnap = await fs.getDoc(fs.doc(ctx.db, `pmGroups/${safeId}/members/${safeUid}`));
            if (mSnap.exists()) {
              joinedSeq = Number((mSnap.data() as MemberDocData)?.joinedSeq ?? 0);
            }
          }
        } catch (err) {
          onError(err);
          return;
        }
        if (cancelled) return;
        const q = fs.query(
          fs.collection(ctx.db, `pmGroups/${safeId}/messages`),
          fs.where('seq', '>', joinedSeq),
          fs.orderBy('seq', 'desc'),
          fs.limit(PM_MESSAGE_LIMIT),
        );
        unsub = fs.onSnapshot(
          q,
          (snap) => {
            const messages: PmGroupMessage[] = snap.docs.map((d) => {
              const data = d.data() as MessageDocData;
              const seqNum = Number(data.seq ?? 0);
              if (seqNum > 0) trackSeq(safeId, seqNum);
              const kind: 'text' | 'system' = data.type === 'system' ? 'system' : 'text';
              const status: 'active' | 'edited' | 'recalled' =
                data.status === 'edited' || data.status === 'recalled' ? data.status : 'active';
              return {
                id: String(data.id ?? data.messageId ?? d.id),
                fromUid: String(data.fromUid ?? ''),
                senderName: data.senderName || undefined,
                senderAvatar: data.senderAvatar || undefined,
                body: String(data.body ?? ''),
                preview: String(data.preview ?? ''),
                kind,
                status,
                createdAt: data.createdAt,
                clientMsgId: data.clientMsgId || undefined,
                reactions: data.reactions ?? {},
                seq: Number.isFinite(seqNum) && seqNum > 0 ? seqNum : undefined,
              };
            }).reverse();
            onChange(messages);
          },
          (err) => {
            if (String((err as { code?: unknown } | null)?.code ?? '').includes('permission-denied')) {
              cancelled = true;
              try { unsub?.(); } catch { /* ignore */ }
            }
            onError(err);
          },
        );
      })().catch((err) => onError(err));

      return () => {
        cancelled = true;
        try { unsub?.(); } catch { /* ignore */ }
      };
    },

    async createPmGroup({ name, memberUids }) {
      const clientOpId = makeClientOpId();
      const res = (await callFn('pmGroupAction', {
        action: 'create',
        name: String(name ?? ''),
        memberUids: Array.isArray(memberUids) ? memberUids.map((u) => String(u)) : [],
        clientOpId,
      })) as { groupId?: string };
      return { groupId: String(res?.groupId ?? '') };
    },

    async sendGroupMessage({ groupId, body, clientMsgId }) {
      const gid = String(groupId ?? '');
      const res = (await callFn('pmGroupAction', {
        action: 'send',
        groupId: gid,
        body: String(body ?? ''),
        clientMsgId: String(clientMsgId ?? ''),
      })) as { messageId?: string; seq?: number };
      if (typeof res?.seq === 'number') trackSeq(gid, res.seq);
      return { messageId: String(res?.messageId ?? '') };
    },

    async reactGroupMessage({ groupId, messageId, reaction }) {
      await callFn('reactPrivateMessage', {
        conversationId: String(groupId ?? ''),
        messageId: String(messageId ?? ''),
        reaction: reaction ?? null,
      });
    },

    async editGroupMessage({ groupId, messageId, body }) {
      await callFn('pmGroupAction', {
        action: 'edit',
        groupId: String(groupId ?? ''),
        messageId: String(messageId ?? ''),
        body: String(body ?? ''),
      });
    },

    async recallGroupMessage({ groupId, messageId }) {
      await callFn('pmGroupAction', {
        action: 'recall',
        groupId: String(groupId ?? ''),
        messageId: String(messageId ?? ''),
      });
    },

    async markPmGroupRead({ groupId }) {
      const safeId = String(groupId ?? '').trim();
      if (!safeId) return;
      let seq = latestSeq.get(safeId) ?? 0;
      if (seq <= 0) {
        try {
          const [fs, ctx] = await Promise.all([
            import('firebase/firestore'),
            getFirebase(),
          ]);
          const snap = await fs.getDoc(fs.doc(ctx.db, `pmGroups/${safeId}`));
          if (snap.exists()) {
            seq = Number((snap.data() as GroupDocData)?.seq ?? 0);
            if (seq > 0) trackSeq(safeId, seq);
          }
        } catch {
          /* ignore */
        }
      }
      if (seq <= 0) return;
      await callFn('pmGroupAction', { action: 'markRead', groupId: safeId, seq });
    },

    async leavePmGroup({ groupId }) {
      await callFn('pmGroupAction', { action: 'leave', groupId: String(groupId ?? '') });
    },

    async renamePmGroup({ groupId, name }) {
      await callFn('pmGroupAction', {
        action: 'rename',
        groupId: String(groupId ?? ''),
        name: String(name ?? ''),
      });
    },

    async addPmGroupMembers({ groupId, memberUids }) {
      await callFn('pmGroupAction', {
        action: 'addMembers',
        groupId: String(groupId ?? ''),
        memberUids: Array.isArray(memberUids) ? memberUids.map((u) => String(u)) : [],
      });
    },
  };
}

export default createFirestorePmChatApi;
