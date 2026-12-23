import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  AccountDeletionConfirmResponse,
  AccountDeletionDryRunResponse,
  AccountDeletionListResponse,
  AccountDeletionListRow,
} from '@/data/contract/callables';
import { getToasts, toast } from '@/ui/Toast';

import { AccountDeletionPanel, type AccountDeletionApi } from './AccountDeletionPanel';

afterEach(() => {
  cleanup();
  toast.clear();
  vi.useRealTimers();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2027, 0, 1, 4, 0);
const CASE = 'DR-2F7K9Q';
const HASH = 'b'.repeat(64);

function row(patch: Partial<AccountDeletionListRow> = {}): AccountDeletionListRow {
  return {
    caseId: CASE,
    state: 'awaiting_confirmation',
    manualFrom: null,
    execCursor: null,
    requestedAt: NOW - 20 * DAY,
    cancelBlockedReason: null,
    hasValidSnapshot: false,
    cancellable: true,
    deadlineAt: NOW + 10 * DAY,
    dayN: 21,
    confirmationExpired: false,
    manualStep: null,
    displayName: '王示範',
    ...patch,
  };
}

function dry(patch: Partial<AccountDeletionDryRunResponse> = {}): AccountDeletionDryRunResponse {
  return {
    caseId: CASE,
    state: 'awaiting_confirmation',
    executable: true,
    blockingReasons: [],
    issued: true,
    summaryHash: HASH,
    notIssuedReason: null,
    estimatedWrites: 20,
    writeLimit: 5000,
    writeLimitExceeded: false,
    summary: {
      totalsByAction: { delete_owned_docs: 4, deidentify_placeholder: 3, transfer_host_or_cancel: 2, cancel_via_core: 1 },
      pendingDecisions: [],
      manualOutOfScope: [],
    },
    reviewCounts: { restricted: false, blockedByCount: 0, openReportCount: 0, eventBlacklistCount: 0 },
    delegatedLocationIds: ['cp.matches.players'],
    cappedLocationIds: [],
    summaryIssuedAtMs: NOW,
    summaryExpiresAtMs: NOW + 72 * HOUR,
    ...patch,
  };
}

interface Handlers {
  list?: () => Promise<AccountDeletionListResponse>;
  dryRun?: () => Promise<AccountDeletionDryRunResponse>;
  confirm?: (caseId: string, hash: string) => Promise<AccountDeletionConfirmResponse>;
}

function makeApi(h: Handlers = {}) {
  return {
    list: vi.fn(
      h.list ?? (async (): Promise<AccountDeletionListResponse> => ({
        action: 'list',
        enabled: true,
        truncated: false,
        limit: 200,
        items: [row()],
      })),
    ),
    dryRun: vi.fn(h.dryRun ?? (async () => dry())),
    confirm: vi.fn(
      h.confirm ??
        (async (caseId: string): Promise<AccountDeletionConfirmResponse> => ({
          caseId,
          action: 'confirm',
          confirmed: true,
          reason: null,
          state: 'executing',
        })),
    ),
    cancel: vi.fn(async () => {
      throw new Error('CANCEL_NOT_STUBBED');
    }),
    resume: vi.fn(async () => {
      throw new Error('RESUME_NOT_STUBBED');
    }),
  } satisfies AccountDeletionApi;
}

const clock = { now: NOW };

function draw(api: AccountDeletionApi): void {
  clock.now = NOW;
  render(<AccountDeletionPanel onBack={() => {}} api={api} now={() => clock.now} tickMs={20} />);
}

function q<T extends Element = HTMLElement>(sel: string): T | null {
  return document.querySelector<T>(sel);
}

function btn(act: string): HTMLButtonElement {
  return q<HTMLButtonElement>(`[data-act="${act}"]`) as HTMLButtonElement;
}

async function runDry(): Promise<void> {
  await waitFor(() => expect(btn('dry-run')).not.toBeNull());
  fireEvent.click(btn('dry-run'));
  await waitFor(() => expect(q('[data-trial]')).not.toBeNull());
}

async function openDialog(): Promise<void> {
  await runDry();
  fireEvent.click(btn('confirm-delete'));
  await waitFor(() => expect(q('#account-deletion-confirm-modal')).not.toBeNull());
}

function reason(): string {
  return q('[data-disabled-reason]')?.textContent ?? '';
}

function ack(): void {
  fireEvent.click(q('[data-act="ack"]') as HTMLInputElement);
}

describe('試算與確認刪除', () => {
  it('只有待確認的卡有「產生試算」；試算前沒有「確認刪除」', async () => {
    const api = makeApi({
      list: async () => ({
        action: 'list',
        enabled: true,
        truncated: false,
        limit: 200,
        items: [row(), row({ caseId: 'DR-OTHER1', state: 'cooling_off' })],
      }),
    });
    draw(api);
    await waitFor(() => expect(q(`[data-case="${CASE}"] [data-act="dry-run"]`)).not.toBeNull());
    expect(q('[data-case="DR-OTHER1"] [data-act="dry-run"]')).toBeNull();
    expect(q('[data-act="confirm-delete"]')).toBeNull();
  });

  it('試算結果：四類標籤、伺服器時間、賽事資料稍後清除；條件都過才可按', async () => {
    const api = makeApi();
    draw(api);
    await runDry();
    expect(api.dryRun).toHaveBeenCalledWith(CASE);
    const text = q('[data-trial]')?.textContent ?? '';
    expect(text).toContain('刪除4 筆');
    expect(text).toContain('改成匿名3 筆');
    expect(text).toContain('主辦活動（移交或取消）2 筆');
    expect(text).toContain('取消報名1 筆');
    expect(text).toContain('產生於 01/01 12:00');
    expect(text).toContain('有效至 01/04 12:00');
    expect(text).toContain('賽事資料稍後清除');
    expect(text).not.toContain('去識別');
    expect(btn('confirm-delete').disabled).toBe(false);
    expect(reason()).toBe('');
  });

  it('「撤銷刪除申請」是中性外框，紅色只留給確認刪除', async () => {
    draw(makeApi());
    await runDry();
    expect(btn('cancel').getAttribute('style') ?? '').not.toContain('--danger');
    expect(btn('confirm-delete').className).toBe('danger-btn');
  });

  it('過期：時間到自動停用並寫原因', async () => {
    draw(makeApi());
    await runDry();
    expect(btn('confirm-delete').disabled).toBe(false);
    clock.now = NOW + 72 * HOUR;
    await waitFor(() => expect(btn('confirm-delete').disabled).toBe(true));
    expect(reason()).toContain('試算已過期（超過 72 小時），請重新試算');
  });

  it('過期以收到回應後經過的時間計，手機時鐘快慢不影響', async () => {
    // 伺服器時間比本機慢 5 天：用本機時間直接比 expiresAt 會誤判過期
    draw(makeApi({ dryRun: async () => dry({ summaryIssuedAtMs: NOW - 5 * DAY, summaryExpiresAtMs: NOW - 2 * DAY }) }));
    await runDry();
    expect(btn('confirm-delete').disabled).toBe(false);
  });

  it.each([
    ['缺產生時間', { summaryIssuedAtMs: undefined }],
    ['缺到期時間', { summaryExpiresAtMs: undefined }],
  ])('%s：按鈕停用，寫「試算資料不完整，請重新試算」，不顯示本機時間', async (_label, patch) => {
    draw(makeApi({ dryRun: async () => dry(patch) }));
    await runDry();
    expect(btn('confirm-delete').disabled).toBe(true);
    expect(reason()).toContain('試算資料不完整，請重新試算');
    expect(q('[data-issued-at]')).toBeNull();
    fireEvent.click(btn('confirm-delete'));
    expect(q('#account-deletion-confirm-modal')).toBeNull();
  });

  it('有阻擋項：停用並列出阻擋', async () => {
    draw(
      makeApi({
        dryRun: async () =>
          dry({
            executable: false,
            blockingReasons: ['duty_unresolved'],
            issued: false,
            summaryHash: null,
            notIssuedReason: 'plan_not_executable',
            summaryIssuedAtMs: null,
            summaryExpiresAtMs: null,
            summary: { totalsByAction: { blocking_duty: 1 }, pendingDecisions: [], manualOutOfScope: [] },
          }),
      }),
    );
    await runDry();
    expect(btn('confirm-delete').disabled).toBe(true);
    expect(q('[data-blockers]')?.textContent).toContain('未移交的職務 1 筆');
    expect(reason()).toContain('有阻擋項，不能確認刪除');
  });

  it('總開關關閉：「產生試算」停用並寫原因', async () => {
    const api = makeApi({
      list: async () => ({ action: 'list', enabled: false, truncated: false, limit: 200, items: [row()] }),
    });
    draw(api);
    await waitFor(() => expect(btn('dry-run')).not.toBeNull());
    expect(btn('dry-run').disabled).toBe(true);
    expect(reason()).toBe('刪除功能目前關閉');
    fireEvent.click(btn('dry-run'));
    expect(api.dryRun).not.toHaveBeenCalled();
  });

  it('已有試算後總開關關閉：兩顆鈕都停用，原因同一句', async () => {
    const api = makeApi({
      confirm: async () => {
        throw new Error('ACCOUNT_DELETION_DISABLED');
      },
    });
    draw(api);
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    fireEvent.click(btn('do-confirm'));
    await waitFor(() => expect(q('[data-alert]')).not.toBeNull());
    fireEvent.click(q('#account-deletion-confirm-modal .modal-actions .outline-btn') as HTMLButtonElement);
    await waitFor(() => expect(q('#account-deletion-confirm-modal')).toBeNull());
    expect(btn('dry-run').disabled).toBe(true);
    expect(btn('confirm-delete').disabled).toBe(true);
    expect(reason()).toBe('刪除功能目前關閉');
  });

  it('試算回 ACCOUNT_DELETION_DISABLED：改成停用並提示', async () => {
    const api = makeApi({
      dryRun: async () => {
        throw new Error('ACCOUNT_DELETION_DISABLED');
      },
    });
    draw(api);
    await waitFor(() => expect(btn('dry-run')).not.toBeNull());
    fireEvent.click(btn('dry-run'));
    await waitFor(() => expect(btn('dry-run').disabled).toBe(true));
    expect(reason()).toBe('刪除功能目前關閉');
    expect(getToasts().some((item) => item.message === '刪除功能目前關閉')).toBe(true);
  });

  it('「產生試算」防連點：送出中只呼叫一次', async () => {
    let release: (v: AccountDeletionDryRunResponse) => void = () => {};
    const api = makeApi({ dryRun: () => new Promise((resolve) => (release = resolve)) });
    draw(api);
    await waitFor(() => expect(btn('dry-run')).not.toBeNull());
    fireEvent.click(btn('dry-run'));
    fireEvent.click(btn('dry-run'));
    await waitFor(() => expect(btn('dry-run').textContent).toBe('試算中…'));
    fireEvent.click(btn('dry-run'));
    expect(api.dryRun).toHaveBeenCalledTimes(1);
    await act(async () => release(dry()));
    await waitFor(() => expect(q('[data-trial]')).not.toBeNull());
  });

  it('第二步：勾選才可按；文案一句一行', async () => {
    draw(makeApi());
    await openDialog();
    const modal = q('#account-deletion-confirm-modal') as HTMLElement;
    const text = modal.textContent ?? '';
    expect(text).toContain('按下後立即開始刪除，不可復原');
    expect(text).toContain('案號 DR-2F7K9Q');
    expect(text).toContain('依 01/01 12:00 的試算');
    expect(text).toContain('之後同一個人重新註冊，不會帶著這些紀錄');
    expect(text).toContain('未結檢舉不會再出現在檢舉處理面板');
    expect(text).not.toContain('用新帳號回來');
    expect(btn('do-confirm').disabled).toBe(true);
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(true));
  });

  it('保護句：緊接在不可復原下一行，紅字且比不可復原低一級（顧問 §3.1923）', async () => {
    draw(makeApi());
    await openDialog();
    const guard = q('#account-deletion-confirm-modal [data-prod-guard]') as HTMLElement;
    expect(guard).not.toBeNull();
    expect(guard.textContent).toBe('正式實測通過前，不要對真實使用者的申請按確認。');
    expect(guard.previousElementSibling?.hasAttribute('data-irreversible')).toBe(true);
    expect(guard.style.color).toBe('var(--danger)');
    expect(guard.style.fontWeight).toBe('600');
    expect(guard.style.fontSize).toBe('0.82rem');
    const irr = guard.previousElementSibling as HTMLElement;
    expect(irr.style.fontWeight).toBe('700');
  });

  function listSeq(...results: (AccountDeletionListRow | Error)[]): () => Promise<AccountDeletionListResponse> {
    let i = 0;
    return async () => {
      const r = results[Math.min(i, results.length - 1)];
      i += 1;
      if (r === undefined) throw new Error('LIST_NOT_STUBBED');
      if (r instanceof Error) throw r;
      return { action: 'list', enabled: true, truncated: false, limit: 200, items: [r] };
    };
  }

  it('確認成功：帶 caseId 與 summaryHash，重新讀清單，卡片依伺服器變執行中', async () => {
    const api = makeApi({
      list: listSeq(row(), row({ state: 'executing', execCursor: 'step2_wait', hasValidSnapshot: true })),
    });
    draw(api);
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    fireEvent.click(btn('do-confirm'));
    await waitFor(() => expect(q('#account-deletion-confirm-modal')).toBeNull());
    expect(api.confirm).toHaveBeenCalledWith(CASE, HASH);
    expect(getToasts().some((item) => item.message === '已確認，開始刪除')).toBe(true);
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(q(`[data-case="${CASE}"]`)?.textContent).toContain('還原快照：有'));
    expect(q(`[data-case="${CASE}"]`)?.textContent).toContain('步驟 ②');
    expect(q(`[data-case="${CASE}"]`)?.textContent).toContain('執行中');
    expect(q('[data-act="confirm-delete"]')).toBeNull();
    expect(q('.reg-loading')).toBeNull();
  });

  it('確認成功但重讀清單失敗：保留本機執行中，顯示不阻擋的提示', async () => {
    const api = makeApi({ list: listSeq(row(), new Error('unavailable')) });
    draw(api);
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    fireEvent.click(btn('do-confirm'));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(getToasts().some((item) => item.message === '清單暫時無法更新，請稍後重新整理' && item.tone === 'warning')).toBe(true),
    );
    expect(q(`[data-case="${CASE}"]`)?.textContent).toContain('執行中');
    expect(q('[data-act="confirm-delete"]')).toBeNull();
    expect(q('[role="alert"]')).toBeNull();
  });

  it('確認防連點：送出中只呼叫一次、兩顆鈕都停用、不自動重送', async () => {
    let release: (v: AccountDeletionConfirmResponse) => void = () => {};
    const api = makeApi({ confirm: () => new Promise((resolve) => (release = resolve)) });
    draw(api);
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    fireEvent.click(btn('do-confirm'));
    fireEvent.click(btn('do-confirm'));
    await waitFor(() => expect(btn('do-confirm').textContent).toBe('送出中…'));
    expect(btn('do-confirm').disabled).toBe(true);
    expect((q('#account-deletion-confirm-modal .modal-actions .outline-btn') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(btn('do-confirm'));
    expect(api.confirm).toHaveBeenCalledTimes(1);
    await act(async () =>
      release({ caseId: CASE, action: 'confirm', confirmed: false, reason: 'summary_voided_hash_mismatch', state: 'awaiting_confirmation' }),
    );
    await waitFor(() => expect(q('[data-alert]')).not.toBeNull());
    expect(api.confirm).toHaveBeenCalledTimes(1);
  });

  it('雜湊不符（confirmed:false）：試算作廢、鎖住，關掉後卡片寫申請內容已變動', async () => {
    const api = makeApi({
      confirm: async (caseId) => ({
        caseId,
        action: 'confirm',
        confirmed: false,
        reason: 'summary_voided_hash_mismatch',
        state: 'awaiting_confirmation',
      }),
    });
    draw(api);
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    fireEvent.click(btn('do-confirm'));
    await waitFor(() => expect(q('[data-alert]')?.textContent).toBe('申請內容已變動，試算作廢，請重新試算'));
    expect(btn('do-confirm').disabled).toBe(true);
    fireEvent.click(q('#account-deletion-confirm-modal .modal-actions .outline-btn') as HTMLButtonElement);
    await waitFor(() => expect(q('#account-deletion-confirm-modal')).toBeNull());
    expect(btn('confirm-delete').disabled).toBe(true);
    expect(reason()).toContain('申請內容已變動，請重新試算');
    expect(api.confirm).toHaveBeenCalledTimes(1);
  });

  it('伺服器判定過期（confirmed:false）：提示重新試算', async () => {
    draw(
      makeApi({
        confirm: async (caseId) => ({
          caseId,
          action: 'confirm',
          confirmed: false,
          reason: 'summary_voided_expired',
          state: 'awaiting_confirmation',
        }),
      }),
    );
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    fireEvent.click(btn('do-confirm'));
    await waitFor(() => expect(q('[data-alert]')?.textContent).toBe('試算已過期，請重新試算'));
    expect(btn('do-confirm').disabled).toBe(true);
  });

  it('OWNER_ONLY：寫白名單原因並鎖住', async () => {
    const api = makeApi({
      confirm: async () => {
        throw new Error('OWNER_ONLY');
      },
    });
    draw(api);
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    fireEvent.click(btn('do-confirm'));
    await waitFor(() => expect(q('[data-alert]')?.textContent).toBe('你的帳號不在站長白名單，不能確認刪除'));
    expect(btn('do-confirm').disabled).toBe(true);
    expect(api.confirm).toHaveBeenCalledTimes(1);
  });

  it('SUMMARY_HASH_INVALID：鎖住並作廢試算，關掉後要重新試算', async () => {
    const api = makeApi({
      confirm: async () => {
        throw new Error('SUMMARY_HASH_INVALID');
      },
    });
    draw(api);
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    fireEvent.click(btn('do-confirm'));
    await waitFor(() => expect(q('[data-alert]')?.textContent).toBe('確認碼不符，試算作廢，請重新試算'));
    expect(btn('do-confirm').disabled).toBe(true);
    fireEvent.click(q('#account-deletion-confirm-modal .modal-actions .outline-btn') as HTMLButtonElement);
    await waitFor(() => expect(q('#account-deletion-confirm-modal')).toBeNull());
    expect(btn('confirm-delete').disabled).toBe(true);
    expect(reason()).toContain('申請內容已變動，請重新試算');
    expect(api.confirm).toHaveBeenCalledTimes(1);
  });

  it('未列舉的 confirmed:false：作廢試算，重讀後不能拿同一顆確認碼再送', async () => {
    const api = makeApi({
      confirm: async (caseId) => ({
        caseId,
        action: 'confirm',
        confirmed: false,
        reason: 'request_changed',
        state: 'awaiting_confirmation',
      }),
    });
    draw(api);
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    fireEvent.click(btn('do-confirm'));
    await waitFor(() => expect(q('[data-alert]')?.textContent).toBe('資料已變更，請重新整理'));
    fireEvent.click(q('#account-deletion-confirm-modal .modal-actions .outline-btn') as HTMLButtonElement);
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(btn('confirm-delete')).not.toBeNull());
    expect(btn('confirm-delete').disabled).toBe(true);
    expect(reason()).toContain('申請內容已變動，請重新試算');
  });

  it('對話框開著時試算過期：確認鈕跟著停用', async () => {
    draw(makeApi());
    await openDialog();
    ack();
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(false));
    clock.now = NOW + 72 * HOUR;
    await waitFor(() => expect(btn('do-confirm').disabled).toBe(true));
  });
});
