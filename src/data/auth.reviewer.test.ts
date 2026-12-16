import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { callFnMock, signInWithCustomTokenMock, firebaseSignOutMock, getFirebaseMock } = vi.hoisted(
  () => ({
    callFnMock: vi.fn(),
    signInWithCustomTokenMock: vi.fn(),
    firebaseSignOutMock: vi.fn(),
    getFirebaseMock: vi.fn(),
  }),
);

vi.mock('./callables', () => ({ callFn: callFnMock }));
vi.mock('firebase/auth', () => ({
  signInWithCustomToken: signInWithCustomTokenMock,
  signOut: firebaseSignOutMock,
}));
vi.mock('./firebase', () => ({
  getFirebase: getFirebaseMock,
  shouldUseEmulator: () => false,
}));

import { inspectReviewerAccount, signInWithReviewer, signOutReviewer } from './auth';
import { isReviewerMode, readReviewerUid } from './reviewer-mode';

const SECRET = 'reviewer-secret-value-0123456789';
const REVIEWER_UID = 'U00000000000000000000000000000091';

interface FakeUser {
  uid: string;
  getIdTokenResult?: () => Promise<{ claims: Record<string, unknown> }>;
}
const authState: { currentUser: FakeUser | null } = { currentUser: null };

function base64url(text: string): string {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fakeCustomToken(uid: string): string {
  return `${base64url('{"alg":"RS256"}')}.${base64url(JSON.stringify({ uid, claims: { reviewer: true } }))}.sig`;
}

beforeEach(() => {
  authState.currentUser = null;
  callFnMock.mockReset();
  signInWithCustomTokenMock.mockReset();
  firebaseSignOutMock.mockReset();
  getFirebaseMock.mockReset();
  getFirebaseMock.mockResolvedValue({ auth: authState });
  firebaseSignOutMock.mockImplementation(async () => {
    authState.currentUser = null;
  });
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('signInWithReviewer', () => {
  it('帳號去空白轉小寫後呼叫 issueReviewerToken；登入前就記下審查 uid，登入後是審查模式', async () => {
    const token = fakeCustomToken(REVIEWER_UID);
    callFnMock.mockResolvedValue({ customToken: token, reviewerExpiresAt: 1 });
    let markedBeforeSignIn: string | null = null;
    signInWithCustomTokenMock.mockImplementation(async () => {
      markedBeforeSignIn = readReviewerUid();
      authState.currentUser = { uid: REVIEWER_UID };
      return { user: { uid: REVIEWER_UID, displayName: null, photoURL: null } };
    });

    const user = await signInWithReviewer('  Reviewer ', SECRET);

    expect(callFnMock).toHaveBeenCalledWith('issueReviewerToken', { agentId: 'reviewer', password: SECRET });
    expect(markedBeforeSignIn).toBe(REVIEWER_UID);
    expect(user.uid).toBe(REVIEWER_UID);
    expect(readReviewerUid()).toBe(REVIEWER_UID);
    expect(isReviewerMode()).toBe(true);
  });

  it('伺服器拒絕：丟同一個錯誤、不登入、不留標記、錯誤不含密碼', async () => {
    callFnMock.mockRejectedValue(new Error('[auth] reviewer login failed'));
    const err = await signInWithReviewer('reviewer', SECRET).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('[auth] reviewer login failed');
    expect(String(err)).not.toContain(SECRET);
    expect(signInWithCustomTokenMock).not.toHaveBeenCalled();
    expect(readReviewerUid()).toBeNull();
  });

  it('signInWithCustomToken 失敗：撤回提早記下的標記', async () => {
    callFnMock.mockResolvedValue({ customToken: fakeCustomToken(REVIEWER_UID) });
    signInWithCustomTokenMock.mockRejectedValue(new Error('auth/invalid-custom-token'));
    await expect(signInWithReviewer('reviewer', SECRET)).rejects.toThrow('[auth] reviewer login failed');
    expect(readReviewerUid()).toBeNull();
    expect(isReviewerMode()).toBe(false);
  });

  it('空帳號或空密碼不呼叫伺服器', async () => {
    await expect(signInWithReviewer(' ', SECRET)).rejects.toThrow('[auth] reviewer login failed');
    await expect(signInWithReviewer('reviewer', '')).rejects.toThrow('[auth] reviewer login failed');
    expect(callFnMock).not.toHaveBeenCalled();
  });

  it('密碼不落地：localStorage／sessionStorage 都沒有密碼', async () => {
    callFnMock.mockResolvedValue({ customToken: fakeCustomToken(REVIEWER_UID) });
    signInWithCustomTokenMock.mockResolvedValue({ user: { uid: REVIEWER_UID, displayName: null, photoURL: null } });
    await signInWithReviewer('reviewer', SECRET);
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i) ?? '';
        expect(key).not.toContain(SECRET);
        expect(store.getItem(key) ?? '').not.toContain(SECRET);
      }
    }
  });
});

describe('inspectReviewerAccount', () => {
  it('沒有登入者 → none', async () => {
    await expect(inspectReviewerAccount()).resolves.toEqual({ kind: 'none' });
  });
  it('claims.reviewer === true → reviewer，附到期時間', async () => {
    authState.currentUser = {
      uid: REVIEWER_UID,
      getIdTokenResult: async () => ({ claims: { reviewer: true, reviewerExpiresAt: 1234 } }),
    };
    await expect(inspectReviewerAccount(REVIEWER_UID)).resolves.toEqual({ kind: 'reviewer', expiresAt: 1234 });
  });
  it('reviewer 不是嚴格 true → regular', async () => {
    authState.currentUser = { uid: 'U1', getIdTokenResult: async () => ({ claims: { reviewer: 'true' } }) };
    await expect(inspectReviewerAccount()).resolves.toEqual({ kind: 'regular' });
  });
  it('uid 不符或讀取失敗 → unknown', async () => {
    authState.currentUser = { uid: 'U1', getIdTokenResult: async () => ({ claims: {} }) };
    await expect(inspectReviewerAccount('U2')).resolves.toEqual({ kind: 'unknown' });
    authState.currentUser = { uid: 'U1', getIdTokenResult: async () => { throw new Error('x'); } };
    await expect(inspectReviewerAccount()).resolves.toEqual({ kind: 'unknown' });
  });
});

describe('signOutReviewer', () => {
  it('uid 相符：登出並清掉本機帳號資料（含審查標記），保留 LIFF*', async () => {
    authState.currentUser = { uid: REVIEWER_UID };
    localStorage.setItem('toosterx:auth:reviewer', REVIEWER_UID);
    localStorage.setItem('LIFFx', 'keep');
    await expect(signOutReviewer(REVIEWER_UID)).resolves.toBe(true);
    expect(firebaseSignOutMock).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('toosterx:auth:reviewer')).toBeNull();
    expect(localStorage.getItem('LIFFx')).toBe('keep');
  });
  it('uid 不符：不登出、回 false', async () => {
    authState.currentUser = { uid: 'U-other' };
    await expect(signOutReviewer(REVIEWER_UID)).resolves.toBe(false);
    expect(firebaseSignOutMock).not.toHaveBeenCalled();
  });
});
