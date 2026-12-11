// 私訊表情回應與群組聊天的資料層介面（2026-12-11 站長第二版）。
//
// 後端（Callable／Rules／集合）還在設計中：這裡只定義前端要用的介面與形狀，預設實作是「尚未開放」（available=false），
// 畫面看到 available=false 就不顯示表情選單與群組頁籤，正式站行為和第一版一樣。後端上線時換成真實作（setPmChatApi）。
// 本機截圖台與單元測試用 pm-chat-memory.ts 的記憶體假實作。
//
// 假設的後端契約（名稱暫定，待與 backend-plan.md 對齊）：
// - Callable：reactPrivateMessage、createPmGroup、sendGroupMessage、reactGroupMessage、editGroupMessage、
//   recallGroupMessage、markPmGroupRead、leavePmGroup、renamePmGroup、addPmGroupMembers。
// - 訂閱：users/{uid}/pmGroupThreads（列表、未讀、最後一句）、pmGroups/{groupId}（名稱、建立者、成員與各自已讀時間）、
//   pmGroups/{groupId}/messages（createdAt desc、limit 50）。
// - 訊息欄位 reactions?: Record<uid, PmReaction>；群組訊息另有 clientMsgId（樂觀送出對上用）。

export type PmReaction = 'like' | 'dislike' | 'fire' | 'lol';
export type PmReactionMap = Record<string, PmReaction>;

export const PM_REACTIONS: readonly { key: PmReaction; emoji: string; label: string }[] = [
  { key: 'like', emoji: '\u{1F44D}', label: '讚' },
  { key: 'dislike', emoji: '\u{1F44E}', label: '倒讚' },
  { key: 'fire', emoji: '\u{1F525}', label: '火' },
  { key: 'lol', emoji: '\u{1F602}', label: '笑淚' },
];

export function isPmReaction(value: unknown): value is PmReaction {
  return value === 'like' || value === 'dislike' || value === 'fire' || value === 'lol';
}

/** 群組人數上限（含建立者）。待站長確認。 */
export const PM_GROUP_MAX_MEMBERS = 20;
export const PM_GROUP_NAME_MAX = 20;

export interface PmGroupThread {
  groupId: string;
  name: string;
  memberCount: number;
  lastMessageBody?: string;
  lastSenderName?: string;
  lastMessageStatus?: string;
  lastMessageAt?: unknown;
  unreadCount?: number;
}

export interface PmGroupMember {
  uid: string;
  name: string;
  avatar?: string;
  /** 舊假資料用：成員讀到的時間（毫秒）。真實後端請改用 readSeq。 */
  lastReadAt?: number;
  /** 群組內角色（owner／member）；從 members/{uid}.role 讀。 */
  role?: 'owner' | 'member';
  /** 已讀到的訊息 seq；「已讀 n」＝其他成員中 readSeq >= message.seq 的人數。 */
  readSeq?: number;
  /** 站內身分（後端 members/{uid}.siteRole，延遲同步）；沒有時當一般用戶。 */
  siteRole?: string;
}

export interface PmGroupInfo {
  groupId: string;
  name: string;
  ownerUid: string;
  members: PmGroupMember[];
  /** 伺服器分配的氣泡色號（backend-plan §8.1）：加入時決定，之後不變。 */
  memberColors?: Record<string, number>;
}

export interface PmGroupMessage {
  id: string;
  fromUid: string;
  senderName?: string;
  senderAvatar?: string;
  body: string;
  /** 系統訊息顯示用（body 通常為空，改用 preview 顯示）。 */
  preview?: string;
  /** system＝建立、改名、加人、退出等系統訊息（置中小字）。 */
  kind?: 'text' | 'system';
  status?: 'active' | 'edited' | 'recalled';
  createdAt: unknown;
  clientMsgId?: string;
  reactions?: PmReactionMap;
  /** 訊息序號（真實後端）；用於「已讀 n」與編輯撤回判斷。 */
  seq?: number;
}

export type PmChatUnsub = () => void;
type OnError = (err: unknown) => void;

export interface PmChatApi {
  readonly available: boolean;
  reactPrivateMessage(req: { conversationId: string; messageId: string; reaction: PmReaction | null }): Promise<void>;
  subscribeGroupThreads(uid: string, onChange: (threads: PmGroupThread[]) => void, onError: OnError): PmChatUnsub;
  subscribeGroup(groupId: string, onChange: (info: PmGroupInfo | null) => void, onError: OnError): PmChatUnsub;
  subscribeGroupMessages(groupId: string, onChange: (messages: PmGroupMessage[]) => void, onError: OnError): PmChatUnsub;
  createPmGroup(req: { name: string; memberUids: string[] }): Promise<{ groupId: string }>;
  sendGroupMessage(req: { groupId: string; body: string; clientMsgId: string }): Promise<{ messageId: string }>;
  reactGroupMessage(req: { groupId: string; messageId: string; reaction: PmReaction | null }): Promise<void>;
  editGroupMessage(req: { groupId: string; messageId: string; body: string }): Promise<void>;
  recallGroupMessage(req: { groupId: string; messageId: string }): Promise<void>;
  markPmGroupRead(req: { groupId: string }): Promise<void>;
  leavePmGroup(req: { groupId: string }): Promise<void>;
  renamePmGroup(req: { groupId: string; name: string }): Promise<void>;
  addPmGroupMembers(req: { groupId: string; memberUids: string[] }): Promise<void>;
}

function unavailable(): Error {
  return Object.assign(new Error('pm chat backend not available'), { code: 'unavailable' });
}

const UNAVAILABLE: PmChatApi = {
  available: false,
  reactPrivateMessage: async () => { throw unavailable(); },
  subscribeGroupThreads: (_u, _c, onError) => { onError(unavailable()); return () => undefined; },
  subscribeGroup: (_g, _c, onError) => { onError(unavailable()); return () => undefined; },
  subscribeGroupMessages: (_g, _c, onError) => { onError(unavailable()); return () => undefined; },
  createPmGroup: async () => { throw unavailable(); },
  sendGroupMessage: async () => { throw unavailable(); },
  reactGroupMessage: async () => { throw unavailable(); },
  editGroupMessage: async () => { throw unavailable(); },
  recallGroupMessage: async () => { throw unavailable(); },
  markPmGroupRead: async () => { throw unavailable(); },
  leavePmGroup: async () => { throw unavailable(); },
  renamePmGroup: async () => { throw unavailable(); },
  addPmGroupMembers: async () => { throw unavailable(); },
};

let api: PmChatApi = UNAVAILABLE;

export function getPmChatApi(): PmChatApi {
  return api;
}

/** 換實作（後端上線、截圖台、測試）。傳 null 回到「尚未開放」。 */
export function setPmChatApi(next: PmChatApi | null): void {
  api = next ?? UNAVAILABLE;
}

/** 群組名稱：去頭尾空白、壓連續空白；空字串或超過上限回 null。 */
export function normalizePmGroupName(name: unknown): string | null {
  const safe = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!safe || safe.length > PM_GROUP_NAME_MAX) return null;
  return safe;
}
