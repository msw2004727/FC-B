import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 審查帳號（3b）：伺服器 REVIEWER_DENIED 與審查模式中的權限不足不寫 errorLogs；其他錯誤照常。
const fakeDb = { kind: 'db' };
const currentUser = { uid: 'U-r', displayName: null };

vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(async () => ({ id: 'err-1' })),
  collection: vi.fn((db: unknown, name: string) => ({ db, name })),
  serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
}));
vi.mock('@/data/firebase', async () => ({
  scrubReport: (await import('./error-scrub')).scrubReport,
  getFirebase: vi.fn(async () => ({ auth: { currentUser }, db: fakeDb })),
}));

import { addDoc } from 'firebase/firestore';
import { _resetErrorReporterForTest, reportClientError } from './error-report';
import { noteReviewerAuthUid, rememberReviewerUid } from '@/data/reviewer-mode';

const mockAddDoc = vi.mocked(addDoc);

async function drain(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('error-report 審查帳號', () => {
  beforeEach(() => {
    _resetErrorReporterForTest();
    localStorage.clear();
    mockAddDoc.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    _resetErrorReporterForTest();
    noteReviewerAuthUid(null);
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('REVIEWER_DENIED 不寫（即使沒有本機審查標記）', async () => {
    reportClientError('unhandledrejection', { code: 'functions/permission-denied', message: 'REVIEWER_DENIED' });
    await drain();
    expect(mockAddDoc).not.toHaveBeenCalled();
  });

  it('審查模式中的權限不足不寫；其他錯誤照常寫', async () => {
    rememberReviewerUid('U-r');
    noteReviewerAuthUid('U-r');
    reportClientError('unhandledrejection', { code: 'permission-denied', message: 'Missing or insufficient permissions.' });
    await drain();
    expect(mockAddDoc).not.toHaveBeenCalled();
    reportClientError('error', new Error('real-bug'));
    await vi.waitFor(() => expect(mockAddDoc).toHaveBeenCalledTimes(1));
  });

  it('一般使用者的權限不足照常寫', async () => {
    reportClientError('unhandledrejection', { code: 'permission-denied', message: 'Missing or insufficient permissions.' });
    await vi.waitFor(() => expect(mockAddDoc).toHaveBeenCalledTimes(1));
  });
});
