import { describe, expect, it, vi } from 'vitest';
import { runWriteCases, state } from '@/core/tally-write.test-fake';
vi.mock('firebase/firestore', async () => (await import('@/core/tally-write.test-fake')).fakeFirestore());
vi.mock('@/data/firebase', async () => (await import('@/core/tally-write.test-fake')).fakeFirebase());
vi.mock('@/core/tally', async () => (await import('@/core/tally-write.test-fake')).fakeTally());
import {
  submitEventComment,
  submitEventCommentReply,
  writeEventCommentLike,
  setEventCommentReplyLocked,
  deleteEventComment,
  deleteOwnEventComment,
} from '@/features/events/data/event-comments';

const makeContext = () => ({
  event: {
    id: 'e1',
    status: 'open',
    ownerUid: 'u1',
    createdBy: 'u1',
    createdByUid: 'u1',
  },
  eventDocId: 'e1',
  viewer: {
    uid: 'u1',
    roleLevel: 99,
    displayName: '測試用戶',
    photoURL: 'https://example.com/avatar.png',
    avatarUrl: 'https://example.com/avatar.png',
    email: 'tester@example.com',
    identitySnapshot: {
      uid: 'u1',
      displayName: '測試用戶',
      avatarUrl: 'https://example.com/avatar.png',
    },
  },
} as never);

const replyTarget = () => ({
  id: 'c1',
  eventId: 'e1',
  authorUid: 'u9',
  authorName: '原留言者',
  body: '原留言',
  visibility: 'public',
  replyLocked: false,
  deleted: false,
  replyCount: 0,
  likeCount: 0,
  recentLikers: [],
  replies: [],
} as never);

describe('活動留言寫入計次', () => {
  runWriteCases([
    {
      key: 'comment_add',
      call: () => submitEventComment(makeContext(), '測試留言', false),
    },
    {
      key: 'comment_reply',
      call: () => submitEventCommentReply(makeContext(), replyTarget(), '測試回覆'),
    },
    {
      key: 'comment_like',
      label: '按讚',
      docs: {
        'events/e1/comments/c1': { likeCount: 0, recentLikers: [] },
      },
      call: () => writeEventCommentLike(makeContext(), 'c1', true),
    },
    {
      key: 'comment_like',
      label: '收回',
      docs: {
        'events/e1/comments/c1': {
          likeCount: 1,
          recentLikers: [{ uid: 'u1', authorName: '測試用戶', authorPhoto: '' }],
        },
        'events/e1/comments/c1/likes/u1': { uid: 'u1', eventId: 'e1', commentId: 'c1' },
      },
      call: () => writeEventCommentLike(makeContext(), 'c1', false),
    },
    {
      key: 'comment_lock',
      call: () => setEventCommentReplyLocked(makeContext(), 'c1', true),
    },
    {
      key: 'comment_delete',
      label: '管理者',
      call: () => deleteEventComment(makeContext(), 'c1'),
    },
    {
      key: 'comment_delete',
      label: '本人',
      call: () => deleteOwnEventComment(makeContext(), 'c1'),
    },
  ]);

  it.each([
    ['comment_add', () => submitEventComment(makeContext(), '測試留言', false)],
    ['comment_reply', () => submitEventCommentReply(makeContext(), replyTarget(), '測試回覆')],
    ['comment_like', () => writeEventCommentLike(makeContext(), 'c1', true)],
  ])('%s：第一次被拒、備援重送成功，只記一次成功', async (key, call) => {
    state.docs.set('events/e1/comments/c1', { likeCount: 0, recentLikers: [] });
    state.fail = Object.assign(new Error('denied'), { code: 'permission-denied' });
    state.failTimes = 1;
    await call();
    expect(state.writes).toHaveLength(2);
    expect(state.bad).toEqual([]);
    expect(state.tallies).toEqual([`${key} ok`]);
  });
});
