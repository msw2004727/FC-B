import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  callFn: vi.fn(),
  currentUser: null as null | { getIdTokenResult: () => Promise<{ authTime: string }> },
}));
vi.mock('@/data/callables', () => ({ callFn: h.callFn }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ auth: { currentUser: h.currentUser } }) }));

import {
  DeletionCallError,
  NOTICE_VERSION,
  REAUTH_PRECHECK_MS,
  REVIEWER_DEMO_CODE,
  fetchDeletionStatus,
  isRecentLogin,
  submitDeletion,
  toCaseView,
  withdrawDeletion,
} from './data';
import { _resetAccountDeletionEnabledForTest, isAccountDeletionEnabled, shouldShowDeletionEntry } from './entry';

const CASE = {
  caseId: 'ABCD2345',
  status: 'submitted',
  canWithdraw: true,
  submittedAt: 1_000,
  withdrawableUntil: 2_000,
  dueAt: 3_000,
  holdReason: null,
};

beforeEach(() => {
  h.callFn.mockReset();
  h.currentUser = null;
});

describe('請求形狀（對 FC functions/account-deletion-self.js）', () => {
  it('status／submit／withdraw 只帶伺服器要的欄位', async () => {
    h.callFn.mockResolvedValueOnce(CASE);
    await fetchDeletionStatus();
    h.callFn.mockResolvedValueOnce({ created: true, case: CASE });
    await submitDeletion();
    h.callFn.mockResolvedValueOnce({ withdrawn: true, case: { ...CASE, status: 'withdrawn', canWithdraw: false } });
    await withdrawDeletion();
    expect(h.callFn.mock.calls).toEqual([
      ['accountDeletionSelf', { action: 'status' }],
      ['accountDeletionSelf', { action: 'submit', confirm: true, noticeVersion: NOTICE_VERSION }],
      ['accountDeletionSelf', { action: 'withdraw' }],
    ]);
  });

  it('noticeVersion 符合伺服器格式 /^v[0-9]{1,3}-[0-9]{8}$/', () => {
    expect(NOTICE_VERSION).toMatch(/^v[0-9]{1,3}-[0-9]{8}$/);
  });

  // 固定值釘住（照示範活動 id 的先例）：申請頁告知文字（會刪除、會保留、會留在別人那邊、時程）或公開說明頁
  // 只要改動就要換版號，這裡與 FC 端的固定值測試要一起改。伺服器只檢查格式（account-deletion-self.js 35、273 行）。
  it('目前告知版本固定為 v1-20261215', () => {
    expect(NOTICE_VERSION).toBe('v1-20261215');
  });

  it('submit 回 created:false 時照樣給現況', async () => {
    h.callFn.mockResolvedValueOnce({ created: false, case: CASE });
    await expect(submitDeletion()).resolves.toEqual({ created: false, view: CASE });
  });
});

describe('回傳與錯誤', () => {
  it('形狀不對當 RECORD_INVALID', () => {
    expect(() => toCaseView(null)).toThrow(DeletionCallError);
    expect(() => toCaseView({ ...CASE, status: 'executing' })).toThrow(DeletionCallError);
  });

  it('沒有申請時（status none）照實回傳', () => {
    expect(toCaseView({ caseId: null, status: 'none', canWithdraw: false, submittedAt: null, withdrawableUntil: null, dueAt: null, holdReason: null }).status).toBe('none');
  });

  it('錯誤碼取 details.code；unauthenticated 補成 UNAUTHENTICATED；其他為 null', async () => {
    h.callFn.mockRejectedValueOnce({ code: 'failed-precondition', details: { code: 'REAUTH_REQUIRED' } });
    await expect(submitDeletion()).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });
    h.callFn.mockRejectedValueOnce({ code: 'functions/unauthenticated' });
    await expect(fetchDeletionStatus()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    h.callFn.mockRejectedValueOnce(new Error('network'));
    await expect(withdrawDeletion()).rejects.toMatchObject({ code: null });
  });

  it('審查帳號回 { reviewerDemo: true }（FC §3.1924）：三個動作都給 REVIEWER_DEMO，不當 RECORD_INVALID', async () => {
    h.callFn.mockResolvedValue({ reviewerDemo: true });
    await expect(fetchDeletionStatus()).rejects.toMatchObject({ code: REVIEWER_DEMO_CODE });
    await expect(submitDeletion()).rejects.toMatchObject({ code: REVIEWER_DEMO_CODE });
    await expect(withdrawDeletion()).rejects.toMatchObject({ code: REVIEWER_DEMO_CODE });
    h.callFn.mockResolvedValueOnce({ reviewerDemo: 'true' });
    await expect(fetchDeletionStatus()).rejects.toMatchObject({ code: 'RECORD_INVALID' });
  });
});

describe('isRecentLogin（送出前預先判斷）', () => {
  it('4 分鐘內為 true，超過或讀不到為 false', async () => {
    const now = Date.parse('2026-12-15T13:00:00Z');
    h.currentUser = { getIdTokenResult: async () => ({ authTime: new Date(now - REAUTH_PRECHECK_MS + 1000).toUTCString() }) };
    await expect(isRecentLogin(now)).resolves.toBe(true);
    h.currentUser = { getIdTokenResult: async () => ({ authTime: new Date(now - REAUTH_PRECHECK_MS - 1000).toUTCString() }) };
    await expect(isRecentLogin(now)).resolves.toBe(false);
    h.currentUser = null;
    await expect(isRecentLogin(now)).resolves.toBe(false);
  });
});

describe('入口開關', () => {
  it('總開關開，或已申請（accountDeletionPending）才顯示', () => {
    expect(shouldShowDeletionEntry(true, undefined)).toBe(true);
    expect(shouldShowDeletionEntry(false, true)).toBe(true);
    expect(shouldShowDeletionEntry(false, undefined)).toBe(false);
    expect(shouldShowDeletionEntry(false, 'true')).toBe(false);
  });

  it('runtime-config 的 accountDeletion 必須是 true；讀不到當關閉', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      _resetAccountDeletionEnabledForTest();
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ accountDeletion: true }) });
      await expect(isAccountDeletionEnabled()).resolves.toBe(true);
      _resetAccountDeletionEnabledForTest();
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ accountDeletion: 'yes' }) });
      await expect(isAccountDeletionEnabled()).resolves.toBe(false);
      _resetAccountDeletionEnabledForTest();
      fetchMock.mockRejectedValueOnce(new Error('offline'));
      await expect(isAccountDeletionEnabled()).resolves.toBe(false);
    } finally {
      vi.unstubAllGlobals();
      _resetAccountDeletionEnabledForTest();
    }
  });

  it('讀取失敗不快取（暫時斷網後恢復要讀得到）；讀成功才快取（顧問 §3.1881 F1）', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      _resetAccountDeletionEnabledForTest();
      fetchMock.mockRejectedValueOnce(new Error('offline'));
      await expect(isAccountDeletionEnabled()).resolves.toBe(false);
      await Promise.resolve();
      fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
      await expect(isAccountDeletionEnabled()).resolves.toBe(false);
      await Promise.resolve();
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ accountDeletion: true }) });
      await expect(isAccountDeletionEnabled()).resolves.toBe(true);
      await expect(isAccountDeletionEnabled()).resolves.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
      _resetAccountDeletionEnabledForTest();
    }
  });
});
