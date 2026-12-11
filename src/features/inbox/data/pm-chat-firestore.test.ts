// 私訊群組／表情 Firestore 前端實作的單元測試（施工卡 F1）。
// 只驗證：action 參數對應、未讀計算、deleted 過濾、訊息查詢帶 where('seq','>',joinedSeq)、permission-denied 收訂閱。

import { beforeEach, describe, expect, it, vi } from 'vitest';

const hr = vi.hoisted(() => ({
  callFnMock: vi.fn(),
  listeners: [] as Array<{
    q: unknown;
    next: (snap: unknown) => void;
    error: (err: unknown) => void;
    unsub: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('@/data/callables', () => ({
  callFn: hr.callFnMock,
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, path: string) => ({ __kind: 'coll', path })),
  doc: vi.fn((_db: unknown, path: string) => ({ __kind: 'doc', path })),
  query: vi.fn((base: unknown, ...clauses: unknown[]) => ({ __kind: 'query', base, clauses })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ __kind: 'where', field, op, value })),
  orderBy: vi.fn((field: string, dir: string) => ({ __kind: 'orderBy', field, dir })),
  limit: vi.fn((n: number) => ({ __kind: 'limit', n })),
  onSnapshot: vi.fn((q: unknown, next: (snap: unknown) => void, error: (err: unknown) => void) => {
    const unsub = vi.fn();
    hr.listeners.push({ q, next, error, unsub });
    return unsub;
  }),
  getDoc: vi.fn(),
}));

vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(async () => ({ db: { __db: true } })),
}));

import { createFirestorePmChatApi } from './pm-chat-firestore';

const UID = 'U' + 'a'.repeat(32);

interface FakeSnap { exists: () => boolean; id?: string; data: () => unknown }

function pathOf(q: unknown): string {
  if (!q || typeof q !== 'object') return '';
  const node = q as { __kind?: string; path?: string; base?: unknown };
  if (node.__kind === 'doc') return node.path ?? '';
  if (node.__kind === 'coll') return node.path ?? '';
  if (node.__kind === 'query') return pathOf(node.base);
  return '';
}

function clausesOf(q: unknown): unknown[] {
  if (!q || typeof q !== 'object') return [];
  const node = q as { __kind?: string; clauses?: unknown[] };
  return node.__kind === 'query' ? (node.clauses ?? []) : [];
}

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 500): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function findAll(pathSubstring: string) {
  return hr.listeners.filter((l) => pathOf(l.q).includes(pathSubstring));
}

function findOne(pathSubstring: string) {
  return hr.listeners.find((l) => pathOf(l.q).includes(pathSubstring));
}

beforeEach(() => {
  hr.callFnMock.mockReset();
  hr.listeners.length = 0;
});

describe('action mapping', () => {
  it('create sends clientOpId (8-64 chars) via pmGroupAction', async () => {
    hr.callFnMock.mockResolvedValue({ ok: true, groupId: 'pmg_new' });
    const api = createFirestorePmChatApi(UID);
    const res = await api.createPmGroup({ name: 'G', memberUids: ['Ux', 'Uy'] });
    expect(res.groupId).toBe('pmg_new');
    expect(hr.callFnMock).toHaveBeenCalledTimes(1);
    const [name, req] = hr.callFnMock.mock.calls[0]!;
    expect(name).toBe('pmGroupAction');
    const r = req as { action: string; name: string; memberUids: string[]; clientOpId: string };
    expect(r.action).toBe('create');
    expect(r.name).toBe('G');
    expect(r.memberUids).toEqual(['Ux', 'Uy']);
    expect(typeof r.clientOpId).toBe('string');
    expect(r.clientOpId.length).toBeGreaterThanOrEqual(8);
    expect(r.clientOpId.length).toBeLessThanOrEqual(64);
    expect(r.clientOpId).not.toContain('-');
  });

  it('send passes clientMsgId', async () => {
    hr.callFnMock.mockResolvedValue({ ok: true, messageId: 'm1', seq: 7 });
    const api = createFirestorePmChatApi(UID);
    const res = await api.sendGroupMessage({ groupId: 'pmg_1', body: 'hi', clientMsgId: 'abc12345' });
    expect(res.messageId).toBe('m1');
    expect(hr.callFnMock).toHaveBeenCalledWith('pmGroupAction', {
      action: 'send',
      groupId: 'pmg_1',
      body: 'hi',
      clientMsgId: 'abc12345',
    });
  });

  it('reactGroupMessage uses reactPrivateMessage with groupId as conversationId', async () => {
    hr.callFnMock.mockResolvedValue({ ok: true });
    const api = createFirestorePmChatApi(UID);
    await api.reactGroupMessage({ groupId: 'pmg_x', messageId: 'm9', reaction: 'like' });
    expect(hr.callFnMock).toHaveBeenCalledWith('reactPrivateMessage', {
      conversationId: 'pmg_x',
      messageId: 'm9',
      reaction: 'like',
    });
  });

  it('edit/recall/rename/addMembers/leave map to pmGroupAction actions', async () => {
    hr.callFnMock.mockResolvedValue({ ok: true });
    const api = createFirestorePmChatApi(UID);

    await api.editGroupMessage({ groupId: 'g', messageId: 'm', body: 'b' });
    expect(hr.callFnMock).toHaveBeenLastCalledWith('pmGroupAction', {
      action: 'edit', groupId: 'g', messageId: 'm', body: 'b',
    });

    await api.recallGroupMessage({ groupId: 'g', messageId: 'm' });
    expect(hr.callFnMock).toHaveBeenLastCalledWith('pmGroupAction', {
      action: 'recall', groupId: 'g', messageId: 'm',
    });

    await api.renamePmGroup({ groupId: 'g', name: 'N' });
    expect(hr.callFnMock).toHaveBeenLastCalledWith('pmGroupAction', {
      action: 'rename', groupId: 'g', name: 'N',
    });

    await api.addPmGroupMembers({ groupId: 'g', memberUids: ['U1', 'U2'] });
    expect(hr.callFnMock).toHaveBeenLastCalledWith('pmGroupAction', {
      action: 'addMembers', groupId: 'g', memberUids: ['U1', 'U2'],
    });

    await api.leavePmGroup({ groupId: 'g' });
    expect(hr.callFnMock).toHaveBeenLastCalledWith('pmGroupAction', {
      action: 'leave', groupId: 'g',
    });
  });

  it('markRead uses latest seq observed from group doc', async () => {
    hr.callFnMock.mockResolvedValue({ ok: true, readSeq: 42 });
    const api = createFirestorePmChatApi(UID);
    const off = api.subscribeGroup('pmg_read', () => undefined, () => undefined);
    const groupL = await waitFor(
      () => hr.listeners.find((l) => (l.q as { __kind?: string })?.__kind === 'doc'
        && pathOf(l.q) === 'pmGroups/pmg_read'),
    );
    const membersL = await waitFor(() => findOne('pmGroups/pmg_read/members'));
    const groupSnap: FakeSnap = {
      exists: () => true,
      id: 'pmg_read',
      data: () => ({ name: 'G', ownerUid: UID, seq: 42, status: 'active', memberUids: [UID] }),
    };
    groupL.next(groupSnap);
    membersL.next({ docs: [] });
    off();

    await api.markPmGroupRead({ groupId: 'pmg_read' });
    expect(hr.callFnMock).toHaveBeenLastCalledWith('pmGroupAction', {
      action: 'markRead', groupId: 'pmg_read', seq: 42,
    });
  });
});

describe('subscribeGroupThreads', () => {
  it('filters deleted groups and computes unread from seq - readSeq', async () => {
    const api = createFirestorePmChatApi(UID);
    const got: Array<Array<{ groupId: string; unreadCount?: number; lastMessageBody?: string; lastSenderName?: string }>> = [];
    const off = api.subscribeGroupThreads(UID, (t) => got.push(t), () => undefined);

    const groupsL = await waitFor(() => findOne('pmGroups'));
    const threadsL = await waitFor(() => findOne(`users/${UID}/pmGroupThreads`));

    const snap = (docs: Array<{ id: string; data: unknown }>) => ({
      docs: docs.map((d) => ({ id: d.id, data: () => d.data })),
    });

    groupsL.next(snap([
      {
        id: 'g1',
        data: {
          groupId: 'g1', name: 'A', memberUids: [UID], memberCount: 2, seq: 5, status: 'active',
          lastMessagePreview: 'hi', lastMessageFromName: 'X', lastMessageStatus: 'active', lastMessageAt: 100,
        },
      },
      {
        id: 'g2',
        data: {
          groupId: 'g2', name: 'B', memberUids: [UID], memberCount: 2, seq: 3, status: 'deleted',
          lastMessagePreview: 'gone', lastMessageAt: 200,
        },
      },
    ]));
    threadsL.next(snap([
      { id: 'g1', data: { groupId: 'g1', readSeq: 2, joinedSeq: 0 } },
    ]));
    off();

    const threads = got[got.length - 1]!;
    expect(threads).toHaveLength(1);
    expect(threads[0]!.groupId).toBe('g1');
    expect(threads[0]!.unreadCount).toBe(3); // 5 - 2
    expect(threads[0]!.lastMessageBody).toBe('hi');
    expect(threads[0]!.lastSenderName).toBe('X');
  });
});

describe('subscribeGroupMessages', () => {
  it('queries with where seq > joinedSeq', async () => {
    const fs = await import('firebase/firestore') as unknown as { getDoc: ReturnType<typeof vi.fn> };
    fs.getDoc.mockResolvedValue({ exists: () => true, data: () => ({ joinedSeq: 10 }) });

    const api = createFirestorePmChatApi(UID);
    const got: Array<Array<{ id: string; seq?: number }>> = [];
    const off = api.subscribeGroupMessages('pmg_1', (m) => got.push(m), () => undefined);

    const msgL = await waitFor(() => findOne('pmGroups/pmg_1/messages'));
    const clauses = clausesOf(msgL.q);
    expect(clauses).toEqual(expect.arrayContaining([
      expect.objectContaining({ __kind: 'where', field: 'seq', op: '>', value: 10 }),
    ]));

    msgL.next({
      docs: [
        { id: 'm3', data: () => ({ id: 'm3', seq: 12, fromUid: 'Z', body: 'c', type: 'text' }) },
        { id: 'm2', data: () => ({ id: 'm2', seq: 11, fromUid: 'Z', body: 'b', type: 'text' }) },
      ],
    });
    off();

    const msgs = got[got.length - 1]!;
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.seq).toBe(11); // 反轉成舊→新
    expect(msgs[1]!.seq).toBe(12);
  });

  it('unsubscribes on permission-denied', async () => {
    const fs = await import('firebase/firestore') as unknown as { getDoc: ReturnType<typeof vi.fn> };
    fs.getDoc.mockResolvedValue({ exists: () => true, data: () => ({ joinedSeq: 0 }) });

    const api = createFirestorePmChatApi(UID);
    const errors: unknown[] = [];
    const off = api.subscribeGroupMessages('pmg_1', () => undefined, (e) => errors.push(e));

    const msgL = await waitFor(() => findOne('pmGroups/pmg_1/messages'));
    const err = Object.assign(new Error('denied'), { code: 'permission-denied' });
    msgL.error(err);

    expect(errors).toHaveLength(1);
    expect(msgL.unsub).toHaveBeenCalled();
    off();
  });
});
