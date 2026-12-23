import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  AccountDeletionCancelResponse,
  AccountDeletionConfirmResponse,
  AccountDeletionDryRunResponse,
  AccountDeletionListResponse,
  AccountDeletionListRow,
  AccountDeletionReasonCode,
  AccountDeletionResumeResponse,
} from '@/data/contract/callables';
import { getToasts, toast } from '@/ui/Toast';

import { AccountDeletionPanel } from './AccountDeletionPanel';

afterEach(() => {
  cleanup();
  toast.clear();
});

const NOW = Date.UTC(2027, 0, 1, 4, 0);
const DAY = 86_400_000;

function row(patch: Partial<AccountDeletionListRow> = {}): AccountDeletionListRow {
  return {
    caseId: 'DR-2F7K9Q',
    state: 'cooling_off',
    manualFrom: null,
    execCursor: null,
    requestedAt: NOW,
    cancelBlockedReason: null,
    hasValidSnapshot: false,
    cancellable: true,
    deadlineAt: NOW + 10 * DAY,
    dayN: 1,
    confirmationExpired: false,
    manualStep: null,
    displayName: '王示範',
    ...patch,
  };
}

function res(
  items: AccountDeletionListRow[],
  patch: Partial<AccountDeletionListResponse> = {},
): AccountDeletionListResponse {
  return { action: 'list', enabled: true, truncated: false, limit: 200, items, ...patch };
}

interface ApiHandlers {
  list?: () => Promise<AccountDeletionListResponse>;
  cancel?: (caseId: string, reasonCode: AccountDeletionReasonCode) => Promise<AccountDeletionCancelResponse>;
  resume?: (caseId: string, reasonCode: AccountDeletionReasonCode) => Promise<AccountDeletionResumeResponse>;
}

function makeApi(h: ApiHandlers = {}) {
  const listImpl: () => Promise<AccountDeletionListResponse> = h.list ?? (async () => res([]));
  const cancelImpl: (
    caseId: string,
    reasonCode: AccountDeletionReasonCode,
  ) => Promise<AccountDeletionCancelResponse> =
    h.cancel ??
    (async (caseId) => ({ caseId, action: 'cancel', cancelled: true, state: 'withdrawn' }));
  const resumeImpl: (
    caseId: string,
    reasonCode: AccountDeletionReasonCode,
  ) => Promise<AccountDeletionResumeResponse> =
    h.resume ??
    (async (caseId) => ({
      caseId,
      action: 'resume',
      resumed: true,
      state: 'executing',
      resumeCursor: 'step1_lockout',
    }));
  return {
    list: vi.fn(listImpl),
    cancel: vi.fn(cancelImpl),
    resume: vi.fn(resumeImpl),
    dryRun: vi.fn(async (): Promise<AccountDeletionDryRunResponse> => {
      throw new Error('DRY_RUN_NOT_STUBBED');
    }),
    confirm: vi.fn(async (): Promise<AccountDeletionConfirmResponse> => {
      throw new Error('CONFIRM_NOT_STUBBED');
    }),
  };
}

function draw(api: ReturnType<typeof makeApi>): void {
  render(<AccountDeletionPanel onBack={() => {}} api={api} now={() => NOW} />);
}

function card(caseId: string): HTMLElement | null {
  return document.querySelector(`[data-case="${caseId}"]`);
}

/** 選原因：照 CpRemovalModal 測試的寫法包在 act 裡，讓 Preact 先重繪再按確認。 */
function pick(value: string): void {
  const select = document.querySelector('#ada-reason') as HTMLSelectElement;
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function dialogEl(): HTMLElement {
  return document.getElementById('account-deletion-admin-modal') as HTMLElement;
}

describe('AccountDeletionPanel 列表', () => {
  it('畫出名字、狀態、案號、期限，且不出現 uid', async () => {
    const api = makeApi({ list: async () => res([row()]) });
    draw(api);
    await waitFor(() => expect(card('DR-2F7K9Q')).not.toBeNull());

    const text = document.body.textContent ?? '';
    expect(text).toContain('王示範');
    expect(text).toContain('冷靜期');
    expect(text).toContain('DR-2F7K9Q');
    expect(text).toContain('期限 01/11（剩 10 天）');
    expect(text).not.toMatch(/U[0-9a-f]{32}/);
  });

  it('truncated 顯示截斷提示、enabled false 顯示總開關關閉', async () => {
    const api = makeApi({
      list: async () => res([row()], { truncated: true, limit: 200, enabled: false }),
    });
    draw(api);
    await waitFor(() => expect(document.body.textContent).toContain('僅列出前 200 筆'));
    expect(document.body.textContent).toContain('總開關關閉中');
    expect(document.querySelector('[data-truncated]')).not.toBeNull();
    expect(document.querySelector('[data-switch-off]')).not.toBeNull();
  });

  it('不可取消的列：按鈕 disabled 並顯示原因', async () => {
    const api = makeApi({
      list: async () =>
        res([
          row({ caseId: 'DR-A', cancellable: false, hasValidSnapshot: false, cancelBlockedReason: null }),
          row({
            caseId: 'DR-B',
            cancellable: false,
            hasValidSnapshot: false,
            cancelBlockedReason: 'restore_snapshot_invalid',
          }),
        ]),
    });
    draw(api);
    await waitFor(() => expect(card('DR-A')).not.toBeNull());

    const a = card('DR-A')!;
    const btnA = a.querySelector('[data-act="cancel"]') as HTMLButtonElement;
    expect(btnA).not.toBeNull();
    expect(btnA.disabled).toBe(true);
    expect(a.textContent).toContain('沒有還原快照，請先續跑再撤銷');

    const b = card('DR-B')!;
    const btnB = b.querySelector('[data-act="cancel"]') as HTMLButtonElement;
    expect(btnB.disabled).toBe(true);
    expect(b.textContent).toContain('還原快照不合法，請找工程');
  });

  it('步驟 ③ 需人工：沒有取消鈕，有只能續跑的提示', async () => {
    const api = makeApi({
      list: async () =>
        res([
          row({
            caseId: 'DR-C',
            state: 'manual_review',
            manualFrom: 'executing',
            execCursor: 'step3_ready',
            hasValidSnapshot: true,
            cancellable: false,
          }),
        ]),
    });
    draw(api);
    await waitFor(() => expect(card('DR-C')).not.toBeNull());

    const c = card('DR-C')!;
    expect(c.querySelector('[data-act="cancel"]')).toBeNull();
    expect(c.textContent).toContain('已進入不可回復的步驟，只能續跑');
    expect(c.querySelector('[data-act="resume"]')).not.toBeNull();
  });

  it('需人工原因：lockUncertain 紅字、restoreStuck 紅字且無「先續跑再撤銷」', async () => {
    const api = makeApi({
      list: async () =>
        res([
          row({
            caseId: 'DR-L',
            state: 'manual_review',
            manualFrom: 'executing',
            execCursor: 'step2_wait',
            hasValidSnapshot: true,
            cancellable: true,
            cancelBlockedReason: 'restore_failed',
            lockUncertain: true,
          }),
          row({ caseId: 'DR-S', state: 'withdrawn', cancellable: false, hasValidSnapshot: false, restoreStuck: true }),
        ]),
    });
    draw(api);
    await waitFor(() => expect(card('DR-L')).not.toBeNull());

    const l = card('DR-L')!.querySelector('[data-manual-note]') as HTMLElement;
    expect(l.getAttribute('data-manual-note')).toBe('danger');
    expect(l.style.color).toBe('var(--danger)');
    expect(l.textContent).toBe('帳號可能沒鎖住，先別按撤銷或續跑，請找工程');

    const s = card('DR-S')!;
    const sNote = s.querySelector('[data-manual-note]') as HTMLElement;
    expect(sNote.getAttribute('data-manual-note')).toBe('danger');
    expect(sNote.textContent).toBe('還原卡住，帳號可能還鎖著，請找工程');
    expect(s.textContent).not.toContain('先續跑再撤銷');
    expect(s.querySelector('[data-act="resume"]')).toBeNull();
  });

  it('需人工原因：撤銷中斷提示再按一次撤銷；未知代碼 fallback；步驟 ③ 後顯示實際卡住的步驟', async () => {
    const api = makeApi({
      list: async () =>
        res([
          row({
            caseId: 'DR-I',
            state: 'manual_review',
            manualFrom: 'executing',
            execCursor: 'step2_wait',
            hasValidSnapshot: true,
            cancellable: true,
            cancelBlockedReason: 'cancel_interrupted',
            manualStep: 'step2_wait',
          }),
          row({
            caseId: 'DR-U',
            state: 'manual_review',
            manualFrom: 'executing',
            execCursor: 'step2_wait',
            hasValidSnapshot: true,
            cancellable: true,
            cancelBlockedReason: 'brand_new_reason',
          }),
          row({
            caseId: 'DR-R',
            state: 'manual_review',
            manualFrom: 'executing',
            execCursor: 'step3_ready',
            hasValidSnapshot: true,
            cancellable: false,
            manualStep: 'residual_scan',
          }),
        ]),
    });
    draw(api);
    await waitFor(() => expect(card('DR-I')).not.toBeNull());

    expect(card('DR-I')!.querySelector('[data-manual-note]')?.textContent).toBe('撤銷中斷，請再按一次撤銷');
    expect(card('DR-U')!.querySelector('[data-manual-note]')?.textContent).toBe(
      '原因代碼 brand_new_reason，請找工程',
    );
    const r = card('DR-R')!;
    expect(r.querySelector('[data-stuck-step]')?.textContent).toBe('卡在：殘留檢查');
    expect(r.textContent).not.toContain('取消未來報名');
    expect(r.querySelector('[data-manual-note]')?.textContent).toBe('請按續跑重試，再失敗找工程');
  });

  it('list 失敗顯示載入失敗與重試，按重試再呼叫 list', async () => {
    let calls = 0;
    const api = makeApi({
      list: async () => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        return res([row()]);
      },
    });
    draw(api);
    await waitFor(() => expect(document.body.textContent).toContain('載入失敗'));

    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(card('DR-2F7K9Q')).not.toBeNull());
  });
});

describe('AccountDeletionPanel 對話框', () => {
  it('原因下拉：取消六個選項、續跑只有系統異常與其他', async () => {
    const api = makeApi({
      list: async () =>
        res([
          row({
            caseId: 'DR-R',
            state: 'manual_review',
            manualFrom: 'executing',
            execCursor: 'step1_lockout',
            hasValidSnapshot: true,
            cancellable: true,
          }),
        ]),
    });
    draw(api);
    await waitFor(() => expect(card('DR-R')).not.toBeNull());

    fireEvent.click(card('DR-R')!.querySelector('[data-act="cancel"]')!);
    const cancelSelect = document.querySelector('#ada-reason') as HTMLSelectElement;
    expect([...cancelSelect.options].map((o) => o.textContent)).toEqual([
      '請選擇',
      '本人透過客服要求撤回',
      '重複申請',
      '無法確認本人',
      '依法須保留',
      '系統異常',
      '其他',
    ]);

    fireEvent.click(within(dialogEl()).getByRole('button', { name: '返回' }));
    await waitFor(() => expect(document.querySelector('#ada-reason')).toBeNull());

    fireEvent.click(card('DR-R')!.querySelector('[data-act="resume"]')!);
    const resumeSelect = document.querySelector('#ada-reason') as HTMLSelectElement;
    expect([...resumeSelect.options].map((o) => o.textContent)).toEqual(['請選擇', '系統異常', '其他']);
  });

  it('沒選原因按確認：顯示請選擇原因，不呼叫 API', async () => {
    const api = makeApi({ list: async () => res([row({ caseId: 'DR-M' })]) });
    draw(api);
    await waitFor(() => expect(card('DR-M')).not.toBeNull());

    fireEvent.click(card('DR-M')!.querySelector('[data-act="cancel"]')!);
    fireEvent.click(document.querySelector('[data-act="confirm"]')!);

    expect(document.querySelector('[data-missing]')?.textContent).toBe('請選擇原因');
    expect(api.cancel).not.toHaveBeenCalled();
  });

  it('撤銷用字（§3.1988）：卡片按鈕、確認框標題、不會刪除帳號說明與確認鈕', async () => {
    const api = makeApi({
      list: async () =>
        res([
          row({ caseId: 'DR-P' }),
          row({
            caseId: 'DR-E',
            state: 'manual_review',
            manualFrom: 'executing',
            execCursor: 'step1_lockout',
            hasValidSnapshot: true,
            cancellable: true,
          }),
        ]),
    });
    draw(api);
    await waitFor(() => expect(card('DR-P')).not.toBeNull());

    for (const id of ['DR-P', 'DR-E']) {
      const btn = card(id)!.querySelector('[data-act="cancel"]') as HTMLButtonElement;
      expect(btn.textContent?.trim()).toBe('撤銷刪除申請');
      fireEvent.click(btn);
      expect(document.getElementById('ada-title')?.textContent).toBe('撤銷這位使用者的刪除申請？');
      expect(dialogEl().textContent).toContain('撤銷後不會刪除帳號');
      expect(document.querySelector('[data-act="confirm"]')?.textContent?.trim()).toBe('確認撤銷');
      fireEvent.click(within(dialogEl()).getByRole('button', { name: '返回' }));
      await waitFor(() => expect(document.getElementById('ada-title')).toBeNull());
    }
  });

  it('取消成功：帶 caseId 與原因呼叫、移除該列、toast 已撤銷申請', async () => {
    const api = makeApi({ list: async () => res([row({ caseId: 'DR-K' })]) });
    draw(api);
    await waitFor(() => expect(card('DR-K')).not.toBeNull());

    fireEvent.click(card('DR-K')!.querySelector('[data-act="cancel"]')!);
    pick('other');
    fireEvent.click(document.querySelector('[data-act="confirm"]')!);

    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('DR-K', 'other'));
    await waitFor(() => expect(card('DR-K')).toBeNull());
    expect(getToasts().some((item) => item.message === '已撤銷申請')).toBe(true);
  });

  it('取消回 CANCEL_NO_SNAPSHOT：顯示錯誤與改為續跑，切到續跑對話框', async () => {
    const api = makeApi({
      list: async () =>
        res([
          row({
            caseId: 'DR-N',
            state: 'manual_review',
            manualFrom: 'executing',
            execCursor: 'step1_lockout',
            hasValidSnapshot: false,
            cancellable: true,
          }),
        ]),
      cancel: async () => {
        throw { message: 'CANCEL_NO_SNAPSHOT' };
      },
    });
    draw(api);
    await waitFor(() => expect(card('DR-N')).not.toBeNull());

    fireEvent.click(card('DR-N')!.querySelector('[data-act="cancel"]')!);
    pick('system_error');
    fireEvent.click(document.querySelector('[data-act="confirm"]')!);

    await waitFor(() => expect(document.querySelector('[data-alert]')?.textContent).toContain('沒有還原快照，請先續跑再撤銷'));
    const toResume = document.querySelector('[data-act="to-resume"]') as HTMLButtonElement;
    expect(toResume).not.toBeNull();
    fireEvent.click(toResume);

    await waitFor(() => expect(document.getElementById('ada-title')?.textContent).toBe('續跑刪除流程'));
  });

  it('步驟 ③ 續跑成功：標記已排入、按鈕停用且不重複呼叫', async () => {
    const api = makeApi({
      list: async () =>
        res([
          row({
            caseId: 'DR-Q',
            state: 'manual_review',
            manualFrom: 'executing',
            execCursor: 'step3_ready',
            hasValidSnapshot: true,
            cancellable: false,
          }),
        ]),
      resume: async (caseId) => ({
        caseId,
        action: 'resume',
        resumed: true,
        state: 'executing',
        resumeCursor: 'step3_ready',
      }),
    });
    draw(api);
    await waitFor(() => expect(card('DR-Q')).not.toBeNull());

    fireEvent.click(card('DR-Q')!.querySelector('[data-act="resume"]')!);
    pick('system_error');
    fireEvent.click(document.querySelector('[data-act="confirm"]')!);

    await waitFor(() => expect(card('DR-Q')!.querySelector('[data-queued]')).not.toBeNull());
    const q = card('DR-Q')!;
    expect(q.textContent).toContain('已排入，約 15 分鐘內開始');
    const btn = q.querySelector('[data-act="resume"]') as HTMLButtonElement;
    expect(btn.textContent).toBe('已排入');
    expect(btn.disabled).toBe(true);

    fireEvent.click(btn);
    expect(api.resume).toHaveBeenCalledTimes(1);
  });

  it('確認鈕連點兩下只呼叫一次', async () => {
    let resolveCancel: ((r: AccountDeletionCancelResponse) => void) | null = null;
    const api = makeApi({
      list: async () => res([row({ caseId: 'DR-D' })]),
      cancel: () =>
        new Promise<AccountDeletionCancelResponse>((resolve) => {
          resolveCancel = resolve;
        }),
    });
    draw(api);
    await waitFor(() => expect(card('DR-D')).not.toBeNull());

    fireEvent.click(card('DR-D')!.querySelector('[data-act="cancel"]')!);
    pick('other');
    const confirm = document.querySelector('[data-act="confirm"]')!;
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(api.cancel).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveCancel?.({ caseId: 'DR-D', action: 'cancel', cancelled: true, state: 'withdrawn' });
    });
  });

  it('總開關關閉：步驟①沒快照可續跑、步驟②有快照不可續跑', async () => {
    const api = makeApi({
      list: async () =>
        res(
          [
            row({
              caseId: 'DR-OFF1',
              state: 'manual_review',
              manualFrom: 'executing',
              execCursor: 'step1_lockout',
              hasValidSnapshot: false,
              cancellable: true,
            }),
            row({
              caseId: 'DR-OFF2',
              state: 'manual_review',
              manualFrom: 'executing',
              execCursor: 'step2_wait',
              hasValidSnapshot: true,
              cancellable: true,
            }),
          ],
          { enabled: false },
        ),
    });
    draw(api);
    await waitFor(() => expect(card('DR-OFF1')).not.toBeNull());

    const c1 = card('DR-OFF1')!;
    const btn1 = c1.querySelector('[data-act="resume"]') as HTMLButtonElement;
    expect(btn1.disabled).toBe(false);
    expect(c1.querySelector('[data-off-exception]')?.textContent).toBe('總開關關閉時仍可續跑：只做步驟 ①');

    const c2 = card('DR-OFF2')!;
    const btn2 = c2.querySelector('[data-act="resume"]') as HTMLButtonElement;
    expect(btn2.disabled).toBe(true);
    expect(c2.querySelector('[data-disabled-reason]')?.textContent).toContain('總開關關閉中，不能續跑');
  });
});
