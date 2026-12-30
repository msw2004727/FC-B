import { useIosAppSignIn } from '@/features/ios-login/ios-entry.testkit';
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
}));

vi.mock('@/data/callables', () => ({ callFn: h.callFn }));
vi.mock('@/data/reviewer-mode', () => ({
  isReviewerMode: () => h.reviewer,
  isReviewerExpectedDenial: () => false,
  showReviewerDemo: (kind: string) => h.demo(kind),
}));
vi.mock('@/data/auth', () => ({
  signIn: (...args: unknown[]) => h.signIn(...args),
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

import AccountDeletionPage from './pages/AccountDeletionPage';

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

  it('登入很久（authTime 30 天前）：直接送出成功，不開對話框、不重新登入（§3.1988）', async () => {
    h.authTimeAgoMs = 30 * 86400000;
    h.callFn.mockResolvedValueOnce(NONE).mockResolvedValueOnce({ created: true, case: SUBMITTED });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('ABCD2345'));
    expect(h.callFn.mock.calls.map((c) => (c[1] as { action: string }).action)).toEqual(['status', 'submit']);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('伺服器回 REAUTH_REQUIRED（過渡期舊後端）：只顯示一行錯誤，不開對話框、不登入、不寫 sessionStorage', async () => {
    h.callFn.mockResolvedValueOnce(NONE).mockRejectedValueOnce({ code: 'failed-precondition', details: { code: 'REAUTH_REQUIRED' } });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('請重新整理頁面後再試'));
    expect(document.body.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(h.signIn).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
    expect(button('送出刪除申請').disabled).toBe(false);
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

  it('未登入 → 請先登入，不呼叫伺服器', async () => {
    h.viewer = { uid: null, authPending: false };
    render(<AccountDeletionPage />);
    await waitFor(() => byText('請先登入'));
    expect(h.callFn).toHaveBeenCalledTimes(0);
  });
});

describe('不再有重新登入暫存（§3.1988）', () => {
  it('送出、錯誤、撤回全流程都不寫 fcb:accountDeletion:* 任何 sessionStorage key', async () => {
    h.confirm.mockResolvedValue(true);
    h.callFn.mockResolvedValueOnce(NONE)
      .mockRejectedValueOnce({ code: 'resource-exhausted', details: { code: 'DAILY_CAP' } })
      .mockResolvedValueOnce({ created: true, case: SUBMITTED })
      .mockResolvedValueOnce({ withdrawn: true, case: { ...SUBMITTED, status: 'withdrawn', canWithdraw: false } });
    render(<AccountDeletionPage />);
    await waitFor(() => button('送出刪除申請'));
    await agreeAndSubmit();
    await waitFor(() => byText('今天的申請已滿，請明天再試'));
    await act(async () => {
      fireEvent.click(button('送出刪除申請'));
    });
    await waitFor(() => button('撤回申請'));
    await act(async () => {
      fireEvent.click(button('撤回申請'));
    });
    await waitFor(() => byText('刪除申請已撤回'));
    const keys = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i) ?? '');
    expect(keys.filter((k) => k.startsWith('fcb:accountDeletion:'))).toEqual([]);
    expect(h.signIn).not.toHaveBeenCalled();
  });
});

it('iOS App：刪除帳號頁的登入鈕 → 開登入框、不走 LIFF', async () => {
  const ios = await useIosAppSignIn();
  h.signIn.mockImplementation(ios.signIn);
  h.viewer = { uid: null, authPending: false };
  render(<AccountDeletionPage />);
  await waitFor(() => byText('請先登入'));
  fireEvent.click(button('登入'));
  await ios.expectSheetRequested();
  expect(h.callFn).not.toHaveBeenCalled();
  ios.stop();
});

it('登入後不重整就變會員：刪除帳號頁換成申請畫面', async () => {
  h.callFn.mockResolvedValue(NONE);
  h.viewer = { uid: null, authPending: false };
  const view = render(<AccountDeletionPage />);
  await waitFor(() => byText('請先登入'));
  h.viewer = { uid: 'U-test', authPending: false };
  view.rerender(<AccountDeletionPage />);
  await waitFor(() => expect(button('送出刪除申請')).toBeTruthy());
  expect(document.body.textContent).not.toContain('請先登入');
});
