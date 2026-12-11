// 群組訊息樂觀送出：和 1:1 的 pm-outbox 同一套行為（立即出現「傳送中」、序列佇列保序、失敗可重試／刪除、關閉也送完）。
// 差別：群組訊息帶 clientMsgId（＝樂觀氣泡的 localId），伺服器訊息以它對上，不必比對內文；重送同一個 clientMsgId 伺服器會去重。

import { useEffect, useState } from 'preact/hooks';

import { getPmChatApi, type PmGroupMessage } from './pm-chat-api';
import { classifyPmSendError, type PmOutboxState, type PmSendErrorKind } from './pm-outbox';

export interface PmGroupOutboxItem {
  localId: string;
  owner: string;
  groupId: string;
  body: string;
  createdAt: number;
  state: PmOutboxState;
  messageId?: string;
  error?: PmSendErrorKind;
}

export interface PmGroupRow {
  key: string;
  message: PmGroupMessage | null;
  item: PmGroupOutboxItem | null;
}

let items: PmGroupOutboxItem[] = [];
const listeners = new Set<() => void>();
let draining = false;
let seq = 0;

function emit(): void {
  Array.from(listeners).forEach((fn) => {
    try {
      fn();
    } catch (err) {
      console.error('[pm-group-outbox] listener failed', err);
    }
  });
}

function patch(localId: string, next: Partial<PmGroupOutboxItem>): void {
  let changed = false;
  items = items.map((item) => {
    if (item.localId !== localId) return item;
    changed = true;
    return { ...item, ...next };
  });
  if (changed) emit();
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    for (;;) {
      const next = items.find((item) => item.state === 'sending');
      if (!next) break;
      try {
        const res = await getPmChatApi().sendGroupMessage({
          groupId: next.groupId,
          body: next.body,
          clientMsgId: next.localId,
        });
        const messageId = String(res?.messageId ?? '');
        patch(next.localId, { state: 'sent', ...(messageId ? { messageId } : {}) });
      } catch (err) {
        console.warn('[pm-group-outbox] send failed', err);
        patch(next.localId, { state: 'failed', error: classifyPmSendError(err) });
      }
    }
  } finally {
    draining = false;
  }
}

function kick(): void {
  drain().catch((err) => console.warn('[pm-group-outbox] queue stopped', err));
}

/** 排入一則（body 需已 trim、長度已檢查）。 */
export function enqueueGroupMessage(owner: string, groupId: string, body: string): PmGroupOutboxItem {
  seq += 1;
  const item: PmGroupOutboxItem = {
    localId: `gl-${Date.now().toString(36)}-${seq}`,
    owner,
    groupId,
    body,
    createdAt: Date.now(),
    state: 'sending',
  };
  items = [...items, item];
  emit();
  kick();
  return item;
}

export function retryGroupMessage(localId: string): void {
  const item = items.find((i) => i.localId === localId);
  if (!item || item.state !== 'failed') return;
  const next: PmGroupOutboxItem = { ...item, state: 'sending', createdAt: Date.now() };
  delete next.error;
  items = [...items.filter((i) => i.localId !== localId), next];
  emit();
  kick();
}

export function discardGroupMessage(localId: string): void {
  const before = items.length;
  items = items.filter((i) => !(i.localId === localId && i.state === 'failed'));
  if (items.length !== before) emit();
}

/** 伺服器訊息已出現的已送達項目移出（key 由 clientMsgId 保持穩定）。 */
export function pruneGroupDelivered(localIds: Iterable<string>): void {
  const drop = new Set(localIds);
  if (drop.size === 0) return;
  const before = items.length;
  items = items.filter((i) => !(drop.has(i.localId) && i.state === 'sent'));
  if (items.length !== before) emit();
}

/** 關閉群組對話框：已送達的清掉；傳送中與失敗的留著。 */
export function pruneGroupSentFor(owner: string, groupId: string): void {
  const before = items.length;
  items = items.filter((i) => !(i.owner === owner && i.groupId === groupId && i.state === 'sent'));
  if (items.length !== before) emit();
}

export function getGroupOutbox(owner: string, groupId: string): PmGroupOutboxItem[] {
  return items.filter((i) => i.owner === owner && i.groupId === groupId);
}

export function useGroupOutbox(owner: string, groupId: string): PmGroupOutboxItem[] {
  const [list, setList] = useState<PmGroupOutboxItem[]>(() => getGroupOutbox(owner, groupId));
  useEffect(() => {
    const sync = (): void => setList(getGroupOutbox(owner, groupId));
    sync();
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, [owner, groupId]);
  return list;
}

/** 伺服器訊息（舊→新）＋送件匣 → 畫面列。對上的樂觀氣泡藏起來，伺服器訊息以 clientMsgId 當 key，DOM 不重建。 */
export function mergeGroupOutbox(
  server: PmGroupMessage[],
  pending: PmGroupOutboxItem[],
): { rows: PmGroupRow[]; delivered: string[] } {
  const byClient = new Set(server.map((m) => m.clientMsgId).filter(Boolean) as string[]);
  const byId = new Set(server.map((m) => m.id));
  const delivered: string[] = [];
  const hidden = new Set<string>();
  pending.forEach((item) => {
    if (byClient.has(item.localId) || (item.messageId && byId.has(item.messageId))) {
      hidden.add(item.localId);
      if (item.state === 'sent') delivered.push(item.localId);
    }
  });
  const rows: PmGroupRow[] = server.map((message) => ({
    key: message.clientMsgId || message.id,
    message,
    item: null,
  }));
  pending.forEach((item) => {
    if (!hidden.has(item.localId)) rows.push({ key: item.localId, message: null, item });
  });
  return { rows, delivered };
}

export function _resetPmGroupOutboxForTest(): void {
  items = [];
  listeners.clear();
  draining = false;
  seq = 0;
}
