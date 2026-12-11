// 私訊改版截圖台的假資料（只給本機截圖，不參與正式 build）。人名與 UID 全是假的（沿用 friends-harness/store 的 P）。
import { ME, P } from '../friends-harness/store';

export { ME, P };

const MIN = 60_000;
const DAY = 86_400_000;

/** 仿 Firestore Timestamp（有 toDate／toMillis），讓改前改後的時間格式各走各的原程式。 */
export class FakeTs {
  constructor(private readonly ms: number) {}
  toMillis(): number { return this.ms; }
  toDate(): Date { return new Date(this.ms); }
  get seconds(): number { return Math.floor(this.ms / 1000); }
}

function today(h: number, m: number): number {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.getTime();
}
const NOW = Date.now();
// 截圖時間固定在「今天 09:00 之後」才合理；早於 09:40 就整組往前一天，避免出現未來時間。
const BASE = NOW < today(9, 40) ? -DAY : 0;
const at = (h: number, m: number, dayOffset = 0): FakeTs => new FakeTs(today(h, m) + BASE + dayOffset * DAY);

export const CONVERSATION_ID = `pm_${ME < P.ming ? ME : P.ming}_${ME < P.ming ? P.ming : ME}`;

type Msg = Record<string, unknown>;
function m(id: string, own: boolean, body: string, ts: FakeTs, extra: Msg = {}): Msg {
  return {
    id, _docId: id, messageId: id, conversationId: CONVERSATION_ID,
    fromUid: own ? ME : P.ming, toUid: own ? P.ming : ME,
    direction: own ? 'out' : 'in', senderName: own ? '我自己' : '阿明',
    body, status: 'active', read: true, peerRead: own, createdAt: ts, ...extra,
  };
}

/** 舊 → 新。 */
export const MESSAGES: Msg[] = [
  m('pm1', false, '週六羽球場還有位子嗎？', at(21, 40, -1)),
  m('pm2', true, '還有兩個，我幫你留一個', at(21, 42, -1)),
  m('pm3', false, '太好了！那我帶新球過去', at(9, 15)),
  m('pm4', false, '場地還是上次那間嗎', at(9, 16)),
  m('pm5', true, '對，地址在這 https://maps.example.com/court-7 ，七號場', at(9, 20)),
  m('pm6', false, '', at(9, 24), { status: 'recalled' }),
  m('pm7', true, '另外提醒一下，這次是混雙分組，大家到了先在場邊熱身，七點半準時開打；球拍可以借，但請自備室內鞋，場館規定不能穿外出鞋進場。', at(9, 31), { status: 'edited', peerRead: false }),
];

// 第二版：非好友（小美：我關注她、還不是好友）的 1:1 對話，含表情回應。
export const MEI_CONVERSATION_ID = `pm_${ME < P.mei ? ME : P.mei}_${ME < P.mei ? P.mei : ME}`;
function mm(id: string, own: boolean, body: string, ts: FakeTs, extra: Msg = {}): Msg {
  return {
    id, _docId: id, messageId: id, conversationId: MEI_CONVERSATION_ID,
    fromUid: own ? ME : P.mei, toUid: own ? P.mei : ME,
    direction: own ? 'out' : 'in', senderName: own ? '我自己' : '小美',
    body, status: 'active', read: true, peerRead: own, createdAt: ts, ...extra,
  };
}
export const MEI_MESSAGES: Msg[] = [
  mm('mm1', false, '你好！上次活動拍的照片可以傳給我嗎？', at(20, 10, -1)),
  mm('mm2', true, '可以啊，我整理一下晚點傳', at(20, 12, -1), { reactions: { [P.mei]: 'like' } }),
  mm('mm3', false, '謝謝你上次的教學影片', at(8, 2), { reactions: { [ME]: 'fire' } }),
  mm('mm4', false, '反手那段超有用，學到了', at(8, 3), { reactions: { [ME]: 'lol', [P.mei]: 'lol' } }),
  mm('mm5', true, '哈哈有幫到就好', at(8, 20), { peerRead: false }),
];

export const PEER_LONG_BODY = '下次換我訂場，順便問一下你們俱樂部最近是不是有在招收新成員，我朋友也想一起來打，程度大概是初中階';

export const THREADS: Msg[] = [
  { id: CONVERSATION_ID, conversationId: CONVERSATION_ID, peerUid: P.ming, peerName: '阿明', lastMessageBody: MESSAGES[6]!.body, lastMessageStatus: 'active', lastMessageAt: at(9, 31), unreadCount: 0 },
  { id: 'pm_t_betty', conversationId: 'pm_t_betty', peerUid: P.betty, peerName: 'Betty Chen', lastMessageBody: PEER_LONG_BODY, lastMessageStatus: 'active', lastMessageAt: at(9, 5), unreadCount: 2 },
  { id: 'pm_t_long', conversationId: 'pm_t_long', peerUid: P.longName, peerName: '羽球打到天亮的阿哲同學', lastMessageBody: '收到！', lastMessageStatus: 'active', lastMessageAt: at(22, 10, -1), unreadCount: 1 },
  { id: 'pm_t_hank', conversationId: 'pm_t_hank', peerUid: P.hank, peerName: '黃志豪', lastMessageBody: '', lastMessageStatus: 'recalled', lastMessageAt: at(18, 0, -3), unreadCount: 0 },
  { id: MEI_CONVERSATION_ID, conversationId: MEI_CONVERSATION_ID, peerUid: P.mei, peerName: '小美', lastMessageBody: '哈哈有幫到就好', lastMessageStatus: 'active', lastMessageAt: at(8, 20), unreadCount: 0 },
  { id: 'pm_t_coach', conversationId: 'pm_t_coach', peerUid: P.coach, peerName: '陳教練', lastMessageBody: '週三的課改到晚上八點', lastMessageStatus: 'active', lastMessageAt: at(20, 30, -6), unreadCount: 0 },
  // 對方沒有名字（舊資料）：改前列表會退回顯示 UID。
  { id: 'pm_t_noname', conversationId: 'pm_t_noname', peerUid: P.stranger, lastMessageBody: '你好，請問活動還能報名嗎', lastMessageStatus: 'active', lastMessageAt: at(7, 48), unreadCount: 1 },
  // 12-11「其他」頁籤：不是好友也沒關注的人先私訊（截圖台好友圖裡沒有 P.rain）。
  { id: 'pm_t_rain', conversationId: 'pm_t_rain', peerUid: P.rain, peerName: '林小雨', lastMessageBody: '你好，請問週六晚上的場還有位子嗎？我和朋友兩個人', lastMessageStatus: 'active', lastMessageAt: at(10, 12), unreadCount: 1 },
];

// 第二版：群組（記憶體假實作的種子）。時間用毫秒數字。
const ms = (h: number, m: number, d = 0): number => at(h, m, d).toMillis();
const member = (uid: string, name: string, readAt = 0, siteRole?: string) => ({ uid, name, lastReadAt: readAt, ...(siteRole ? { siteRole } : {}) });
export const GROUP_SEEDS = [
  {
    info: {
      groupId: 'pmg_sat', name: '週六羽球固定團', ownerUid: ME,
      members: [
        member(ME, '我自己', ms(9, 40)), member(P.ming, '阿明', ms(9, 30)), member(P.betty, 'Betty Chen', ms(9, 30), 'admin'),
        member(P.hank, '黃志豪', ms(9, 30), 'captain'), member(P.longName, '羽球打到天亮的阿哲同學', ms(8, 0)), member(P.ann, '安安', 0, 'captain'),
      ],
      // 伺服器分配的色號（backend-plan §8.1）：一般色 0–23、captain 27–29、admin 33–35。
      memberColors: { [ME]: 5, [P.ming]: 3, [P.betty]: 33, [P.hank]: 27, [P.longName]: 12, [P.ann]: 28 },
    },
    messages: [
      { id: 'g1', fromUid: 'system', kind: 'system', body: '我自己 建立了群組', createdAt: ms(21, 0, -1) },
      { id: 'g2', fromUid: P.ming, senderName: '阿明', body: '這週六一樣七點？', createdAt: ms(21, 5, -1) },
      { id: 'g3', fromUid: P.betty, senderName: 'Betty Chen', body: '我可以，帶兩罐新球', createdAt: ms(21, 7, -1), reactions: { [ME]: 'like' } },
      { id: 'g4', fromUid: ME, senderName: '我自己', body: '好，場地訂好了，B 館 3、4 號場', createdAt: ms(9, 10), reactions: { [P.ming]: 'like', [P.betty]: 'like', [P.hank]: 'fire' } },
      { id: 'g5', fromUid: P.hank, senderName: '黃志豪', body: '我會晚 15 分鐘到', createdAt: ms(9, 12) },
      { id: 'g6', fromUid: P.hank, senderName: '黃志豪', body: '先幫我熱身哈哈', createdAt: ms(9, 12), reactions: { [ME]: 'lol', [P.ming]: 'lol' } },
      { id: 'g7', fromUid: P.longName, senderName: '羽球打到天亮的阿哲同學', body: '我朋友也想來，程度大概初中階，可以多帶一個人嗎？', createdAt: ms(9, 20) },
      { id: 'g8', fromUid: ME, senderName: '我自己', body: '可以，人數還夠', createdAt: ms(9, 25) },
      { id: 'g9', fromUid: P.ann, senderName: '安安', body: '我帶球拍袋，大家的拍子可以先放我這', createdAt: ms(9, 28) },
      { id: 'g10', fromUid: P.ming, senderName: '阿明', body: '收到', createdAt: ms(9, 31) },
    ],
    unread: 0,
  },
  {
    info: {
      groupId: 'pmg_coach', name: '陳教練週三課', ownerUid: P.coach,
      members: [member(P.coach, '陳教練', ms(20, 30, -6), 'coach'), member(ME, '我自己', ms(20, 0, -6)), member(P.mei, '小美', 0), member(P.yuki, 'Yuki', 0)],
      memberColors: { [P.coach]: 24, [ME]: 9, [P.mei]: 18, [P.yuki]: 7 },
    },
    messages: [
      { id: 'c1', fromUid: 'system', kind: 'system', body: '陳教練 建立了群組', createdAt: ms(19, 0, -7) },
      { id: 'c2', fromUid: P.coach, senderName: '陳教練', body: '週三的課改到晚上八點，地點不變，記得帶水和毛巾', createdAt: ms(20, 30, -1) },
    ],
    unread: 2,
  },
  {
    info: {
      groupId: 'pmg_run', name: '晨跑小隊', ownerUid: ME,
      members: [member(ME, '我自己', ms(7, 0, -2)), member(P.joe, '周杰', 0), member(P.lee, '李大華', 0)],
      memberColors: { [ME]: 2, [P.joe]: 16, [P.lee]: 21 },
    },
    messages: [
      { id: 'r1', fromUid: 'system', kind: 'system', body: '我自己 建立了群組', createdAt: ms(7, 0, -2) },
    ],
    unread: 0,
  },
];
