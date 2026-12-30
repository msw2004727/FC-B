import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCommentPayload,
  buildLikePayload,
  buildLikerSummary,
  buildReplyPayload,
  canManageComments,
  canReplyToComment,
  commentEventEndMs,
  deleteEventComment,
  eventCommentTimeLabel,
  eventCommentTimeMs,
  isCommentPermissionDenied,
  isEventCommentsClosed,
  loadEventComments,
  mapComment,
  normalizeLikeCount,
  normalizeLikers,
  setEventCommentReplyLocked,
  submitEventComment,
  submitEventCommentReply,
  writeEventCommentLike,
  _resetEventCommentsForTest,
  type CommentContext,
} from './event-comments';
import { getEventCommentAuthor } from './identity-snapshot';
import { reportClientError } from '@/core/error-report';
import {
  _resetCommentBadgeForTest,
  clearCommentBadgeCacheForEvent,
  requestCommentCount,
  type CommentBadgeQuery,
} from './comment-badge';

const mock = vi.hoisted(() => ({
  getFirebase: vi.fn(),
  addDoc: vi.fn(),
  updateDoc: vi.fn(),
  setDoc: vi.fn(),
  deleteDoc: vi.fn(),
  getDocs: vi.fn(),
  getCountFromServer: vi.fn(),
  getDoc: vi.fn(),
  runTransaction: vi.fn(),
  txGet: vi.fn(),
  txSet: vi.fn(),
  txUpdate: vi.fn(),
  txDelete: vi.fn(),
}));

vi.mock('@/data/firebase', () => ({
  getFirebase: mock.getFirebase,
}));
vi.mock('@/core/error-report', () => ({ reportClientError: vi.fn() }));
vi.mock('firebase/firestore', () => ({
  collection: (parent: { path?: string }, ...parts: string[]) => ({
    path: [parent.path, ...parts].filter(Boolean).join('/'),
  }),
  doc: (parent: { path?: string }, ...parts: string[]) => ({
    path: [parent.path, ...parts].filter(Boolean).join('/'),
  }),
  query: (ref: { path: string }, ...constraints: unknown[]) => ({ ...ref, constraints }),
  where: (...args: unknown[]) => ({ where: args }),
  or: (...args: unknown[]) => ({ or: args }),
  and: (...args: unknown[]) => ({ and: args }),
  limit: (n: number) => ({ limit: n }),
  orderBy: (...args: unknown[]) => ({ orderBy: args }),
  serverTimestamp: () => 'server-time',
  addDoc: mock.addDoc,
  updateDoc: mock.updateDoc,
  setDoc: mock.setDoc,
  deleteDoc: mock.deleteDoc,
  getDocs: mock.getDocs,
  getCountFromServer: mock.getCountFromServer,
  getDoc: mock.getDoc,
  runTransaction: mock.runTransaction,
}));

const context: CommentContext = {
  event: { id: 'public-event', creatorUid: 'host', delegateUids: ['delegate'], date: '2099/01/01 10:00~11:00' },
  eventDocId: 'different-document',
  viewer: { uid: 'member', displayName: '小明', pictureUrl: '', roleLevel: 0 },
};
const author = getEventCommentAuthor(context.viewer);

/** B2-04：徽章改 count() 聚合，一次徽章讀取＝兩筆聚合（可見範圍、其中已刪除）。 */
function countSnap(count: number) {
  return { data: () => ({ count }) };
}
const badgeReads = () => mock.getCountFromServer.mock.calls.length / 2;

function snap(id: string, data: Record<string, unknown>) {
  return { id, data: () => data, exists: () => true };
}

beforeEach(() => {
  // 超量回報每台裝置每天一次（limit-report）：每案清掉，避免前一案的紀錄把後一案的回報吞掉而假綠（Opus P3-1）。
  localStorage.clear();
  vi.resetAllMocks();
  _resetCommentBadgeForTest();
  _resetEventCommentsForTest();
  mock.getFirebase.mockResolvedValue({ db: {} });
  mock.addDoc.mockResolvedValue({});
  mock.updateDoc.mockResolvedValue(undefined);
  mock.setDoc.mockResolvedValue(undefined);
  mock.deleteDoc.mockResolvedValue(undefined);
  mock.getDocs.mockResolvedValue({ docs: [] });
  mock.getCountFromServer.mockResolvedValue(countSnap(0));
  mock.getDoc.mockResolvedValue({ exists: () => false });
  mock.runTransaction.mockImplementation(async (
    _db: unknown,
    fn: (tx: {
      get: typeof mock.txGet;
      set: typeof mock.txSet;
      update: typeof mock.txUpdate;
      delete: typeof mock.txDelete;
    }) => Promise<void>,
  ) => fn({
    get: mock.txGet, set: mock.txSet, update: mock.txUpdate, delete: mock.txDelete,
  }));
});

describe('M-093 純函式', () => {
  it('管理 helper 與 A 一致，不把 captainUid 當管理者', () => {
    expect(canManageComments(context)).toBe(false);
    for (const uid of ['host', 'delegate']) {
      expect(canManageComments({ ...context, viewer: { uid, roleLevel: 0 } })).toBe(true);
    }
    expect(canManageComments({ ...context, viewer: { uid: 'admin', roleLevel: 4 } })).toBe(true);
    expect(canManageComments({ ...context, viewer: { uid: null, roleLevel: 5 } })).toBe(false);
    expect(canManageComments({
      ...context, event: { captainUid: 'member' },
    })).toBe(false);
    expect(canManageComments({
      ...context, event: { delegates: [{ uid: 'member' }] },
    })).toBe(true);
  });

  it('取消、結束時間與跨日；未解析日期不擅自關閉', () => {
    const end = Date.parse('2099-01-01T11:00:00+08:00');
    expect(commentEventEndMs(context.event.date)).toBe(end);
    expect(isEventCommentsClosed(context.event, end)).toBe(true);
    expect(isEventCommentsClosed(context.event, end - 1)).toBe(false);
    expect(isEventCommentsClosed({ status: 'cancelled' })).toBe(true);
    expect(isEventCommentsClosed(null)).toBe(true);
    expect(isEventCommentsClosed({ date: 'invalid', status: 'ended' })).toBe(false);
    expect(commentEventEndMs('2099/01/01 23:00~01:00'))
      .toBe(Date.parse('2099-01-02T01:00:00+08:00'));
    expect(commentEventEndMs('2099/01/01 23:00~2099/01/03 01:00'))
      .toBe(Date.parse('2099-01-03T01:00:00+08:00'));
  });

  it('時間、計數與 liker 正規化', () => {
    expect(eventCommentTimeMs({ seconds: 3, nanoseconds: 9000000 })).toBe(3009);
    expect(eventCommentTimeMs({ toMillis: () => 123 })).toBe(123);
    expect(eventCommentTimeMs({ toMillis: () => { throw new Error(); } })).toBe(0);
    expect(eventCommentTimeMs('invalid')).toBe(0);
    expect(eventCommentTimeLabel(new Date(2099, 0, 2, 3, 4))).toBe('01/02 03:04');
    expect(normalizeLikeCount(-3)).toBe(0);
    expect(normalizeLikeCount('4.9')).toBe(4);
    expect(normalizeLikeCount('invalid', 2)).toBe(2);
    expect(normalizeLikers([{ uid: 'u', name: '名' }, { uid: 'u' }, {}]))
      .toEqual([{ uid: 'u', authorName: '名', authorPhoto: '' }]);
    expect(normalizeLikers(Array.from({ length: 40 }, (_, n) => ({ uid: String(n) })))).toHaveLength(32);
    expect(buildLikerSummary(author)).toEqual({ uid: 'member', authorName: '小明', authorPhoto: '' });
    expect(isCommentPermissionDenied({ code: 'permission-denied' })).toBe(true);
    expect(isCommentPermissionDenied({ message: 'Insufficient permissions' })).toBe(true);
    expect(isCommentPermissionDenied(new Error('offline'))).toBe(false);
  });

  it('軟刪除保留佔位，回覆條件共用', () => {
    const comment = mapComment('c', { deleted: true, recentLikers: [{ uid: 'member' }] }, 'member');
    expect(comment.deleted).toBe(true);
    expect(comment.likeCount).toBe(1);
    expect(comment.likedByMe).toBe(true);
    expect(canReplyToComment(context.event, comment)).toBe(false);
    expect(canReplyToComment(context.event, { ...comment, deleted: false })).toBe(true);
    expect(canReplyToComment(context.event, { ...comment, deleted: false, replyLocked: true })).toBe(false);
  });
});

describe('M-093 讀取', () => {
  it('一般使用者公開／本人查詢去重，按時間排序，軟刪除不讀回覆', async () => {
    mock.getDocs
      .mockResolvedValueOnce({ docs: [
        snap('c1', { visibility: 'public', createdAt: 10, deleted: true }),
        snap('c2', { visibility: 'public', createdAt: 20, likeCount: 0 }),
      ] })
      .mockResolvedValueOnce({ docs: [
        snap('c2', { visibility: 'public', createdAt: 20, likeCount: 0 }),
        snap('c3', { visibility: 'private', createdAt: 30, likeCount: 0 }),
      ] });
    const result = await loadEventComments(context);
    expect(result.map((entry) => entry.id)).toEqual(['c3', 'c2', 'c1']);
    expect(mock.getDocs.mock.calls[0]?.[0]).toMatchObject({
      path: 'events/different-document/comments',
      constraints: [{ where: ['visibility', '==', 'public'] }, { limit: 61 }],
    });
    expect(mock.getDocs.mock.calls[1]?.[0]).toMatchObject({
      constraints: [{ where: ['authorUid', '==', 'member'] }, { limit: 31 }],
    });
    expect(mock.getDocs.mock.calls.some(([ref]) =>
      (ref as { path: string }).path.endsWith('/c1/replies'))).toBe(false);
  });

  it('公開留言超過 60 則：只取 60 則並送固定內容的錯誤回報（不帶 uid、活動代號、留言）', async () => {
    vi.mocked(reportClientError).mockClear();
    const many = Array.from({ length: 61 }, (_, i) => snap(`p${i}`, { visibility: 'public', createdAt: i, likeCount: 0, deleted: true }));
    mock.getDocs
      .mockResolvedValueOnce({ docs: many })
      .mockResolvedValueOnce({ docs: [] });
    const result = await loadEventComments(context);
    expect(result).toHaveLength(60);
    expect(vi.mocked(reportClientError)).toHaveBeenCalledTimes(1);
    const [ctx, err] = vi.mocked(reportClientError).mock.calls[0] ?? [];
    expect(ctx).toBe('event-comments-limit');
    expect((err as Error).message).toBe('comments exceed 60');
  });

  it('管理者 limit 80；第二身份回覆保留公開快照；摘要外本人讚仍讀 likes/uid', async () => {
    mock.getDocs
      .mockResolvedValueOnce({ docs: [snap('c', { likeCount: 40, recentLikers: [] })] })
      .mockResolvedValueOnce({ docs: [snap('r', {
        likeCount: 40,
        recentLikers: [],
        authorName: '私人名稱',
        identitySnapshot: { identityId: 'secondary', displayName: '官方', avatarUrl: '' },
      })] });
    mock.getDoc.mockResolvedValue({ exists: () => true });
    const result = await loadEventComments({
      ...context, viewer: { ...context.viewer, roleLevel: 4 },
    });
    expect(mock.getDocs.mock.calls[0]?.[0]).toMatchObject({ constraints: [{ limit: 81 }] });
    expect(result[0]?.replies[0]).toMatchObject({ authorName: '官方', likedByMe: true });
    expect(mock.getDoc).toHaveBeenCalledWith({
      path: 'events/different-document/comments/c/replies/r/likes/member',
    });
  });

  it('本人留言超過 30 則、管理者超過 80 則：各只取上限並送固定內容的錯誤回報', async () => {
    vi.mocked(reportClientError).mockClear();
    const own = Array.from({ length: 31 }, (_, i) => snap(`o${i}`, { visibility: 'private', createdAt: i, likeCount: 0, deleted: true }));
    mock.getDocs
      .mockResolvedValueOnce({ docs: [] })
      .mockResolvedValueOnce({ docs: own });
    expect(await loadEventComments(context)).toHaveLength(30);
    expect(vi.mocked(reportClientError).mock.calls.map(([c, e]) => [c, (e as Error).message]))
      .toEqual([['event-comments-limit', 'comments exceed 30']]);

    vi.mocked(reportClientError).mockClear();
    const all = Array.from({ length: 81 }, (_, i) => snap(`m${i}`, { visibility: 'public', createdAt: i, likeCount: 0, deleted: true }));
    mock.getDocs.mockResolvedValueOnce({ docs: all });
    expect(await loadEventComments({ ...context, viewer: { ...context.viewer, roleLevel: 4 } })).toHaveLength(80);
    expect(vi.mocked(reportClientError).mock.calls.map(([c, e]) => [c, (e as Error).message]))
      .toEqual([['event-comments-limit', 'comments exceed 80']]);
  });

  it('一般會員：公開 60＋本人 30 都沒超過各自上限，去重後 90 則 → 只留最新 80 則並送回報（顧問 §3.719）', async () => {
    vi.mocked(reportClientError).mockClear();
    const pub = Array.from({ length: 60 }, (_, i) => snap(`p${i}`, { visibility: 'public', createdAt: 100 + i, likeCount: 0, deleted: true }));
    const own = Array.from({ length: 30 }, (_, i) => snap(`o${i}`, { visibility: 'private', createdAt: i, likeCount: 0, deleted: true }));
    mock.getDocs
      .mockResolvedValueOnce({ docs: pub })
      .mockResolvedValueOnce({ docs: own });
    expect(await loadEventComments(context)).toHaveLength(80);
    expect(vi.mocked(reportClientError).mock.calls.map(([c, e]) => [c, (e as Error).message]))
      .toEqual([['event-comments-limit', 'merged comments exceed 80']]);

    vi.mocked(reportClientError).mockClear();
    localStorage.clear(); // 前半段已記下 merged 那則；不清的話誤報也會被每日去重吞掉
    const overlap = pub.slice(0, 20).map((d) => d);
    mock.getDocs
      .mockResolvedValueOnce({ docs: pub })
      .mockResolvedValueOnce({ docs: overlap });
    expect(await loadEventComments(context)).toHaveLength(60);
    expect(vi.mocked(reportClientError)).not.toHaveBeenCalled();
  });

  it('回覆超過 20 則：查詢 limit 21、只留 20 則並送固定內容的錯誤回報', async () => {
    vi.mocked(reportClientError).mockClear();
    const replies = Array.from({ length: 21 }, (_, i) => snap(`r${i}`, { createdAt: i, likeCount: 0, recentLikers: [] }));
    mock.getDocs
      .mockResolvedValueOnce({ docs: [snap('c', { likeCount: 0, recentLikers: [] })] })
      .mockResolvedValueOnce({ docs: replies })
      .mockResolvedValue({ docs: [] });
    const result = await loadEventComments({ ...context, viewer: { ...context.viewer, roleLevel: 4 } });
    const repliesCall = mock.getDocs.mock.calls.find(([ref]) => (ref as { path: string }).path.endsWith('/c/replies'));
    expect(repliesCall?.[0]).toMatchObject({ constraints: [{ limit: 21 }] });
    expect(result[0]?.replies).toHaveLength(20);
    expect(vi.mocked(reportClientError).mock.calls.map(([c, e]) => [c, (e as Error).message]))
      .toEqual([['event-comment-replies-limit', 'replies exceed 20']]);
  });

  it('未登入依 A 不發送 Rules 必拒的查詢', async () => {
    expect(await loadEventComments({ ...context, viewer: { uid: null, roleLevel: 0 } })).toEqual([]);
    expect(mock.getFirebase).not.toHaveBeenCalled();
  });
});

describe('M-093 寫入 payload', () => {
  it('留言逐欄；public ID 與文件路徑分離；permission-denied 才去掉摘要重送', async () => {
    mock.addDoc.mockRejectedValueOnce({ code: 'permission-denied' });
    await submitEventComment(context, ' 留言 ', true);
    const first = mock.addDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(first).toEqual({
      eventId: 'public-event', authorUid: 'member', authorName: '小明', authorPhoto: '',
      identitySnapshot: { identityId: 'main', displayName: '小明', avatarUrl: '' },
      body: '留言', visibility: 'private', replyLocked: false, deleted: false,
      replyCount: 0, likeCount: 0, recentLikers: [], createdAt: 'server-time', updatedAt: 'server-time',
    });
    expect(mock.addDoc.mock.calls[0]?.[0]).toEqual({ path: 'events/different-document/comments' });
    const { replyCount: _r, likeCount: _l, recentLikers: _ls, ...legacy } = first;
    expect(mock.addDoc.mock.calls[1]?.[1]).toEqual(legacy);
    mock.addDoc.mockRejectedValueOnce(new Error('offline'));
    await expect(submitEventComment(context, '留言', false)).rejects.toThrow('offline');
    expect(mock.addDoc).toHaveBeenCalledTimes(3);
  });

  it('回覆逐欄與 legacy 退路；不新增 replyCount 寫入', async () => {
    mock.addDoc.mockRejectedValueOnce({ code: 'permission-denied' });
    await submitEventCommentReply(context, mapComment('c', {}, 'member'), ' 回覆 ');
    expect(mock.addDoc.mock.calls[0]?.[0]).toEqual({
      path: 'events/different-document/comments/c/replies',
    });
    expect(mock.addDoc.mock.calls[0]?.[1]).toMatchObject({
      eventId: 'public-event', commentId: 'c', authorUid: 'member',
      body: '回覆', deleted: false, likeCount: 0, recentLikers: [],
    });
    expect(mock.addDoc.mock.calls[1]?.[1]).not.toHaveProperty('likeCount');
    expect(mock.addDoc.mock.calls[1]?.[1]).not.toHaveProperty('recentLikers');
    expect(mock.updateDoc).not.toHaveBeenCalled();
  });

  it('寫入前檢查 UID、長度及回覆鎖定', async () => {
    await expect(submitEventComment({ ...context, viewer: { uid: null, roleLevel: 0 } }, 'x', false))
      .rejects.toThrow('請先登入');
    await expect(submitEventComment(context, '', false)).rejects.toThrow('請輸入留言');
    await expect(submitEventComment(context, 'x'.repeat(301), false)).rejects.toThrow('留言最多 300 字');
    await expect(submitEventCommentReply(context, mapComment('c', {}, ''), 'x'.repeat(101)))
      .rejects.toThrow('回覆最多 100 字');
    await expect(submitEventCommentReply(context, mapComment('c', { replyLocked: true }, ''), 'x'))
      .rejects.toThrow('權限不足');
    expect(mock.getFirebase).not.toHaveBeenCalled();
  });

  it('按讚與取消讚在同一 transaction 更新摘要', async () => {
    mock.txGet
      .mockResolvedValueOnce(snap('c', { likeCount: 0, recentLikers: [] }))
      .mockResolvedValueOnce({ exists: () => false });
    await writeEventCommentLike(context, 'c', true);
    expect(mock.txSet.mock.calls[0]?.[1]).toEqual({
      eventId: 'public-event', commentId: 'c', uid: 'member',
      authorName: '小明', authorPhoto: '', createdAt: 'server-time',
    });
    expect(mock.txUpdate.mock.calls[0]?.[1]).toEqual({
      likeCount: 1, recentLikers: [buildLikerSummary(author)], updatedAt: 'server-time',
    });
    mock.txGet
      .mockResolvedValueOnce(snap('c', { likeCount: 1, recentLikers: [buildLikerSummary(author)] }))
      .mockResolvedValueOnce({ exists: () => true });
    await writeEventCommentLike(context, 'c', false);
    expect(mock.txDelete).toHaveBeenCalledWith({ path: 'events/different-document/comments/c/likes/member' });
    expect(mock.txUpdate.mock.calls[1]?.[1]).toEqual({
      likeCount: 0, recentLikers: [], updatedAt: 'server-time',
    });
  });

  it('回覆讚 fallback 保留 replyId，第二次拒絕移除作者快照', async () => {
    mock.runTransaction.mockRejectedValueOnce({ code: 'permission-denied' });
    mock.setDoc.mockRejectedValueOnce({ code: 'permission-denied' });
    await writeEventCommentLike(context, 'c', true, 'r');
    expect(mock.setDoc.mock.calls[1]).toEqual([
      { path: 'events/different-document/comments/c/replies/r/likes/member' },
      { eventId: 'public-event', commentId: 'c', replyId: 'r', uid: 'member', createdAt: 'server-time' },
    ]);
  });

  it('既存讚 update 被 Rules 拒絕時，以本人文件存在判定已成功', async () => {
    mock.runTransaction.mockRejectedValueOnce({ code: 'permission-denied' });
    mock.setDoc.mockRejectedValue({ code: 'permission-denied' });
    mock.getDoc.mockResolvedValueOnce({ exists: () => true });
    await expect(writeEventCommentLike(context, 'c', true)).resolves.toBeUndefined();
  });

  it('管理動作共用 helper，軟刪除欄位與 A 相同', async () => {
    await expect(setEventCommentReplyLocked(context, 'c', true)).rejects.toThrow('權限不足');
    await expect(deleteEventComment(context, 'c')).rejects.toThrow('權限不足');
    const manager = { ...context, viewer: { uid: 'host', roleLevel: 0 } };
    await setEventCommentReplyLocked(manager, 'c', true);
    expect(mock.updateDoc.mock.calls[0]?.[1]).toEqual({ replyLocked: true, updatedAt: 'server-time' });
    await deleteEventComment(manager, 'c', 'r');
    expect(mock.updateDoc.mock.calls[1]).toEqual([
      { path: 'events/different-document/comments/c/replies/r' },
      { deleted: true, deletedByUid: 'host', deletedAt: 'server-time', updatedAt: 'server-time', body: '' },
    ]);
    expect(mock.deleteDoc).not.toHaveBeenCalled();
  });

  it.each([
    ['留言', ''],
    ['回覆', 'r'],
  ])('刪除%s的 payload 正好 5 個鍵，內文為空字串', async (_label, replyId) => {
    await deleteEventComment({ ...context, viewer: { uid: 'host', roleLevel: 0 } }, 'c', replyId);
    const payload = mock.updateDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['body', 'deleted', 'deletedAt', 'deletedByUid', 'updatedAt']);
    expect(payload.body).toBe('');
    expect(payload.deleted).toBe(true);
  });

  it('payload builder 不接受任意欄位，回覆與讚形狀各自獨立', async () => {
    const fs = await import('firebase/firestore');
    const time = fs.serverTimestamp();
    expect(buildCommentPayload('e', author, 'b', false, time, time)).not.toHaveProperty('commentId');
    expect(buildReplyPayload('e', 'c', author, 'b', time, time)).not.toHaveProperty('replyLocked');
    expect(buildLikePayload('e', 'c', author, time, 'r', true)).toEqual({
      eventId: 'e', commentId: 'c', replyId: 'r', uid: 'member', createdAt: 'server-time',
    });
  });
});

describe('M-093 留言徽章失效', () => {
  const query: CommentBadgeQuery = {
    cacheKey: 'public-event|member|manage',
    eventId: 'public-event',
    eventDocId: 'different-document',
    event: context.event,
    viewerUid: 'member',
    viewerRoleLevel: 4,
  };

  it('移除事件全部範圍快取，下一次重新查詢', async () => {
    await requestCommentCount(query).promise;
    await requestCommentCount(query).promise;
    expect(badgeReads()).toBe(1);
    clearCommentBadgeCacheForEvent('public-event');
    await requestCommentCount(query).promise;
    expect(badgeReads()).toBe(2);
  });

  it('清除期間尚未完成的查詢不能回填舊快取', async () => {
    let resolve!: (value: ReturnType<typeof countSnap>) => void;
    mock.getCountFromServer.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const first = requestCommentCount(query).promise;
    await vi.waitFor(() => expect(badgeReads()).toBe(1));
    clearCommentBadgeCacheForEvent(query.eventId);
    resolve(countSnap(1));
    await first;
    await requestCommentCount(query).promise;
    expect(badgeReads()).toBe(2);
  });
});

describe('T-054c CM1～CM3', () => {
  it('CM1 結束當下關閉；無結束用起點', () => {
    const event = { date: '2026/10/19 11:00~13:00' };
    expect(isEventCommentsClosed(event, Date.parse('2026-10-19T12:59:59.999+08:00'))).toBe(false);
    expect(isEventCommentsClosed(event, Date.parse('2026-10-19T13:00:00+08:00'))).toBe(true);
    expect(commentEventEndMs('2026/10/19 11:00')).toBe(Date.parse('2026-10-19T11:00:00+08:00'));
    expect(commentEventEndMs('2026/10/19')).toBeNull();
  });

  it('CM2 跨日 +24h，結束等於起點不加一天', () => {
    expect(commentEventEndMs('2026/12/31 23:00~01:00')).toBe(Date.parse('2027-01-01T01:00:00+08:00'));
    expect(commentEventEndMs('2026/10/19 11:00~11:00')).toBe(Date.parse('2026-10-19T11:00:00+08:00'));
  });

  it('CM3 完整日期結束即使早於起點也不自動加一天', () => {
    expect(commentEventEndMs('2026/10/19 23:00~2026/10/21 01:00')).toBe(Date.parse('2026-10-21T01:00:00+08:00'));
    expect(commentEventEndMs('2026/10/19 23:00~2026/10/19 01:00')).toBe(Date.parse('2026-10-19T01:00:00+08:00'));
  });

  it('刻意與舊版不同：結束時間無效（~24:00／~25:00）整體回 null，留言不自動關閉（舊版進位到隔天；表單產生不出此值）', () => {
    const nextDay = Date.parse('2026-10-20T00:00:00+08:00');
    expect(commentEventEndMs('2026/10/19 11:00~24:00')).toBeNull();
    expect(commentEventEndMs('2026/10/19 11:00~25:00')).toBeNull();
    expect(isEventCommentsClosed({ date: '2026/10/19 11:00~24:00', status: 'open' }, nextDay)).toBe(false);
    expect(isEventCommentsClosed({ date: '2026/10/19 11:00~25:00', status: 'open' }, nextDay)).toBe(false);
  });
});

describe('SPEED-2-11a 留言讀取', () => {
  it('空留言不讀回覆與讚', async () => {
    mock.getDocs.mockResolvedValue({ docs: [] });
    await expect(loadEventComments(context)).resolves.toEqual([]);
    expect(mock.getDocs).toHaveBeenCalledTimes(2);
    expect(mock.getDoc).not.toHaveBeenCalled();
  });

  it('留言查詢失敗會拋出，清掉進行中請求後重試會再讀（L-08）', async () => {
    mock.getDocs.mockRejectedValueOnce(new Error('offline'));
    await expect(loadEventComments(context)).rejects.toThrow('offline');
    const afterFailure = mock.getDocs.mock.calls.length;
    mock.getDocs.mockResolvedValue({ docs: [] });
    await expect(loadEventComments(context)).resolves.toEqual([]);
    expect(mock.getDocs.mock.calls.length).toBeGreaterThan(afterFailure);
  });

  it('同一把鑰匙的進行中讀取只打一輪查詢', async () => {
    mock.getDocs.mockResolvedValue({ docs: [] });
    await Promise.all([loadEventComments(context), loadEventComments(context)]);
    expect(mock.getDocs).toHaveBeenCalledTimes(2);
  });

  it('單筆回覆失敗仍回傳留言', async () => {
    mock.getDocs.mockImplementation((ref: { path: string }) => {
      if (ref.path.endsWith('/bad/replies')) return Promise.reject(new Error('reply down'));
      if (ref.path.endsWith('/comments')) {
        return Promise.resolve({ docs: [
          snap('ok', { visibility: 'public', createdAt: 2, likeCount: 0, recentLikers: [] }),
          snap('bad', { visibility: 'public', createdAt: 1, likeCount: 0, recentLikers: [] }),
        ] });
      }
      return Promise.resolve({ docs: [] });
    });
    const result = await loadEventComments(context);
    expect(result.map((entry) => entry.id)).toEqual(['ok', 'bad']);
    expect(result.find((entry) => entry.id === 'bad')?.replies).toEqual([]);
  });

  it('送出留言後，進行中的讀取不會讓下一次沿用', async () => {
    const pending: Array<(value: { docs: [] }) => void> = [];
    mock.getDocs.mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
    const first = loadEventComments(context);
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    const callsBefore = mock.getDocs.mock.calls.length;
    await submitEventComment(context, '新留言', false);
    mock.getDocs.mockResolvedValue({ docs: [] });
    const second = loadEventComments(context);
    for (const resolve of pending) resolve({ docs: [] });
    await first;
    await second;
    expect(mock.getDocs.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('一進入就同時讀回覆與留言讚，不等回覆全部回來', async () => {
    let releaseReply: (value: { docs: [] }) => void = () => {};
    mock.getDocs.mockImplementation((ref: { path: string }) => {
      if (ref.path.endsWith('/replies')) {
        return new Promise((resolve) => { releaseReply = resolve; });
      }
      if (ref.path.endsWith('/comments')) {
        return Promise.resolve({ docs: [
          snap('c', { visibility: 'public', createdAt: 1, likeCount: 1, recentLikers: [] }),
        ] });
      }
      return Promise.resolve({ docs: [] });
    });
    const pending = loadEventComments(context);
    await vi.waitFor(() => expect(mock.getDoc).toHaveBeenCalledWith({
      path: 'events/different-document/comments/c/likes/member',
    }));
    releaseReply({ docs: [] });
    await expect(pending).resolves.toHaveLength(1);
  });
});

describe('SPEED-2-11a 徽章同頁批次', () => {
  function badgeQuery(eventId: string, uid = 'member', roleLevel = 4): CommentBadgeQuery {
    const scope = roleLevel >= 4 ? 'manage' : 'member';
    return {
      cacheKey: `${eventId}|${uid}|${scope}`,
      eventId,
      eventDocId: `doc-${eventId}`,
      event: { id: eventId },
      viewerUid: uid,
      viewerRoleLevel: roleLevel,
    };
  }

  it('同一輪重複的活動只讀一次，空結果寫入快取', async () => {
    const query = badgeQuery('alpha');
    const first = requestCommentCount(query);
    const second = requestCommentCount(query);
    await expect(Promise.all([first.promise, second.promise])).resolves.toEqual([0, 0]);
    expect(badgeReads()).toBe(1);
    await requestCommentCount(query).promise;
    expect(badgeReads()).toBe(1);
  });

  it('同一輪不同活動各自讀取', async () => {
    await Promise.all([
      requestCommentCount(badgeQuery('alpha')).promise,
      requestCommentCount(badgeQuery('beta')).promise,
    ]);
    expect(badgeReads()).toBe(2);
  });

  it('取消後立刻再要只讀一次', async () => {
    const query = badgeQuery('alpha');
    const first = requestCommentCount(query);
    const settled = first.promise.catch((error: unknown) => error);
    first.cancel();
    await requestCommentCount(query).promise;
    await expect(settled).resolves.toMatchObject({ message: 'comment_badge_cancelled' });
    expect(badgeReads()).toBe(1);
  });

  it('失敗不寫入快取，重試會再讀（L-08）', async () => {
    const query = badgeQuery('alpha');
    mock.getCountFromServer.mockRejectedValueOnce(new Error('offline'));
    await expect(requestCommentCount(query).promise).rejects.toThrow('offline');
    mock.getCountFromServer.mockResolvedValueOnce(countSnap(4)).mockResolvedValueOnce(countSnap(1));
    await expect(requestCommentCount(query).promise).resolves.toBe(3);
    expect(badgeReads()).toBe(2);
  });

  it('不同 uid 不共用快取', async () => {
    await requestCommentCount(badgeQuery('alpha', 'u1')).promise;
    await requestCommentCount(badgeQuery('alpha', 'u2')).promise;
    expect(badgeReads()).toBe(2);
  });

  it('還沒開始就全部取消時不讀', async () => {
    const query = badgeQuery('alpha');
    const request = requestCommentCount(query);
    const settled = request.promise.catch((error: unknown) => error);
    request.cancel();
    await expect(settled).resolves.toMatchObject({ message: 'comment_badge_cancelled' });
    await Promise.resolve();
    expect(mock.getCountFromServer).not.toHaveBeenCalled();
    expect(mock.getDocs).not.toHaveBeenCalled();
  });
});
