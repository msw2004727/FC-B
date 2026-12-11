// 私訊表情與群組的記憶體假實作：只給本機截圖台與單元測試用，正式站不載入（預設實作是「尚未開放」）。
// 行為照 pm-chat-api.ts 假設的後端契約：成員才能讀寫、建立者才能改名與加人、人數上限、系統訊息、clientMsgId 去重。

import {
  PM_GROUP_MAX_MEMBERS,
  normalizePmGroupName,
  type PmChatApi,
  type PmGroupInfo,
  type PmGroupMessage,
  type PmGroupThread,
  type PmReaction,
} from './pm-chat-api';

export interface MemoryPerson {
  name: string;
  avatar?: string;
  /** 站內身分（coach／captain／venue_owner／admin／super_admin…）；沒有＝一般用戶。 */
  role?: string;
}

/** 身分色系（色號範圍照 backend-plan §8.1）。 */
const ROLE_COLOR_RANGE: Record<string, [number, number]> = {
  coach: [24, 3], captain: [27, 3], venue_owner: [30, 3], admin: [33, 3], super_admin: [36, 2],
};
const GENERAL_COLORS = 24;

export interface MemoryGroupSeed {
  info: PmGroupInfo;
  messages: PmGroupMessage[];
  unread?: number;
}

export interface MemoryPmChatOptions {
  me: string;
  directory: Record<string, MemoryPerson>;
  groups?: MemoryGroupSeed[];
  latencyMs?: number;
  /** 依序決定送出結果：'fail-rate'＝太頻繁、'fail'＝一般失敗、'hang'＝一直等，其他成功（給群組送出與表情）。 */
  plan?: string[];
  now?: () => number;
  /** 測試用：固定亂數（0～1）。 */
  random?: () => number;
}

interface GroupState {
  info: PmGroupInfo;
  messages: PmGroupMessage[];
  /** 此群最新訊息 seq（每群遞增）；用來算未讀與「已讀 n」。 */
  lastSeq: number;
}

/** 由舊的 lastReadAt（毫秒）推得成員讀到哪個 seq；種子資料相容用。 */
function deriveReadSeqFromLastReadAt(messages: PmGroupMessage[], lastReadAt: number): number {
  const at = Number(lastReadAt);
  if (!Number.isFinite(at) || at <= 0) return 0;
  let maxSeq = 0;
  for (const m of messages) {
    const created = Number(m.createdAt) || 0;
    if (created <= at) maxSeq = Math.max(maxSeq, m.seq ?? 0);
  }
  return maxSeq;
}

function fail(code: string, message = code): Error {
  return Object.assign(new Error(message), { code: `functions/${code}` });
}

export function createMemoryPmChatApi(options: MemoryPmChatOptions): PmChatApi & {
  /** 測試用：直接看目前群組。 */
  peekGroup(groupId: string): PmGroupInfo | null;
  /** 測試／截圖用：塞一則別人說的話。 */
  pushIncoming(groupId: string, fromUid: string, body: string): void;
} {
  const me = options.me;
  const now = options.now ?? (() => Date.now());
  const latency = options.latencyMs ?? 0;
  const plan = options.plan ?? [];
  const groups = new Map<string, GroupState>();
  const threadListeners = new Set<() => void>();
  const groupListeners = new Map<string, Set<() => void>>();
  let seq = 0;
  const random = options.random ?? Math.random;
  const pick = <T,>(list: T[]): T | undefined => list[Math.floor(random() * list.length)];

  /** 照 backend-plan §8.1：身分色系未用的優先；用完或一般用戶 → 一般色未用的；都用完拒絕。 */
  const assignColor = (colors: Record<string, number>, uid: string): void => {
    const used = new Set(Object.values(colors));
    const range = ROLE_COLOR_RANGE[options.directory[uid]?.role ?? ''];
    const free = (from: number, n: number): number[] =>
      Array.from({ length: n }, (_, i) => from + i).filter((c) => !used.has(c));
    const choice = (range ? pick(free(range[0], range[1])) : undefined) ?? pick(free(0, GENERAL_COLORS));
    if (choice === undefined) throw fail('failed-precondition', 'no color');
    colors[uid] = choice;
  };
  const memberOf = (uid: string, lastReadAt: number, readSeq?: number) => ({
    uid, name: nameOf(uid), lastReadAt,
    ...(options.directory[uid]?.role ? { siteRole: options.directory[uid]!.role } : {}),
    ...(typeof readSeq === 'number' ? { readSeq } : {}),
  });

  (options.groups ?? []).forEach((g) => {
    const filledMessages: PmGroupMessage[] = g.messages.map((m, idx) => ({
      ...m,
      seq: typeof m.seq === 'number' ? m.seq : idx + 1,
    }));
    const lastSeq = filledMessages.reduce((max, m) => Math.max(max, m.seq ?? 0), 0);
    const unreadCount = Math.max(0, Number(g.unread ?? 0));
    const myReadSeq = Math.max(0, lastSeq - unreadCount);
    const filledMembers = g.info.members.map((m) => {
      if (m.uid === me) {
        return { ...m, readSeq: typeof m.readSeq === 'number' ? m.readSeq : myReadSeq };
      }
      if (typeof m.readSeq === 'number') return { ...m };
      return { ...m, readSeq: deriveReadSeqFromLastReadAt(filledMessages, Number(m.lastReadAt ?? 0)) };
    });
    groups.set(g.info.groupId, {
      info: { ...g.info, members: filledMembers, memberColors: { ...(g.info.memberColors ?? {}) } },
      messages: filledMessages,
      lastSeq,
    });
  });

  const wait = async (): Promise<void> => {
    if (latency > 0) await new Promise((r) => setTimeout(r, latency));
  };
  const step = async (): Promise<void> => {
    const s = plan.shift();
    if (s === 'hang') await new Promise(() => undefined);
    await wait();
    if (s === 'fail-rate') throw fail('resource-exhausted');
    if (s === 'fail') throw fail('internal');
  };
  const nameOf = (uid: string): string => options.directory[uid]?.name ?? '會員';
  const notifyThreads = (): void => Array.from(threadListeners).forEach((fn) => fn());
  const notifyGroup = (groupId: string): void => {
    Array.from(groupListeners.get(groupId) ?? []).forEach((fn) => fn());
    notifyThreads();
  };
  const listen = (groupId: string, fn: () => void): (() => void) => {
    let set = groupListeners.get(groupId);
    if (!set) {
      set = new Set();
      groupListeners.set(groupId, set);
    }
    set.add(fn);
    return () => set!.delete(fn);
  };
  const memberGroup = (groupId: string): GroupState => {
    const g = groups.get(groupId);
    if (!g || !g.info.members.some((m) => m.uid === me)) throw fail('permission-denied');
    return g;
  };
  const ownGroup = (groupId: string): GroupState => {
    const g = memberGroup(groupId);
    if (g.info.ownerUid !== me) throw fail('permission-denied');
    return g;
  };
  const nextId = (): string => {
    seq += 1;
    return `pmg_msg_${seq}`;
  };
  const system = (g: GroupState, body: string): void => {
    g.lastSeq += 1;
    g.messages = [...g.messages, {
      id: nextId(), fromUid: 'system', kind: 'system', body, createdAt: now(), seq: g.lastSeq,
    }];
  };
  const findMessage = (g: GroupState, messageId: string): PmGroupMessage => {
    const msg = g.messages.find((m) => m.id === messageId);
    if (!msg) throw fail('not-found');
    return msg;
  };
  const patchMessage = (g: GroupState, messageId: string, next: Partial<PmGroupMessage>): void => {
    g.messages = g.messages.map((m) => (m.id === messageId ? { ...m, ...next } : m));
  };
  const othersRead = (g: GroupState, msg: PmGroupMessage): boolean => {
    if (typeof msg.seq === 'number') {
      return g.info.members.some((m) => m.uid !== me && (m.readSeq ?? 0) >= msg.seq!);
    }
    const at = Number(msg.createdAt) || 0;
    return g.info.members.some((m) => m.uid !== me && (m.lastReadAt ?? 0) >= at);
  };

  const threadsOf = (): PmGroupThread[] => {
    const list: PmGroupThread[] = [];
    groups.forEach((g) => {
      const mine = g.info.members.find((m) => m.uid === me);
      if (!mine) return;
      const myReadSeq = mine.readSeq ?? 0;
      const unreadCount = Math.max(0, g.lastSeq - myReadSeq);
      const last = [...g.messages].reverse().find((m) => m.kind !== 'system') ?? g.messages[g.messages.length - 1];
      list.push({
        groupId: g.info.groupId,
        name: g.info.name,
        memberCount: g.info.members.length,
        ...(last
          ? {
            lastMessageBody: last.status === 'recalled' ? '' : (last.body || last.preview || ''),
            lastMessageStatus: last.status ?? 'active',
            lastMessageAt: last.createdAt,
            ...(last.kind !== 'system' ? { lastSenderName: last.fromUid === me ? '' : (last.senderName ?? nameOf(last.fromUid)) } : {}),
          }
          : {}),
        unreadCount,
      });
    });
    return list.sort((a, b) => (Number(b.lastMessageAt) || 0) - (Number(a.lastMessageAt) || 0));
  };

  const react = async (g: GroupState, messageId: string, reaction: PmReaction | null): Promise<void> => {
    const msg = findMessage(g, messageId);
    const reactions = { ...(msg.reactions ?? {}) };
    if (reaction) reactions[me] = reaction;
    else delete reactions[me];
    patchMessage(g, messageId, { reactions });
  };

  return {
    available: true,
    async reactPrivateMessage() {
      await step();
    },
    subscribeGroupThreads(_uid, onChange) {
      const fn = (): void => onChange(threadsOf());
      threadListeners.add(fn);
      const timer = setTimeout(fn, 0);
      return () => {
        clearTimeout(timer);
        threadListeners.delete(fn);
      };
    },
    subscribeGroup(groupId, onChange) {
      const fn = (): void => {
        const g = groups.get(groupId);
        onChange(g && g.info.members.some((m) => m.uid === me) ? { ...g.info, members: [...g.info.members] } : null);
      };
      const off = listen(groupId, fn);
      const timer = setTimeout(fn, 0);
      return () => {
        clearTimeout(timer);
        off();
      };
    },
    subscribeGroupMessages(groupId, onChange, onError) {
      const fn = (): void => {
        const g = groups.get(groupId);
        if (!g || !g.info.members.some((m) => m.uid === me)) {
          onError(fail('permission-denied'));
          return;
        }
        onChange(g.messages.slice(-50));
      };
      const off = listen(groupId, fn);
      const timer = setTimeout(fn, 0);
      return () => {
        clearTimeout(timer);
        off();
      };
    },
    async createPmGroup({ name, memberUids }) {
      await wait();
      const safeName = normalizePmGroupName(name);
      if (!safeName) throw fail('invalid-argument', 'name');
      const uids = Array.from(new Set(memberUids.filter((u) => u && u !== me)));
      if (uids.length === 0) throw fail('invalid-argument', 'members');
      if (uids.length + 1 > PM_GROUP_MAX_MEMBERS) throw fail('invalid-argument', 'too many');
      seq += 1;
      const groupId = `pmg_${seq}`;
      const at = now();
      const memberColors: Record<string, number> = {};
      [me, ...uids].forEach((uid) => assignColor(memberColors, uid));
      const g: GroupState = {
        info: {
          groupId,
          name: safeName,
          ownerUid: me,
          members: [me, ...uids].map((uid) => memberOf(uid, uid === me ? at : 0)),
          memberColors,
        },
        messages: [],
        lastSeq: 0,
      };
      groups.set(groupId, g);
      system(g, `${nameOf(me)} 建立了群組`);
      g.info.members = g.info.members.map((m) =>
        m.uid === me ? { ...m, lastReadAt: at, readSeq: g.lastSeq } : m,
      );
      notifyGroup(groupId);
      return { groupId };
    },
    async sendGroupMessage({ groupId, body, clientMsgId }) {
      await step();
      const g = memberGroup(groupId);
      const dup = g.messages.find((m) => m.clientMsgId === clientMsgId && m.fromUid === me);
      if (dup) return { messageId: dup.id };
      g.lastSeq += 1;
      const seqNow = g.lastSeq;
      const id = nextId();
      g.messages = [...g.messages, {
        id, fromUid: me, senderName: nameOf(me), body, kind: 'text', status: 'active',
        createdAt: now(), clientMsgId, seq: seqNow,
      }];
      g.info.members = g.info.members.map((m) =>
        m.uid === me ? { ...m, lastReadAt: now(), readSeq: seqNow } : m,
      );
      notifyGroup(groupId);
      return { messageId: id };
    },
    async reactGroupMessage({ groupId, messageId, reaction }) {
      await step();
      const g = memberGroup(groupId);
      await react(g, messageId, reaction);
      notifyGroup(groupId);
    },
    async editGroupMessage({ groupId, messageId, body }) {
      await wait();
      const g = memberGroup(groupId);
      const msg = findMessage(g, messageId);
      if (msg.fromUid !== me || msg.status === 'recalled') throw fail('permission-denied');
      if (othersRead(g, msg)) throw fail('failed-precondition', 'already read');
      patchMessage(g, messageId, { body, status: 'edited' });
      notifyGroup(groupId);
    },
    async recallGroupMessage({ groupId, messageId }) {
      await wait();
      const g = memberGroup(groupId);
      const msg = findMessage(g, messageId);
      if (msg.fromUid !== me) throw fail('permission-denied');
      if (othersRead(g, msg)) throw fail('failed-precondition', 'already read');
      patchMessage(g, messageId, { body: '', status: 'recalled', reactions: {} });
      notifyGroup(groupId);
    },
    async markPmGroupRead({ groupId }) {
      const g = memberGroup(groupId);
      const mine = g.info.members.find((m) => m.uid === me);
      if (!mine) throw fail('permission-denied');
      if ((mine.readSeq ?? 0) >= g.lastSeq) return;
      const at = now();
      g.info.members = g.info.members.map((m) =>
        m.uid === me ? { ...m, lastReadAt: at, readSeq: g.lastSeq } : m,
      );
      notifyGroup(groupId);
    },
    async leavePmGroup({ groupId }) {
      await wait();
      const g = memberGroup(groupId);
      g.info.members = g.info.members.filter((m) => m.uid !== me);
      if (g.info.memberColors) delete g.info.memberColors[me];
      if (g.info.ownerUid === me && g.info.members[0]) g.info.ownerUid = g.info.members[0].uid;
      system(g, `${nameOf(me)} 退出了群組`);
      notifyGroup(groupId);
    },
    async renamePmGroup({ groupId, name }) {
      await wait();
      const g = ownGroup(groupId);
      const safeName = normalizePmGroupName(name);
      if (!safeName) throw fail('invalid-argument', 'name');
      g.info.name = safeName;
      system(g, `${nameOf(me)} 把群組名稱改成「${safeName}」`);
      notifyGroup(groupId);
    },
    async addPmGroupMembers({ groupId, memberUids }) {
      await wait();
      const g = ownGroup(groupId);
      const have = new Set(g.info.members.map((m) => m.uid));
      const add = Array.from(new Set(memberUids)).filter((u) => u && !have.has(u));
      if (add.length === 0) return;
      if (g.info.members.length + add.length > PM_GROUP_MAX_MEMBERS) throw fail('invalid-argument', 'too many');
      const colors = { ...(g.info.memberColors ?? {}) };
      add.forEach((uid) => assignColor(colors, uid));
      g.info.memberColors = colors;
      g.info.members = [...g.info.members, ...add.map((uid) => memberOf(uid, 0))];
      system(g, `${nameOf(me)} 邀請了 ${add.map(nameOf).join('、')}`);
      notifyGroup(groupId);
    },
    peekGroup(groupId) {
      return groups.get(groupId)?.info ?? null;
    },
    pushIncoming(groupId, fromUid, body) {
      const g = groups.get(groupId);
      if (!g) return;
      g.lastSeq += 1;
      const seqNow = g.lastSeq;
      g.messages = [...g.messages, {
        id: nextId(), fromUid, senderName: nameOf(fromUid), body,
        kind: 'text', status: 'active', createdAt: now(), seq: seqNow,
      }];
      const at = now();
      g.info.members = g.info.members.map((m) =>
        m.uid === fromUid ? { ...m, lastReadAt: at, readSeq: seqNow } : m,
      );
      notifyGroup(groupId);
    },
  };
}
