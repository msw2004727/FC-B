// 截圖台：收件匣資料流換成固定訊息（好友申請：待回覆／已同意／已過期；關注通知；一則一般系統信）。
import type { InboxStoreState } from '../../features/inbox/data/inbox-store';
import { ME, P } from './store';

export * from '../../features/inbox/data/inbox-store';

const NOW = Date.now();
const DAY = 86_400_000;
const at = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanoseconds: 0, toMillis: () => ms });
const time = (ms: number) => {
  const d = new Date(ms + 8 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

function msg(id: string, ms: number, extra: Record<string, unknown>) {
  return {
    id, _docId: id, type: 'system', typeName: '系統', time: time(ms), createdAt: at(ms), read: false, readAt: null,
    senderName: '系統', fromUid: 'system', actionType: null, actionStatus: null, meta: null, ...extra,
  };
}

const MESSAGES = [
  msg('frq_pending', NOW - 2 * 3600_000, {
    title: '好友申請', body: '林小雨 想加你為好友', preview: '林小雨 想加你為好友', senderName: '林小雨', fromUid: P.rain,
    actionType: 'friend_request', actionStatus: 'pending', meta: { requestId: 'frq_a', fromUid: P.rain, expiresAt: NOW + 14 * DAY },
  }),
  msg('flw_20261208', NOW - 5 * 3600_000, {
    typeName: '關注', title: '關注通知', body: '小美 等 3 人關注了你', preview: '小美 等 3 人關注了你',
    meta: { count: 3, followers: [{ uid: P.mei, n: '小美' }, { uid: P.coach, n: '陳教練' }, { uid: P.yuki, n: 'Yuki' }] },
  }),
  msg('frq_done', NOW - 3 * DAY, {
    title: '好友申請', body: '阿明 想加你為好友', preview: '阿明 想加你為好友', senderName: '阿明', fromUid: P.ming, read: true,
    actionType: 'friend_request', actionStatus: 'approved', meta: { requestId: 'frq_b', fromUid: P.ming, expiresAt: NOW + 11 * DAY },
  }),
  msg('frq_expired', NOW - 20 * DAY, {
    title: '好友申請', body: '王大同 想加你為好友', preview: '王大同 想加你為好友', senderName: '王大同', fromUid: P.out, read: true,
    actionType: 'friend_request', actionStatus: 'pending', meta: { requestId: 'frq_c', fromUid: P.out, expiresAt: NOW - 6 * DAY },
  }),
  msg('sys_1', NOW - 4 * DAY, { title: '活動提醒', body: '你報名的週六羽球場明天 19:00 開始。', preview: '你報名的週六羽球場明天 19:00 開始。', read: true }),
];

const STATE = {
  uid: ME,
  messages: MESSAGES,
  messagesStatus: 'ready',
  threads: [],
  threadsStatus: 'ready',
} as unknown as InboxStoreState;

export function useInboxStore(): InboxStoreState {
  return STATE;
}
export function getInboxStoreState(): InboxStoreState {
  return STATE;
}
export function ensureInboxStore(): void {}
export function startInboxStore(): void {}
export function retryInboxMessages(): void {}
export function retryInboxThreads(): void {}
export function beginOptimisticInboxRead(): (ok: boolean) => void {
  return () => undefined;
}
