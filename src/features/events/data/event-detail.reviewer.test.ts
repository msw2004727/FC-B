/**
 * 審查帳號（3b 審查專用登入）的報名名單讀取比照一般會員（§3.2002，取代 3b D6「只查本人」）。
 *
 * 一般使用者與審查模式都是不帶條件的整場查詢。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signedDb = { __role: 'signed-in' };

const { getDocMock, getDocsMock, whereMock, limitMock, getFirebaseMock, getFirebaseCoreMock } = vi.hoisted(() => ({
  getDocMock: vi.fn(),
  getDocsMock: vi.fn(),
  whereMock: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  limitMock: vi.fn((n: number) => ({ limit: n })),
  getFirebaseMock: vi.fn(),
  getFirebaseCoreMock: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  doc: (db: unknown, ...paths: string[]) => ({ db, path: paths.join('/') }),
  collection: (db: unknown, ...paths: string[]) => ({ db, path: paths.join('/') }),
  query: (ref: unknown, ...constraints: unknown[]) => ({ ref, constraints }),
  where: whereMock,
  limit: limitMock,
  orderBy: (ref: unknown) => ref,
  getDoc: getDocMock,
  getDocs: getDocsMock,
}));

vi.mock('@/data/firebase', () => ({
  getFirebase: getFirebaseMock,
  getFirebaseCore: getFirebaseCoreMock,
}));

import { noteReviewerAuthUid, rememberReviewerUid } from '@/data/reviewer-mode';
import { loadEventRegistrations } from './event-detail';

interface MockChild {
  id: string;
  data: () => unknown;
}

function snapFrom(children: ReadonlyArray<MockChild>): { forEach: (cb: (child: MockChild) => void) => void } {
  return {
    forEach(cb) {
      for (const child of children) cb(child);
    }
  };
}

beforeEach(() => {
  getDocMock.mockReset();
  getDocsMock.mockReset();
  whereMock.mockClear();
  limitMock.mockClear();
  getFirebaseMock.mockReset();
  getFirebaseCoreMock.mockReset();
  getFirebaseMock.mockResolvedValue({ db: signedDb, auth: {}, functions: {} });
  getFirebaseCoreMock.mockResolvedValue({ app: {}, db: signedDb });
  rememberReviewerUid(null);
  noteReviewerAuthUid(null);
});

afterEach(() => {
  rememberReviewerUid(null);
  noteReviewerAuthUid(null);
});

describe('loadEventRegistrations：審查帳號比照一般會員查整場（§3.2002）', () => {
  it('一般使用者（沒有記審查 uid）不帶條件', async () => {
    noteReviewerAuthUid('u1');
    getDocsMock.mockResolvedValue(snapFrom([
      { id: 'r-1', data: () => ({ userId: 'u1', status: 'confirmed' }) },
    ]));

    const result = await loadEventRegistrations('docId123');

    expect(getDocsMock).toHaveBeenCalledWith({
      ref: { db: signedDb, path: 'events/docId123/registrations' },
      constraints: [],
    });
    expect(whereMock).not.toHaveBeenCalled();
    expect(result).toEqual([{ userId: 'u1', status: 'confirmed', _docId: 'r-1' }]);
  });

  it('審查模式同樣查整場（不帶 userId 條件）', async () => {
    rememberReviewerUid('U-rv');
    noteReviewerAuthUid('U-rv');
    getDocsMock.mockResolvedValue(snapFrom([
      { id: 'r-rv', data: () => ({ userId: 'U-rv', status: 'confirmed' }) },
      { id: 'r-2', data: () => ({ userId: 'u2', status: 'confirmed' }) },
    ]));

    const result = await loadEventRegistrations('docId123');

    expect(getDocsMock).toHaveBeenCalledWith({
      ref: { db: signedDb, path: 'events/docId123/registrations' },
      constraints: [],
    });
    expect(whereMock).not.toHaveBeenCalled();
    expect(result).toEqual([
      { userId: 'U-rv', status: 'confirmed', _docId: 'r-rv' },
      { userId: 'u2', status: 'confirmed', _docId: 'r-2' },
    ]);
  });

  it('記過審查 uid 但目前登入的是別人時不帶條件', async () => {
    rememberReviewerUid('U-rv');
    noteReviewerAuthUid('u1');
    getDocsMock.mockResolvedValue(snapFrom([
      { id: 'r-1', data: () => ({ userId: 'u1', status: 'confirmed' }) },
    ]));

    await loadEventRegistrations('docId123');

    expect(getDocsMock).toHaveBeenCalledWith({
      ref: { db: signedDb, path: 'events/docId123/registrations' },
      constraints: [],
    });
    expect(whereMock).not.toHaveBeenCalled();
  });

  it('未登入時不帶條件（即使 localStorage 有審查 uid）', async () => {
    rememberReviewerUid('U-rv');
    noteReviewerAuthUid(null);
    getDocsMock.mockResolvedValue(snapFrom([
      { id: 'r-1', data: () => ({ userId: 'u1', status: 'confirmed' }) },
    ]));

    await loadEventRegistrations('docId123');

    expect(getDocsMock).toHaveBeenCalledWith({
      ref: { db: signedDb, path: 'events/docId123/registrations' },
      constraints: [],
    });
    expect(whereMock).not.toHaveBeenCalled();
  });
});
