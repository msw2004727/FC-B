// 截圖台：收件匣共用資料流換成固定資料（兩則系統信＋私訊對話列表）。
import type { InboxStoreState } from '../../features/inbox/data/inbox-store';
import { ME, THREADS } from './data';

export * from '../../features/inbox/data/inbox-store';

const NOW = Date.now();
function msg(id: string, ms: number, title: string, body: string) {
  return {
    id, _docId: id, type: 'system', typeName: '系統', title, body, preview: body,
    time: '', createdAt: { seconds: Math.floor(ms / 1000), nanoseconds: 0, toMillis: () => ms },
    read: true, readAt: null, senderName: '系統', fromUid: 'system', actionType: null, actionStatus: null, meta: null,
  };
}

const STATE = {
  uid: ME,
  messages: [
    msg('sys_1', NOW - 3600_000, '活動提醒', '你報名的週六羽球場明天 19:00 開始。'),
    msg('sys_2', NOW - 2 * 86_400_000, '系統', '歡迎使用 ToosterX。'),
  ],
  messagesStatus: 'ready',
  threads: THREADS,
  threadsStatus: 'ready',
} as unknown as InboxStoreState;

export function useInboxStore(): InboxStoreState {
  return STATE;
}
export function getInboxStoreState(): InboxStoreState {
  return STATE;
}
export function subscribeInboxStore(): () => void {
  return () => undefined;
}
export function ensureInboxStore(): void {}
export function startInboxStore(): void {}
export function stopInboxStore(): void {}
export function retryInboxMessages(): void {}
export function retryInboxThreads(): void {}
export function beginOptimisticInboxRead(): (ok: boolean) => void {
  return () => undefined;
}
export function beginOptimisticPmRead(): (ok: boolean) => void {
  return () => undefined;
}
