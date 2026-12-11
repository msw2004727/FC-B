// 私訊樂觀送出：送件匣佇列與畫面合併（成功替換、失敗重試、訂閱先到不重複、順序）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PmMessage } from './pm-repo';

const repo = vi.hoisted(() => ({ sendPrivateMessage: vi.fn() }));
vi.mock('./pm-repo', () => repo);

import {
  _resetPmOutboxForTest,
  classifyPmSendError,
  discardPm,
  enqueuePm,
  getOutbox,
  mergeOutbox,
  pruneDelivered,
  retryPm,
} from './pm-outbox';

const ME = `U${'b'.repeat(32)}`;
const PEER = `U${'a'.repeat(32)}`;
const isOwn = (m: PmMessage): boolean => m.direction === 'out';
const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function out(id: string, body: string): PmMessage {
  return { id, messageId: id, direction: 'out', fromUid: ME, body, createdAt: 1 };
}

beforeEach(() => {
  _resetPmOutboxForTest();
  repo.sendPrivateMessage.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('pm-outbox', () => {
  it('成功：按下就有傳送中氣泡；伺服器訊息回來後以 messageId 對上、沿用同一個 key、不重複', async () => {
    const d = deferred<{ conversationId: string; messageId: string }>();
    repo.sendPrivateMessage.mockReturnValueOnce(d.promise);
    const item = enqueuePm(ME, PEER, 'hello', ['old1']);
    expect(getOutbox(ME, PEER)).toEqual([expect.objectContaining({ state: 'sending', body: 'hello' })]);
    expect(repo.sendPrivateMessage).toHaveBeenCalledWith(PEER, 'hello', expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/));

    let merged = mergeOutbox([out('old1', 'hi')], getOutbox(ME, PEER), isOwn);
    expect(merged.rows.map((r) => r.key)).toEqual(['old1', item.localId]);

    d.resolve({ conversationId: 'c', messageId: 'srv1' });
    await flush();
    expect(getOutbox(ME, PEER)[0]).toEqual(expect.objectContaining({ state: 'sent', messageId: 'srv1' }));

    merged = mergeOutbox([out('old1', 'hi'), out('srv1', 'hello')], getOutbox(ME, PEER), isOwn);
    expect(merged.rows).toHaveLength(2);
    expect(merged.rows[1]).toEqual(expect.objectContaining({ key: item.localId, item: null }));
    expect(merged.delivered).toEqual([item.localId]);

    pruneDelivered(merged.delivered);
    expect(getOutbox(ME, PEER)).toEqual([]);
    // 移出送件匣後 key 仍穩定（不會換成 srv1 造成節點重建）。
    merged = mergeOutbox([out('old1', 'hi'), out('srv1', 'hello')], [], isOwn);
    expect(merged.rows[1]!.key).toBe(item.localId);
  });

  it('訂閱比 Callable 先回來：以內文對上，不會兩則並存；畫面上原有的同內文訊息不會被誤認', async () => {
    const d = deferred<{ conversationId: string; messageId: string }>();
    repo.sendPrivateMessage.mockReturnValueOnce(d.promise);
    const item = enqueuePm(ME, PEER, 'ok', ['earlier']);

    // 只有送出前就在的同內文訊息：不能對上。
    let merged = mergeOutbox([out('earlier', 'ok')], getOutbox(ME, PEER), isOwn);
    expect(merged.rows.map((r) => r.key)).toEqual(['earlier', item.localId]);

    // 新的伺服器訊息先到（Callable 還沒回）：樂觀氣泡藏起來、伺服器訊息沿用它的 key。
    merged = mergeOutbox([out('earlier', 'ok'), out('srv9', 'ok')], getOutbox(ME, PEER), isOwn);
    expect(merged.rows.map((r) => r.key)).toEqual(['earlier', item.localId]);
    expect(merged.rows[1]!.message?.id).toBe('srv9');
    expect(merged.delivered).toEqual([]);

    d.resolve({ conversationId: 'c', messageId: 'srv9' });
    await flush();
    merged = mergeOutbox([out('earlier', 'ok'), out('srv9', 'ok')], getOutbox(ME, PEER), isOwn);
    expect(merged.rows).toHaveLength(2);
    expect(merged.delivered).toEqual([item.localId]);
  });

  it('失敗：標記失敗並分類錯誤；重試排到最後再送，成功後變已送達', async () => {
    repo.sendPrivateMessage
      .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'functions/resource-exhausted' }))
      .mockResolvedValueOnce({ conversationId: 'c', messageId: 'b1' })
      .mockResolvedValueOnce({ conversationId: 'c', messageId: 'a1' });
    const a = enqueuePm(ME, PEER, 'A');
    const b = enqueuePm(ME, PEER, 'B');
    await flush();
    await flush();
    const [first, second] = getOutbox(ME, PEER);
    expect(first).toEqual(expect.objectContaining({ localId: a.localId, state: 'failed', error: 'rate' }));
    // 失敗的不擋後面的。
    expect(second).toEqual(expect.objectContaining({ localId: b.localId, state: 'sent', messageId: 'b1' }));

    retryPm(a.localId);
    const afterRetry = getOutbox(ME, PEER);
    expect(afterRetry.map((i) => i.localId)).toEqual([b.localId, a.localId]);
    expect(afterRetry[1]).toEqual(expect.objectContaining({ state: 'sending' }));
    expect(afterRetry[1]!.error).toBeUndefined();
    await flush();
    expect(getOutbox(ME, PEER)[1]).toEqual(expect.objectContaining({ state: 'sent', messageId: 'a1' }));
    expect(repo.sendPrivateMessage.mock.calls.map((c) => c[1])).toEqual(['A', 'B', 'A']);
  });

  it('刪除：只刪失敗的那則', async () => {
    repo.sendPrivateMessage.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'permission-denied' }));
    const a = enqueuePm(ME, PEER, 'A');
    await flush();
    expect(getOutbox(ME, PEER)[0]!.error).toBe('denied');
    discardPm(a.localId);
    expect(getOutbox(ME, PEER)).toEqual([]);
  });

  it('順序：多則連送一次只送一則，依按下順序', async () => {
    const ds = [deferred<{ conversationId: string; messageId: string }>(), deferred<{ conversationId: string; messageId: string }>(), deferred<{ conversationId: string; messageId: string }>()];
    ds.forEach((d) => repo.sendPrivateMessage.mockReturnValueOnce(d.promise));
    enqueuePm(ME, PEER, '1');
    enqueuePm(ME, PEER, '2');
    enqueuePm(ME, PEER, '3');
    await flush();
    expect(repo.sendPrivateMessage).toHaveBeenCalledTimes(1);
    expect(repo.sendPrivateMessage).toHaveBeenLastCalledWith(PEER, '1', expect.any(String));
    ds[0]!.resolve({ conversationId: 'c', messageId: 'm1' });
    await flush();
    expect(repo.sendPrivateMessage).toHaveBeenCalledTimes(2);
    expect(repo.sendPrivateMessage).toHaveBeenLastCalledWith(PEER, '2', expect.any(String));
    ds[1]!.resolve({ conversationId: 'c', messageId: 'm2' });
    await flush();
    expect(repo.sendPrivateMessage).toHaveBeenLastCalledWith(PEER, '3', expect.any(String));
    ds[2]!.resolve({ conversationId: 'c', messageId: 'm3' });
    await flush();
    expect(getOutbox(ME, PEER).map((i) => i.body)).toEqual(['1', '2', '3']);
    expect(getOutbox(ME, PEER).every((i) => i.state === 'sent')).toBe(true);
  });

  it('送件匣依登入者分開：換帳號看不到別人的', () => {
    repo.sendPrivateMessage.mockReturnValue(new Promise(() => {}));
    enqueuePm(ME, PEER, 'mine');
    expect(getOutbox(`U${'c'.repeat(32)}`, PEER)).toEqual([]);
  });

  it('錯誤分類沿用原本三種', () => {
    expect(classifyPmSendError({ code: 'functions/resource-exhausted' })).toBe('rate');
    expect(classifyPmSendError({ code: 'functions/permission-denied' })).toBe('denied');
    expect(classifyPmSendError(new Error('boom'))).toBe('other');
  });
});
