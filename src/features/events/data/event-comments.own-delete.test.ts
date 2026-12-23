import { describe, expect, it, vi, beforeEach } from 'vitest';

const updateDocMock = vi.fn().mockResolvedValue(undefined);
const docMock = vi.fn((...args: unknown[]) => ({ _id: 'ref', args }));
const collectionMock = vi.fn((..._args: unknown[]) => ({ _kind: 'comments' }));

vi.mock('firebase/firestore', () => ({
  doc: (...args: unknown[]) => docMock(...args),
  updateDoc: (...args: unknown[]) => updateDocMock(...args),
  serverTimestamp: () => 'TS',
  deleteField: () => 'DEL',
  collection: (...args: unknown[]) => collectionMock(...args),
}));

vi.mock('@/data/firebase', () => ({
  getFirebase: async () => ({ db: { _db: true } }),
}));

vi.mock('@/core/submit-guard', () => ({
  withSubmitting: (_k: string, fn: () => Promise<void>) => fn(),
}));

import { deleteOwnEventComment, CommentActionError } from './event-comments';

const UID = 'U' + 'a'.repeat(32);

function makeContext(uid: string): {
  event: { id: string };
  eventDocId: string;
  viewer: { uid: string; roleLevel: number };
} {
  return {
    event: { id: 'E1' },
    eventDocId: 'E1',
    viewer: { uid, roleLevel: 0 },
  };
}

describe('deleteOwnEventComment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateDocMock.mockResolvedValue(undefined);
  });

  it('updateDoc 的欄位正好是 8 個鍵，deletedByUid＝viewer uid', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await deleteOwnEventComment(makeContext(UID) as any, 'C1');
    expect(updateDocMock).toHaveBeenCalledTimes(1);
    const payload = updateDocMock.mock.calls[0]![1] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual([
      'authorName',
      'authorPhoto',
      'body',
      'deleted',
      'deletedAt',
      'deletedByUid',
      'identitySnapshot',
      'updatedAt',
    ]);
    expect(payload.deleted).toBe(true);
    expect(payload.deletedByUid).toBe(UID);
    expect(payload.body).toBe('');
    expect(payload.authorName).toBe('');
    expect(payload.authorPhoto).toBe('');
    expect(payload.identitySnapshot).toBe('DEL');
    expect(payload.deletedAt).toBe('TS');
    expect(payload.updatedAt).toBe('TS');
  });

  it('未登入丟 CommentActionError', async () => {
    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      deleteOwnEventComment(makeContext('') as any, 'C1'),
    ).rejects.toBeInstanceOf(CommentActionError);
    expect(updateDocMock).not.toHaveBeenCalled();
  });
});

describe('deleteOwnEventComment（回覆，站長 12-15）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateDocMock.mockResolvedValue(undefined);
  });

  it('帶 replyId 時寫到 replies 子文件，欄位與留言相同的 8 個鍵', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await deleteOwnEventComment(makeContext(UID) as any, 'C1', 'R1');
    expect(docMock).toHaveBeenCalledWith({ _kind: 'comments' }, 'C1', 'replies', 'R1');
    const payload = updateDocMock.mock.calls[0]![1] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual([
      'authorName', 'authorPhoto', 'body', 'deleted', 'deletedAt', 'deletedByUid', 'identitySnapshot', 'updatedAt',
    ]);
    expect(payload.deletedByUid).toBe(UID);
  });
});