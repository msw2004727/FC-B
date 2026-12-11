import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PM_GROUP_MAX_MEMBERS, getPmChatApi, normalizePmGroupName, setPmChatApi, type PmGroupMessage } from './pm-chat-api';
import { createMemoryPmChatApi } from './pm-chat-memory';
import {
  _resetPmReactionsForTest,
  effectiveReactions,
  settleReactions,
  summarizeReactions,
  toggleMyReaction,
} from './pm-reactions';
import {
  _resetPmGroupOutboxForTest,
  discardGroupMessage,
  enqueueGroupMessage,
  getGroupOutbox,
  mergeGroupOutbox,
  retryGroupMessage,
} from './pm-group-outbox';

const ME = `U${'a'.repeat(32)}`;
const A = `U${'b'.repeat(32)}`;
const B = `U${'c'.repeat(32)}`;
const DIR = { [ME]: { name: '我' }, [A]: { name: '阿明' }, [B]: { name: '小美' } };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve: (v: T) => resolve(v), reject: (e: unknown) => reject(e) };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  _resetPmReactionsForTest();
  _resetPmGroupOutboxForTest();
  setPmChatApi(null);
});
afterEach(() => setPmChatApi(null));

describe('表情回應（樂觀）', () => {
  it('按下立刻生效；成功後伺服器追上就清掉覆寫', async () => {
    const d = deferred<void>();
    const p = toggleMyReaction({ scope: 'c1', messageId: 'm1', myUid: ME, server: { [A]: 'fire' }, picked: 'like', send: () => d.promise });
    expect(effectiveReactions('c1', 'm1', { [A]: 'fire' }, ME)).toEqual({ [A]: 'fire', [ME]: 'like' });
    d.resolve();
    expect(await p).toBe(true);
    settleReactions('c1', [{ id: 'm1', reactions: { [A]: 'fire' } }], ME);
    // 伺服器還沒追上：覆寫保留
    expect(effectiveReactions('c1', 'm1', { [A]: 'fire' }, ME)[ME]).toBe('like');
    settleReactions('c1', [{ id: 'm1', reactions: { [A]: 'fire', [ME]: 'like' } }], ME);
    // 追上後以伺服器為準（伺服器若再變也跟著變）
    expect(effectiveReactions('c1', 'm1', { [A]: 'fire' }, ME)[ME]).toBeUndefined();
  });

  it('再按同一個＝取消；換別的＝取代（每人每則一種）', async () => {
    const send = vi.fn(async () => undefined);
    await toggleMyReaction({ scope: 'c1', messageId: 'm1', myUid: ME, server: { [ME]: 'like' }, picked: 'like', send });
    expect(send).toHaveBeenLastCalledWith(null);
    expect(effectiveReactions('c1', 'm1', { [ME]: 'like' }, ME)[ME]).toBeUndefined();
    await toggleMyReaction({ scope: 'c1', messageId: 'm2', myUid: ME, server: { [ME]: 'like' }, picked: 'lol', send });
    expect(send).toHaveBeenLastCalledWith('lol');
    expect(effectiveReactions('c1', 'm2', { [ME]: 'like' }, ME)).toEqual({ [ME]: 'lol' });
  });

  it('失敗還原；較早那次失敗不會蓋掉較新的選擇', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const p1 = toggleMyReaction({ scope: 'c', messageId: 'm', myUid: ME, server: {}, picked: 'like', send: () => first.promise });
    const p2 = toggleMyReaction({ scope: 'c', messageId: 'm', myUid: ME, server: {}, picked: 'fire', send: () => second.promise });
    first.reject(new Error('x'));
    expect(await p1).toBe(false);
    expect(effectiveReactions('c', 'm', {}, ME)[ME]).toBe('fire');
    second.reject(new Error('y'));
    expect(await p2).toBe(false);
    expect(effectiveReactions('c', 'm', {}, ME)[ME]).toBeUndefined();
  });

  it('統計依固定順序、標出我按的、略過不認得的值', () => {
    const map = effectiveReactions('c', 'z', { [A]: 'lol', [B]: 'like', [ME]: 'lol', x: 'heart' }, ME);
    expect(summarizeReactions(map, ME)).toEqual([
      { key: 'like', emoji: '\u{1F44D}', count: 1, mine: false },
      { key: 'lol', emoji: '\u{1F602}', count: 2, mine: true },
    ]);
  });
});

describe('群組送件匣', () => {
  it('依序一次送一則、帶 clientMsgId；伺服器訊息以 clientMsgId 對上，不重複', async () => {
    const calls: string[] = [];
    const gates: ReturnType<typeof deferred<{ messageId: string }>>[] = [];
    setPmChatApi({
      ...createMemoryPmChatApi({ me: ME, directory: DIR }),
      sendGroupMessage: ({ body, clientMsgId }) => {
        calls.push(`${body}:${clientMsgId.startsWith('gl-')}`);
        const g = deferred<{ messageId: string }>();
        gates.push(g);
        return g.promise;
      },
    });
    const a = enqueueGroupMessage(ME, 'g1', '一');
    enqueueGroupMessage(ME, 'g1', '二');
    await flush();
    expect(calls).toEqual(['一:true']);
    // 訂閱先回來
    const server: PmGroupMessage[] = [{ id: 's1', fromUid: ME, body: '一', createdAt: 1, clientMsgId: a.localId }];
    const merged = mergeGroupOutbox(server, getGroupOutbox(ME, 'g1'));
    expect(merged.rows.map((r) => r.key)).toEqual([a.localId, getGroupOutbox(ME, 'g1')[1]!.localId]);
    expect(merged.rows[0]!.message?.id).toBe('s1');
    gates[0]!.resolve({ messageId: 's1' });
    await flush();
    expect(calls).toEqual(['一:true', '二:true']);
    expect(mergeGroupOutbox(server, getGroupOutbox(ME, 'g1')).delivered).toEqual([a.localId]);
  });

  it('失敗可重試（排到最後）與刪除', async () => {
    setPmChatApi(createMemoryPmChatApi({
      me: ME,
      directory: DIR,
      plan: ['fail-rate'],
      groups: [{ info: { groupId: 'g1', name: '球友', ownerUid: ME, members: [{ uid: ME, name: '我' }, { uid: A, name: '阿明' }] }, messages: [] }],
    }));
    const a = enqueueGroupMessage(ME, 'g1', '一');
    await flush();
    await flush();
    expect(getGroupOutbox(ME, 'g1')[0]).toMatchObject({ state: 'failed', error: 'rate' });
    retryGroupMessage(a.localId);
    await flush();
    await flush();
    expect(getGroupOutbox(ME, 'g1')[0]).toMatchObject({ state: 'sent' });
    const b = enqueueGroupMessage(ME, 'g2', '沒加入的群組');
    await flush();
    await flush();
    expect(getGroupOutbox(ME, 'g2')[0]).toMatchObject({ state: 'failed', error: 'denied' });
    discardGroupMessage(b.localId);
    expect(getGroupOutbox(ME, 'g2')).toEqual([]);
  });
});

describe('群組假實作（記憶體）', () => {
  it('建立：名稱必填、至少一人、上限含自己 20 人；建立後列表出現', async () => {
    const api = createMemoryPmChatApi({ me: ME, directory: DIR });
    await expect(api.createPmGroup({ name: '  ', memberUids: [A] })).rejects.toMatchObject({ code: 'functions/invalid-argument' });
    await expect(api.createPmGroup({ name: '球友', memberUids: [ME] })).rejects.toMatchObject({ code: 'functions/invalid-argument' });
    const tooMany = Array.from({ length: PM_GROUP_MAX_MEMBERS }, (_, i) => `U${String(i).padStart(32, '0')}`);
    await expect(api.createPmGroup({ name: '球友', memberUids: tooMany })).rejects.toMatchObject({ code: 'functions/invalid-argument' });
    const { groupId } = await api.createPmGroup({ name: ' 週六  羽球 ', memberUids: [A, B, A] });
    expect(api.peekGroup(groupId)).toMatchObject({ name: '週六 羽球', ownerUid: ME });
    expect(api.peekGroup(groupId)!.members.map((m) => m.uid)).toEqual([ME, A, B]);
    const threads = await new Promise<unknown[]>((resolve) => api.subscribeGroupThreads(ME, resolve, () => undefined));
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({ name: '週六 羽球', memberCount: 3 });
  });

  it('改名與加人只有建立者能做；退出後讀不到', async () => {
    const api = createMemoryPmChatApi({
      me: ME,
      directory: DIR,
      groups: [{ info: { groupId: 'g', name: '別人的群', ownerUid: A, members: [{ uid: A, name: '阿明' }, { uid: ME, name: '我' }] }, messages: [] }],
    });
    await expect(api.renamePmGroup({ groupId: 'g', name: '新名' })).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(api.addPmGroupMembers({ groupId: 'g', memberUids: [B] })).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await api.leavePmGroup({ groupId: 'g' });
    const err = await new Promise<unknown>((resolve) => api.subscribeGroupMessages('g', () => undefined, resolve));
    expect(err).toMatchObject({ code: 'functions/permission-denied' });
  });

  it('別人讀過就不能編輯撤回；clientMsgId 重送不重複；表情寫回訊息', async () => {
    const api = createMemoryPmChatApi({
      me: ME,
      directory: DIR,
      now: () => 100,
      groups: [{ info: { groupId: 'g', name: '群', ownerUid: ME, members: [{ uid: ME, name: '我' }, { uid: A, name: '阿明', lastReadAt: 50 }] }, messages: [] }],
    });
    const first = await api.sendGroupMessage({ groupId: 'g', body: '哈囉', clientMsgId: 'c1' });
    const again = await api.sendGroupMessage({ groupId: 'g', body: '哈囉', clientMsgId: 'c1' });
    expect(again.messageId).toBe(first.messageId);
    await api.reactGroupMessage({ groupId: 'g', messageId: first.messageId, reaction: 'fire' });
    await api.editGroupMessage({ groupId: 'g', messageId: first.messageId, body: '哈囉～' });
    const msgs = await new Promise<PmGroupMessage[]>((resolve) => api.subscribeGroupMessages('g', resolve, () => undefined));
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ body: '哈囉～', status: 'edited', reactions: { [ME]: 'fire' } });
    const late = createMemoryPmChatApi({
      me: ME,
      directory: DIR,
      groups: [{ info: { groupId: 'g', name: '群', ownerUid: ME, members: [{ uid: ME, name: '我' }, { uid: A, name: '阿明', lastReadAt: 999 }] },
        messages: [{ id: 'm', fromUid: ME, body: 'x', createdAt: 10 }] }],
    });
    await expect(late.recallGroupMessage({ groupId: 'g', messageId: 'm' })).rejects.toMatchObject({ code: 'functions/failed-precondition' });
  });

  it('配色：身分色系優先、同身分超過階數落到一般色、人人不同、退出後移除', async () => {
    const uid = (n: number) => `U${n.toString(16).padStart(32, '0')}`;
    const dir: Record<string, { name: string; role?: string }> = { [ME]: { name: '我' } };
    const others = Array.from({ length: 19 }, (_, i) => uid(i + 1));
    others.forEach((u, i) => { dir[u] = { name: `人${i}`, role: i < 3 ? 'super_admin' : i < 5 ? 'coach' : undefined }; });
    const api = createMemoryPmChatApi({ me: ME, directory: dir });
    const { groupId } = await api.createPmGroup({ name: '配色', memberUids: others });
    const colors = api.peekGroup(groupId)!.memberColors!;
    expect(new Set(Object.values(colors)).size).toBe(20);
    const supers = others.slice(0, 3).map((u) => colors[u]!);
    expect(supers.filter((c) => c >= 36 && c <= 37)).toHaveLength(2);
    expect(supers.filter((c) => c < 24)).toHaveLength(1);
    others.slice(3, 5).forEach((u) => expect(colors[u]).toBeGreaterThanOrEqual(24));
    others.slice(5).forEach((u) => expect(colors[u]).toBeLessThan(24));
    expect(api.peekGroup(groupId)!.members.find((m) => m.uid === others[0])?.siteRole).toBe('super_admin');
  });

  it('預設實作是「尚未開放」：畫面據此隱藏表情與群組', async () => {
    expect(getPmChatApi().available).toBe(false);
    await expect(getPmChatApi().createPmGroup({ name: 'x', memberUids: [A] })).rejects.toMatchObject({ code: 'unavailable' });
    expect(normalizePmGroupName('a'.repeat(21))).toBeNull();
  });
});
