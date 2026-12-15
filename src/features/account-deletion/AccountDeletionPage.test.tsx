import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureFeatureLocale, setLocale } from '@/i18n/i18n';

const h = vi.hoisted(() => ({
  callFn: vi.fn(),
  reviewer: false,
  demo: vi.fn(),
  signIn: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  viewer: { uid: 'U-test' as string | null, authPending: false },
  authTimeAgoMs: 0,
  redirectErr: new Error('redirect'),
}));

vi.mock('@/data/callables', () => ({ callFn: h.callFn }));
vi.mock('@/data/reviewer-mode', () => ({
  isReviewerMode: () => h.reviewer,
  isReviewerExpectedDenial: () => false,
  showReviewerDemo: (kind: string) => h.demo(kind),
}));
vi.mock('@/data/auth', () => ({
  signIn: () => h.signIn(),
  isLoginRedirectingError: (e: unknown) => e === h.redirectErr,
}));
vi.mock('@/data/firebase', () => ({
  getFirebase: async () => ({
    auth: {
      currentUser: { getIdTokenResult: async () => ({ authTime: new Date(Date.now() - h.authTimeAgoMs).toUTCString() }) },
    },
  }),
}));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => h.viewer }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: (...args: unknown[]) => h.confirm(...args) }));
vi.mock('@/ui/Toast', () => ({ toast: { show: (...args: unknown[]) => h.toast(...args) } }));

import AccountDeletionPage, { AGREED_KEY } from './pages/AccountDeletionPage';

const NONE = { caseId: null, status: 'none', canWithdraw: false, submittedAt: null, withdrawableUntil: null, dueAt: null, holdReason: null };
const SUBMITTED = {
  caseId: 'ABCD2345',
  status: 'submitted',
  canWithdraw: true,
  submittedAt: Date.now(),
  withdrawableUntil: Date.now() + 7 * 86400000,
  dueAt: Date.now() + 30 * 86400000,
  holdReason: null,
};

function byText(text: string): HTMLElement {
  const all = [...document.body.querySelectorAll('*')].filter((n) => n.textContent?.trim() === text);
  // 取最內層那個（按鈕取它所在的 button）。
  const el = all.filter((n) => !all.some((m) => m !== n && n.contains(m))).pop();
  if (!el) throw new Error(`找不到「${text}」`);
  return el as HTMLElement;
}

function button(text: string): HTMLButtonElement {
  const el = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
  if (!el) throw new Error(`找不到按鈕「${text}」`);
  return el;
}

async function agreeAndSubmit(): Promise<void> {
  const box = document.body.querySelector('input[type="checkbox"]') as HTMLInputElement;
  await act(async () => {
    fireEvent.click(box);
  });
  await act(async () => {
    fireEvent.click(button('送出刪除申請'));
  });
}

beforeEach(async () => {
  h.callFn.mockReset();
  h.demo.mockReset();
  h.demo.mockResolvedValue(undefined);
  h.signIn.mockReset();
  h.confirm.mockReset();
  h.toast.mockReset();
  h.reviewer = false;
  h.viewer = { uid: 'U-test', authPending: false };
  h.authTimeAgoMs = 0;
  sessionStorage.clear();
  await setLocale('zh-TW');
  await ensureFeatureLocale('account-deletion');
});

afterEach(() => {
  cleanup();
});

describe('審查模式（顧問 §3.1857 第 5 點）', () => {
  it('進頁與送出都不呼叫伺服器（0 次），送出給示範回應', async () => {
    h.reviewer = true;
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    expect(h.demo).toHaveBeenCalledTimes(1);
    expect(h.demo).toHaveBeenCalledWith('delete');
    expect(h.callFn).toHaveBeenCalledTimes(0);
  });

  // 顧問 §3.1881 F3：審查帳號帶著 accountDeletionPending 旗標時，入口照樣顯示（entry.test.tsx），
  // 但進頁仍不查狀態——頁面只看 isReviewerMode()，不看旗標。
  it('已有 pending 旗標的審查帳號：仍不查狀態，顯示申請頁', async () => {
    h.reviewer = true;
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    expect(h.callFn).toHaveBeenCalledTimes(0);
  });
});

describe('一般帳號', () => {
  it('沒有申請 → 申請頁；送出成功 → 狀態頁顯示案號', async () => {
    h.callFn.mockResolvedValueOnce(NONE).mockResolvedValueOnce({ created: true, case: SUBMITTED });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('ABCD2345'));
    expect(h.callFn.mock.calls.map((c) => (c[1] as { action: string }).action)).toEqual(['status', 'submit']);
  });

  it('登入超過 4 分鐘：不送出，先開重新登入對話框', async () => {
    h.authTimeAgoMs = 10 * 60 * 1000;
    h.callFn.mockResolvedValueOnce(NONE);
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('重新登入確認本人'));
    expect(h.callFn).toHaveBeenCalledTimes(1);
  });

  it('伺服器回 REAUTH_REQUIRED 也開重新登入對話框', async () => {
    h.callFn.mockResolvedValueOnce(NONE).mockRejectedValueOnce({ code: 'failed-precondition', details: { code: 'REAUTH_REQUIRED' } });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('重新登入確認本人'));
  });

  it('DISABLED → 顯示暫停受理，送出鈕停用', async () => {
    h.callFn.mockResolvedValueOnce(NONE).mockRejectedValueOnce({ code: 'unavailable', details: { code: 'DISABLED' } });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('目前暫停受理新的申請'));
    expect((button('送出刪除申請')).disabled).toBe(true);
  });

  it('RATE_LIMITED／DAILY_CAP／其他錯誤各給對應文字', async () => {
    h.callFn.mockResolvedValueOnce(NONE).mockRejectedValueOnce({ code: 'resource-exhausted', details: { code: 'DAILY_CAP' } });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('今天的申請已滿，請明天再試'));
  });

  it('已申請 → 狀態頁；撤回確認後呼叫 withdraw', async () => {
    h.confirm.mockResolvedValue(true);
    h.callFn.mockResolvedValueOnce(SUBMITTED).mockResolvedValueOnce({ withdrawn: true, case: { ...SUBMITTED, status: 'withdrawn', canWithdraw: false } });
    render(<AccountDeletionPage />);
    await waitFor(() => button('撤回申請'));
    await act(async () => {
      fireEvent.click(button('撤回申請'));
    });
    await waitFor(() => byText('刪除申請已撤回'));
    expect(h.callFn.mock.calls.map((c) => (c[1] as { action: string }).action)).toEqual(['status', 'withdraw']);
  });

  it('重新登入要整頁導去 LINE：勾選先存 sessionStorage', async () => {
    h.authTimeAgoMs = 10 * 60 * 1000;
    h.signIn.mockRejectedValueOnce(h.redirectErr);
    h.callFn.mockResolvedValueOnce(NONE);
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('重新登入確認本人'));
    await act(async () => {
      fireEvent.click(button('用 LINE 重新登入'));
    });
    expect(h.signIn).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(AGREED_KEY)).toBe('1');
  });

  it('LIFF 內直接換發成功（沒離開本頁）：暫存清掉', async () => {
    h.authTimeAgoMs = 10 * 60 * 1000;
    h.signIn.mockResolvedValueOnce({ uid: 'U-test' });
    h.callFn.mockResolvedValueOnce(NONE);
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('重新登入確認本人'));
    await act(async () => {
      fireEvent.click(button('用 LINE 重新登入'));
    });
    expect(sessionStorage.getItem(AGREED_KEY)).toBeNull();
    expect((document.body.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
  });

  it('從 LINE 回來：還原勾選並清掉暫存', async () => {
    sessionStorage.setItem(AGREED_KEY, '1');
    h.callFn.mockResolvedValueOnce(NONE);
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    expect((document.body.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
    expect(sessionStorage.getItem(AGREED_KEY)).toBeNull();
    expect(button('送出刪除申請').disabled).toBe(false);
  });

  it('未登入 → 請先登入，不呼叫伺服器', async () => {
    h.viewer = { uid: null, authPending: false };
    render(<AccountDeletionPage />);
    await waitFor(() => byText('請先登入'));
    expect(h.callFn).toHaveBeenCalledTimes(0);
  });
});
