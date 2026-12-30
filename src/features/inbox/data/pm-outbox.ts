// 私訊樂觀送出（2026-12-11 站長：送了就馬上出現在對話框，狀態顯示「傳送中」）。
//
// 取代：對話框原本等 sendPrivateMessage（Callable）完成、再等訂閱回推才顯示，送出鈕整段鎖住。
// - 送件匣放模組層：關掉對話框也會送完；同一工作階段再打開同一人，還在傳送／失敗的仍看得到。
// - 全站一條序列佇列：一次只送一則，依按下順序送，多則連送不亂序。失敗的不擋後面的；重試會排到最後。
// - 對上伺服器訊息：Callable 回傳 messageId 後以 id 對上；訂閱比 Callable 先回來時，
//   以「送出當下畫面上沒有、自己送的、內文相同」的第一則對上，先藏起樂觀氣泡，不會兩則並存。
// - 不讀 Firestore、不另寫資料：唯一的寫入仍是原本的 Callable。

import { useEffect, useState } from 'preact/hooks';

import { serverHoldCode, type ServerHoldCode } from '@/features/text-check/server-hold';

import { sendPrivateMessage, type PmMessage } from './pm-repo';

export type PmOutboxState = 'sending' | 'sent' | 'failed';
/** blocked／revise＝內容被伺服器擋下，重送也不會過，畫面不給重試。 */
export type PmSendErrorKind = ServerHoldCode | 'rate' | 'denied' | 'other';

export interface PmOutboxItem {
  localId: string;
  owner: string;
  peerUid: string;
  body: string;
  /** 送出時的冪等鍵；重試沿用同一個（後端 deduped 用）。 */
  clientMsgId: string;
  /** 按下送出的時間（毫秒）；重試會更新。 */
  createdAt: number;
  state: PmOutboxState;
  messageId?: string;
  error?: PmSendErrorKind;
  /** 按下送出當下，畫面上已有的伺服器訊息 id；內文比對時排除，避免對到更早的同內文訊息。 */
  baseline: ReadonlySet<string>;
}

/** 產生 clientMsgId（8～64 字、[A-Za-z0-9_-]）；優先 crypto.randomUUID。 */
function makeClientMsgId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID().replace(/-/g, '');
  }
  const raw = Date.now().toString(36) + Math.random().toString(36).slice(2);
  return raw.length >= 8 ? raw.slice(0, 32) : raw.padEnd(8, '0');
}

function clientMsgIdOf(message: PmMessage): string {
  const v = (message as { clientMsgId?: unknown }).clientMsgId;
  return typeof v === 'string' ? v : '';
}

export interface PmRow {
  /** 穩定 key：被樂觀氣泡換掉的伺服器訊息沿用樂觀氣泡的 key，DOM 不重建、不閃。 */
  key: string;
  message: PmMessage | null;
  item: PmOutboxItem | null;
}

let items: PmOutboxItem[] = [];
/** 伺服器 messageId → 樂觀氣泡 localId（整個工作階段保留，讓 key 一直穩定）。 */
const aliases = new Map<string, string>();
const listeners = new Set<() => void>();
let draining = false;
let seq = 0;

function emit(): void {
  Array.from(listeners).forEach((fn) => {
    try {
      fn();
    } catch (err) {
      console.error('[pm-outbox] listener failed', err);
    }
  });
}

function patch(localId: string, next: Partial<PmOutboxItem>): void {
  let changed = false;
  items = items.map((item) => {
    if (item.localId !== localId) return item;
    changed = true;
    return { ...item, ...next };
  });
  if (changed) emit();
}

function errorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    return String((err as { code?: unknown }).code ?? '');
  }
  return '';
}

/** 內容被擋下只看 details.code；其餘沿用原本的分類：resource-exhausted／permission-denied／其他。 */
export function classifyPmSendError(err: unknown): PmSendErrorKind {
  const hold = serverHoldCode(err);
  if (hold) return hold;
  const code = errorCode(err);
  if (code.includes('resource-exhausted')) return 'rate';
  if (code.includes('permission-denied')) return 'denied';
  return 'other';
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    for (;;) {
      const next = items.find((item) => item.state === 'sending');
      if (!next) break;
      try {
        const res = await sendPrivateMessage(next.peerUid, next.body, next.clientMsgId);
        const messageId = String(res?.messageId ?? '');
        if (messageId) aliases.set(messageId, next.localId);
        patch(next.localId, { state: 'sent', ...(messageId ? { messageId } : {}) });
      } catch (err) {
        console.warn('[pm-outbox] send failed', err);
        patch(next.localId, { state: 'failed', error: classifyPmSendError(err) });
      }
    }
  } finally {
    draining = false;
  }
}

function kick(): void {
  drain().catch((err) => console.warn('[pm-outbox] queue stopped', err));
}

/** 排入一則（body 需已 trim、長度已檢查）；立即回傳樂觀氣泡。 */
export function enqueuePm(
  owner: string,
  peerUid: string,
  body: string,
  baselineIds: Iterable<string> = [],
): PmOutboxItem {
  seq += 1;
  const item: PmOutboxItem = {
    localId: `local-${Date.now().toString(36)}-${seq}`,
    owner,
    peerUid,
    body,
    clientMsgId: makeClientMsgId(),
    createdAt: Date.now(),
    state: 'sending',
    baseline: new Set(baselineIds),
  };
  items = [...items, item];
  emit();
  kick();
  return item;
}

/** 失敗的重送：排到最後（照按下重試的順序送）。 */
export function retryPm(localId: string): void {
  const item = items.find((i) => i.localId === localId);
  if (!item || item.state !== 'failed') return;
  const rest = items.filter((i) => i.localId !== localId);
  const next: PmOutboxItem = { ...item, state: 'sending', createdAt: Date.now() };
  delete next.error;
  items = [...rest, next];
  emit();
  kick();
}

/** 刪掉失敗的那則（只在本機，伺服器本來就沒有）。 */
export function discardPm(localId: string): void {
  const before = items.length;
  items = items.filter((i) => !(i.localId === localId && i.state === 'failed'));
  if (items.length !== before) emit();
}

/** 已送達且伺服器訊息已出現的樂觀氣泡移出送件匣（key 仍由 aliases 保留）。 */
export function pruneDelivered(localIds: Iterable<string>): void {
  const drop = new Set(localIds);
  if (drop.size === 0) return;
  const before = items.length;
  items = items.filter((i) => !(drop.has(i.localId) && i.state === 'sent'));
  if (items.length !== before) emit();
}

/** 關閉對話框：已送達的清掉（重開時由訂閱補上），傳送中與失敗的留著。 */
export function pruneSentFor(owner: string, peerUid: string): void {
  const before = items.length;
  items = items.filter((i) => !(i.owner === owner && i.peerUid === peerUid && i.state === 'sent'));
  if (items.length !== before) emit();
}

export function getOutbox(owner: string, peerUid: string): PmOutboxItem[] {
  return items.filter((i) => i.owner === owner && i.peerUid === peerUid);
}

export function subscribeOutbox(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function usePmOutbox(owner: string, peerUid: string): PmOutboxItem[] {
  const [list, setList] = useState<PmOutboxItem[]>(() => getOutbox(owner, peerUid));
  useEffect(() => {
    const sync = (): void => setList(getOutbox(owner, peerUid));
    sync();
    return subscribeOutbox(sync);
  }, [owner, peerUid]);
  return list;
}

function messageIdOf(message: PmMessage): string {
  return String(message.messageId || message.id || message._docId || '');
}

/**
 * 伺服器訊息（舊→新）＋送件匣 → 畫面列。
 * 對上的樂觀氣泡藏起來、伺服器訊息沿用它的 key；沒對上的依送出順序接在最後。
 * 回傳的 delivered 是「已送達且已對上」的 localId，可交給 pruneDelivered。
 */
export function mergeOutbox(
  server: PmMessage[],
  pending: PmOutboxItem[],
  isOwn: (message: PmMessage) => boolean,
): { rows: PmRow[]; delivered: string[] } {
  const serverIds = new Set(server.map(messageIdOf).filter(Boolean));
  const claimed = new Map<string, string>();
  const hidden = new Set<string>();
  const delivered: string[] = [];

  pending.forEach((item) => {
    if (item.messageId && serverIds.has(item.messageId)) {
      claimed.set(item.messageId, item.localId);
      hidden.add(item.localId);
      if (item.state === 'sent') delivered.push(item.localId);
    }
  });

  pending.forEach((item) => {
    if (hidden.has(item.localId) || item.state !== 'sending' || item.messageId) return;
    // 後端支援 clientMsgId 時最可靠：直接以冪等鍵對上。
    if (item.clientMsgId) {
      const cmMatch = server.find((message) => {
        const id = messageIdOf(message);
        if (!id || claimed.has(id)) return false;
        return clientMsgIdOf(message) === item.clientMsgId;
      });
      if (cmMatch) {
        claimed.set(messageIdOf(cmMatch), item.localId);
        hidden.add(item.localId);
        return;
      }
    }
    // 退回內文比對（舊版後端還沒回 clientMsgId）。
    const match = server.find((message) => {
      const id = messageIdOf(message);
      if (!id || claimed.has(id) || item.baseline.has(id)) return false;
      const alias = aliases.get(id);
      if (alias && alias !== item.localId) return false;
      return isOwn(message) && String(message.body ?? '').trim() === item.body;
    });
    if (!match) return;
    claimed.set(messageIdOf(match), item.localId);
    hidden.add(item.localId);
  });

  const rows: PmRow[] = server.map((message, index) => {
    const id = messageIdOf(message);
    return {
      key: (id && (claimed.get(id) ?? aliases.get(id))) || id || `message-${index}`,
      message,
      item: null,
    };
  });
  pending.forEach((item) => {
    if (!hidden.has(item.localId)) rows.push({ key: item.localId, message: null, item });
  });
  return { rows, delivered };
}

export function _resetPmOutboxForTest(): void {
  items = [];
  aliases.clear();
  listeners.clear();
  draining = false;
  seq = 0;
}
