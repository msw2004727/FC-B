// 群組清單與個人閱讀進度是兩條監聽：首份結果到齊才送出，避免未讀瞬間變成整串訊息數。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hr = vi.hoisted(() => ({
  listeners: [] as Array<{
    path: string;
    next: (snap: unknown) => void;
    error: (err: unknown) => void;
    unsub: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('@/data/callables', () => ({ callFn: vi.fn() }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, path: string) => ({ path }),
  query: (base: { path: string }) => base,
  where: () => ({}),
  orderBy: () => ({}),
  limit: () => ({}),
  onSnapshot: (q: { path: string }, next: (snap: unknown) => void, error: (err: unknown) => void) => {
    const unsub = vi.fn();
    hr.listeners.push({ path: q.path, next, error, unsub });
    return unsub;
  },
}));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));

import type { PmGroupThread } from './pm-chat-api';
import { createFirestorePmChatApi } from './pm-chat-firestore';

const UID = 'U' + 'a'.repeat(32);

const snap = (docs: Array<Record<string, unknown> & { id: string }>) => ({
  docs: docs.map(({ id, ...data }) => ({ id, data: () => data })),
});
const groups = (seq: number) => snap([{ id: 'g1', groupId: 'g1', name: 'A', seq, status: 'active' }]);
const threads = (readSeq: number) => snap([{ id: 'g1', readSeq }]);

async function subscribe() {
  const got: PmGroupThread[][] = [];
  const errors: unknown[] = [];
  const off = createFirestorePmChatApi(UID).subscribeGroupThreads(UID, (list) => got.push(list), (e) => errors.push(e));
  await vi.waitFor(() => expect(hr.listeners).toHaveLength(2));
  const groupsL = hr.listeners.find((l) => l.path === 'pmGroups')!;
  const threadsL = hr.listeners.find((l) => l.path !== 'pmGroups')!;
  const unread = () => got.map((list) => list.map((item) => item.unreadCount));
  return { got, errors, off, groupsL, threadsL, unread };
}

beforeEach(() => {
  hr.listeners.length = 0;
  vi.restoreAllMocks();
});

describe('subscribeGroupThreads 首份結果', () => {
  it('進度晚到：到齊前不送出，不閃大數字', async () => {
    const s = await subscribe();
    s.groupsL.next(groups(120));
    expect(s.got).toEqual([]);
    s.threadsL.next(threads(118));
    expect(s.unread()).toEqual([[2]]);
    s.off();
  });

  it('進度先到：群組到了才送出', async () => {
    const s = await subscribe();
    s.threadsL.next(threads(1));
    expect(s.got).toEqual([]);
    s.groupsL.next(groups(3));
    expect(s.unread()).toEqual([[2]]);
    s.off();
  });

  it.each(['群組先到', '進度先失敗'])('進度讀取失敗（%s）：群組照顯示、未讀 0、不回報失敗', async (order) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await subscribe();
    if (order === '群組先到') {
      s.groupsL.next(groups(120));
      s.threadsL.error(new Error('denied'));
    } else {
      s.threadsL.error(new Error('denied'));
      s.groupsL.next(groups(120));
    }
    expect(s.unread()).toEqual([[0]]);
    expect(s.errors).toEqual([]);
    s.off();
  });

  it('進度失敗後群組更新仍送出、未讀維持 0', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await subscribe();
    s.threadsL.next(threads(1));
    s.groupsL.next(groups(3));
    s.threadsL.error(new Error('denied'));
    s.groupsL.next(groups(9));
    expect(s.unread()).toEqual([[2], [0], [0]]);
    s.off();
  });

  it('群組讀取失敗沿用既有處理，不送出清單', async () => {
    const s = await subscribe();
    const failure = new Error('denied');
    s.groupsL.error(failure);
    s.threadsL.next(threads(1));
    expect(s.errors).toEqual([failure]);
    expect(s.got).toEqual([]);
    s.off();
  });

  it('取消訂閱後不再送出', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await subscribe();
    s.groupsL.next(groups(3));
    s.off();
    expect(s.groupsL.unsub).toHaveBeenCalled();
    expect(s.threadsL.unsub).toHaveBeenCalled();
    s.threadsL.next(threads(1));
    s.threadsL.error(new Error('late'));
    s.groupsL.next(groups(5));
    expect(s.got).toEqual([]);
  });
});
