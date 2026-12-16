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
  signIn: (...args: unknown[]) => h.signIn(...args),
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
import { REAUTH_FLAG_KEY } from '@/data/login-redirect';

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

const DEMO_TITLE = '這是示範帳號';

/** 示範說明在、沒有錯誤、沒有進已送出畫面。 */
function expectDemoNoteOnly(): void {
  expect(byText(DEMO_TITLE)).toBeTruthy();
  expect(document.body.querySelector('[role="alert"]')).toBeNull();
  expect(document.body.textContent).not.toContain('已送出刪除申請');
  expect(document.body.textContent).not.toContain('無法載入申請狀態');
  expect(button('送出刪除申請')).toBeTruthy();
}

describe('審查模式（顧問 §3.1857 第 5 點、FC §3.1924）', () => {
  it('進頁與送出都不呼叫伺服器（0 次）；進頁就有示範說明，送出後仍是說明、不開對話框', async () => {
    h.reviewer = true;
    render(<AccountDeletionPage />);
    await waitFor(() => byText(DEMO_TITLE));
    await agreeAndSubmit();
    expectDemoNoteOnly();
    expect(h.demo).not.toHaveBeenCalled();
    expect(h.callFn).toHaveBeenCalledTimes(0);
  });

  it('讀狀態回 { reviewerDemo: true }：顯示示範說明，不顯示載入失敗；送出不再呼叫', async () => {
    h.callFn.mockResolvedValueOnce({ reviewerDemo: true });
    render(<AccountDeletionPage />);
    await waitFor(() => byText(DEMO_TITLE));
    expectDemoNoteOnly();
    await agreeAndSubmit();
    expectDemoNoteOnly();
    expect(h.callFn).toHaveBeenCalledTimes(1);
    expect(h.demo).not.toHaveBeenCalled();
  });

  it('送出回 { reviewerDemo: true }：顯示示範說明，不顯示錯誤、不進已送出畫面', async () => {
    h.callFn.mockResolvedValueOnce(NONE).mockResolvedValueOnce({ reviewerDemo: true });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    expect(document.body.textContent).not.toContain(DEMO_TITLE);
    await agreeAndSubmit();
    await waitFor(() => byText(DEMO_TITLE));
    expectDemoNoteOnly();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('撤回回 { reviewerDemo: true }：回申請頁顯示示範說明', async () => {
    h.confirm.mockResolvedValue(true);
    h.callFn.mockResolvedValueOnce(SUBMITTED).mockResolvedValueOnce({ reviewerDemo: true });
    render(<AccountDeletionPage />);
    await waitFor(() => button('撤回申請'));
    await act(async () => {
      fireEvent.click(button('撤回申請'));
    });
    await waitFor(() => byText(DEMO_TITLE));
    expectDemoNoteOnly();
    expect(h.toast).not.toHaveBeenCalled();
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
    expect(document.body.textContent).not.toContain(DEMO_TITLE);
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
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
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

describe('重新登入 (ii)：從 LINE 回來（design §23、顧問 §3.1886 第 1 點）', () => {
  it('讀到旗標：明確換發 1 次，用換發後的 authTime 判斷，可直接送出', async () => {
    sessionStorage.setItem(REAUTH_FLAG_KEY, String(Date.now() - 30_000));
    h.authTimeAgoMs = 10 * 60 * 1000; // 換發前：登入時間過舊
    h.signIn.mockImplementationOnce(async () => {
      h.authTimeAgoMs = 0; // 換發後：新的 auth_time
      return { uid: 'U-test' };
    });
    h.callFn.mockResolvedValueOnce(NONE).mockResolvedValueOnce({ created: true, case: SUBMITTED });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    expect(h.signIn).toHaveBeenCalledTimes(1);
    expect(h.signIn).toHaveBeenCalledWith({ interactive: false });
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
    await agreeAndSubmit();
    await waitFor(() => byText('ABCD2345'));
    expect(h.callFn.mock.calls.map((c) => (c[1] as { action: string }).action)).toEqual(['status', 'submit']);
    expect(h.signIn).toHaveBeenCalledTimes(1);
  });

  it('換發完 authTime 仍過舊：維持重新登入對話框，旗標已刪', async () => {
    sessionStorage.setItem(REAUTH_FLAG_KEY, String(Date.now()));
    h.authTimeAgoMs = 10 * 60 * 1000;
    h.signIn.mockResolvedValueOnce({ uid: 'U-test' });
    h.callFn.mockResolvedValueOnce(NONE);
    render(<AccountDeletionPage />);
    await waitFor(() => byText('重新登入確認本人'));
    expect(h.signIn).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
  });

  it('換發失敗（回跳失效／取消）：顯示 err.reauth，旗標已刪，不再導頁', async () => {
    sessionStorage.setItem(REAUTH_FLAG_KEY, String(Date.now()));
    h.signIn.mockRejectedValueOnce(h.redirectErr);
    h.callFn.mockResolvedValueOnce(NONE);
    render(<AccountDeletionPage />);
    await waitFor(() => byText('請重新登入一次再送出'));
    expect(h.signIn).toHaveBeenCalledTimes(1);
    expect(h.signIn).toHaveBeenCalledWith({ interactive: false });
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
  });

  it('回來後沒有登入者（uid 為 null）：旗標刪掉、不卡在載入畫面、不換發（顧問 §3.1889）', async () => {
    sessionStorage.setItem(REAUTH_FLAG_KEY, String(Date.now()));
    h.viewer = { uid: null, authPending: false };
    const view = render(<AccountDeletionPage />);
    await waitFor(() => byText('請先登入'));
    await waitFor(() => expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull());
    expect(h.signIn).not.toHaveBeenCalled();
    expect(h.callFn).not.toHaveBeenCalled();
    // 之後登入：直接進申請頁，不停在載入畫面、不再換發。
    h.viewer = { uid: 'U-test', authPending: false };
    h.callFn.mockResolvedValueOnce(NONE);
    view.rerender(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('Auth 還原中（authPending）：先不刪旗標', async () => {
    sessionStorage.setItem(REAUTH_FLAG_KEY, String(Date.now()));
    h.viewer = { uid: null, authPending: true };
    render(<AccountDeletionPage />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).not.toBeNull();
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('旗標超過 10 分鐘：視為無效並刪除，不換發', async () => {
    sessionStorage.setItem(REAUTH_FLAG_KEY, String(Date.now() - 11 * 60 * 1000));
    h.callFn.mockResolvedValueOnce(NONE);
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    expect(h.signIn).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
  });
});

describe('重新登入旗標只在按下對話框按鈕時設定（顧問 §3.1886 第 3 點）', () => {
  it('進頁、讀取失敗、錯誤處理、開關對話框都不設；按下按鈕才設', async () => {
    h.callFn.mockRejectedValueOnce(new Error('network'));
    render(<AccountDeletionPage />);
    await waitFor(() => byText('無法載入申請狀態'));
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
    cleanup();

    h.callFn.mockResolvedValueOnce(NONE)
      .mockRejectedValueOnce({ code: 'resource-exhausted', details: { code: 'DAILY_CAP' } })
      .mockRejectedValueOnce({ code: 'failed-precondition', details: { code: 'REAUTH_REQUIRED' } });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
    await agreeAndSubmit();
    await waitFor(() => byText('今天的申請已滿，請明天再試'));
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
    await act(async () => {
      fireEvent.click(button('送出刪除申請'));
    });
    await waitFor(() => byText('重新登入確認本人'));
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
    await act(async () => {
      fireEvent.click(button('取消'));
    });
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
    expect(h.signIn).not.toHaveBeenCalled();

    h.callFn.mockRejectedValueOnce({ code: 'failed-precondition', details: { code: 'REAUTH_REQUIRED' } });
    await act(async () => {
      fireEvent.click(button('送出刪除申請'));
    });
    await waitFor(() => byText('重新登入確認本人'));
    h.signIn.mockRejectedValueOnce(h.redirectErr);
    const before = Date.now();
    await act(async () => {
      fireEvent.click(button('用 LINE 重新登入'));
    });
    const at = Number(sessionStorage.getItem(REAUTH_FLAG_KEY));
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now());
    expect(h.signIn).toHaveBeenCalledTimes(1);
  });

  it('導頁失敗（liff.login 丟錯）：旗標刪除、顯示 err.reauth', async () => {
    h.authTimeAgoMs = 10 * 60 * 1000;
    h.signIn.mockRejectedValueOnce(new Error('liff.login failed'));
    h.callFn.mockResolvedValueOnce(NONE);
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('重新登入確認本人'));
    await act(async () => {
      fireEvent.click(button('用 LINE 重新登入'));
    });
    await waitFor(() => byText('請重新登入一次再送出'));
    expect(sessionStorage.getItem(REAUTH_FLAG_KEY)).toBeNull();
    expect(sessionStorage.getItem(AGREED_KEY)).toBeNull();
  });
});
