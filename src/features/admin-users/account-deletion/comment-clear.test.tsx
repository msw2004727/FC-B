// 後台試算與確認：留言清空／保留、申請來源、App 申請在生效日前不能確認、舊後端不顯示。
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AccountDeletionDryRunResponse, AccountDeletionListResponse } from '@/data/contract/callables';
import { toast } from '@/ui/Toast';

import { AccountDeletionPanel, type AccountDeletionApi } from './AccountDeletionPanel';
import { confirmBlock, confirmErrorKind, dryRunErrorKind } from './confirm-model';

afterEach(() => {
  cleanup();
  toast.clear();
});

const NOW = Date.UTC(2027, 0, 1, 4, 0);
const CASE = 'DR-2F7K9Q';
const FROM = Date.parse('2027-01-15T00:00:00+08:00');

function dry(patch: Partial<AccountDeletionDryRunResponse> = {}): AccountDeletionDryRunResponse {
  return {
    caseId: CASE,
    state: 'awaiting_confirmation',
    executable: true,
    blockingReasons: [],
    issued: true,
    summaryHash: 'b'.repeat(64),
    notIssuedReason: null,
    estimatedWrites: 20,
    writeLimit: 5000,
    writeLimitExceeded: false,
    summary: { totalsByAction: {}, pendingDecisions: [], manualOutOfScope: [] },
    reviewCounts: null,
    delegatedLocationIds: [],
    cappedLocationIds: [],
    summaryIssuedAtMs: NOW,
    summaryExpiresAtMs: NOW + 3_600_000,
    ...patch,
  };
}
const clear = { mode: 'clear' as const, clearFrom: FROM, count: 12, irreversible: true, notice: null };
const keep = { mode: 'keep' as const, clearFrom: FROM, count: 12, irreversible: false, notice: null };
const unset = { mode: 'keep' as const, clearFrom: null, count: 0, irreversible: false, notice: '尚未設定清空留言生效日' };
const trial = (res: AccountDeletionDryRunResponse) => ({ res, receivedAt: NOW, stale: null });

async function openTrial(res: AccountDeletionDryRunResponse, confirm?: AccountDeletionApi['confirm']): Promise<void> {
  const api: AccountDeletionApi = {
    list: async (): Promise<AccountDeletionListResponse> => ({
      action: 'list',
      enabled: true,
      truncated: false,
      limit: 200,
      items: [{
        caseId: CASE, state: 'awaiting_confirmation', manualFrom: null, execCursor: null, requestedAt: NOW,
        cancelBlockedReason: null, hasValidSnapshot: false, cancellable: true, deadlineAt: NOW + 1, dayN: 1,
        confirmationExpired: false, manualStep: null, displayName: '王示範',
      }],
    }),
    dryRun: async () => res,
    confirm: confirm ?? vi.fn(),
    cancel: vi.fn(),
    resume: vi.fn(),
  };
  render(<AccountDeletionPanel onBack={() => {}} api={api} now={() => NOW} />);
  await waitFor(() => expect(document.querySelector('[data-act="dry-run"]')).toBeTruthy());
  await act(async () => {
    fireEvent.click(document.querySelector('[data-act="dry-run"]')!);
  });
  await waitFor(() => expect(document.querySelector('[data-trial]')).toBeTruthy());
}
const button = (act_: string): HTMLButtonElement => document.querySelector(`[data-act="${act_}"]`) as HTMLButtonElement;
const line = (name: string): string | undefined => document.querySelector(`[data-${name}]`)?.textContent ?? undefined;

describe('試算結果', () => {
  it('清空：筆數與不可復原、來源網站；確認對話框同樣顯示', async () => {
    await openTrial(dry({ commentClear: clear, fromIosApp: false, iosBlocked: false }));
    expect(line('comment-clear')).toBe('留言與回覆：清空 12 則（不可復原）');
    expect(line('source')).toBe('申請來源：網站');
    expect(line('comment-unset')).toBeUndefined();
    await act(async () => {
      fireEvent.click(button('confirm-delete'));
    });
    const dialog = document.querySelector('#account-deletion-confirm-modal')!;
    expect(dialog.querySelector('[data-comment-clear]')?.textContent).toBe('留言與回覆：清空 12 則（不可復原）');
    expect(dialog.querySelector('[data-source]')?.textContent).toBe('申請來源：網站');
  });

  it('保留、App 來源且未被擋：可確認', async () => {
    await openTrial(dry({ commentClear: keep, fromIosApp: true, iosBlocked: false }));
    expect(line('comment-clear')).toBe('留言與回覆：保留');
    expect(line('source')).toBe('申請來源：iPhone App');
    expect(button('confirm-delete').disabled).toBe(false);
  });

  it('尚未設定生效日：有提示', async () => {
    await openTrial(dry({ commentClear: unset, fromIosApp: false, iosBlocked: false }));
    expect(line('comment-clear')).toBe('留言與回覆：保留');
    expect(line('comment-unset')).toBe('尚未設定清空留言生效日');
  });

  it('iosBlocked：確認鈕不能按，寫明原因', async () => {
    const res = dry({ commentClear: keep, fromIosApp: true, iosBlocked: true });
    await openTrial(res);
    expect(button('confirm-delete').disabled).toBe(true);
    expect(line('blockers')).toContain('iPhone App 的申請，清空生效日前不能確認');
    expect(confirmBlock(trial(res), true, NOW)).toBe('blocked');
  });

  it('舊後端沒有這些欄位：不顯示清空、保留或來源，照原本可確認', async () => {
    await openTrial(dry());
    for (const name of ['comment-clear', 'comment-unset', 'source']) expect(line(name)).toBeUndefined();
    expect(document.body.textContent).not.toContain('清空');
    expect(button('confirm-delete').disabled).toBe(false);
  });

  it('清空欄位形狀不對：不顯示，且不能確認', async () => {
    for (const bad of [{ ...clear, mode: 'x' }, { ...clear, count: -1 }, null]) {
      const res = dry({ commentClear: bad as never });
      expect(confirmBlock(trial(res), true, NOW)).toBe('incomplete');
    }
  });
});

describe('新錯誤碼', () => {
  it('歸類', () => {
    expect(confirmErrorKind('COMMENT_CLEAR_CONFIG_INVALID')).toBe('commentConfig');
    expect(dryRunErrorKind('COMMENT_CLEAR_CONFIG_INVALID')).toBe('commentConfig');
    expect(confirmErrorKind('IOS_CASE_BEFORE_CLEAR_DATE')).toBe('iosBeforeClear');
  });

  it.each([
    ['COMMENT_CLEAR_CONFIG_INVALID', '清空留言生效日讀取失敗，請重試', false],
    ['IOS_CASE_BEFORE_CLEAR_DATE', 'iPhone App 的申請，清空生效日前不能確認', true],
  ])('確認時回 %s：顯示中文', async (code, text, locked) => {
    await openTrial(dry({ commentClear: keep, fromIosApp: true, iosBlocked: false }), async () => {
      throw new Error(code);
    });
    await act(async () => {
      fireEvent.click(button('confirm-delete'));
    });
    await act(async () => {
      fireEvent.click(button('ack'));
    });
    await act(async () => {
      fireEvent.click(button('do-confirm'));
    });
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain(text));
    expect(button('do-confirm').disabled).toBe(locked);
  });
});
