// SubgroupInviteAcceptDialog 的單元測試（Vitest + @testing-library/preact）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';

// useSubgroupT 回傳以 zh-TW.json 扁平化後的字典，保留 makeSubgroupT 實作。
vi.mock('../../subgroups-i18n', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../subgroups-i18n')>();
  const zhTW = (await import('../../locales-lazy/zh-TW.json')).default as Record<string, unknown>;
  const flatten = (
    obj: Record<string, unknown>,
    prefix = '',
    out: Record<string, string> = {},
  ): Record<string, string> => {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        flatten(v as Record<string, unknown>, key, out);
      } else {
        out[key] = String(v);
      }
    }
    return out;
  };
  const dict = flatten(zhTW);
  const st = orig.makeSubgroupT(dict);
  return {
    ...orig,
    useSubgroupT: () => st,
  };
});

// data/subgroup-invites 只 mock 呼叫端會用到的函式；inviteErrorKey 保留原實作。
vi.mock('../../data/subgroup-invites', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../data/subgroup-invites')>();
  return {
    ...orig,
    peekInvite: vi.fn(),
    acceptInvite: vi.fn(),
    clearPendingSgi: vi.fn(),
  };
});

vi.mock('@/ui/Toast', () => ({
  toast: { show: vi.fn() },
}));

vi.mock('@/core/overlay-back', () => ({
  pushOverlay: () => () => {},
}));

import { toast } from '@/ui/Toast';
import {
  acceptInvite,
  clearPendingSgi,
  peekInvite,
  type AcceptResult,
  type PeekResult,
} from '../../data/subgroup-invites';
import { SubgroupInviteAcceptDialog } from './SubgroupInviteAcceptDialog';

const mockPeek = vi.mocked(peekInvite);
const mockAccept = vi.mocked(acceptInvite);
const mockClear = vi.mocked(clearPendingSgi);
const mockToastShow = vi.mocked(toast.show);

function setup(): {
  onJoinClub: ReturnType<typeof vi.fn>;
  onDone: ReturnType<typeof vi.fn>;
} {
  const onJoinClub = vi.fn();
  const onDone = vi.fn();
  render(
    <SubgroupInviteAcceptDialog
      teamId="team1"
      sgi="sgi1"
      onJoinClub={onJoinClub}
      onDone={onDone}
    />,
  );
  return { onJoinClub, onDone };
}

const OK_RESULT: PeekResult = {
  status: 'OK',
  ivId: 'iv1',
  teamId: 'team1',
  teamName: '紅隊',
  sgId: 'sg1',
  sgName: 'A組',
  expiresAtMs: Date.now() + 60_000,
};

const JOINED_RESULT: AcceptResult = {
  status: 'JOINED',
  sgId: 'sg1',
  sgName: 'A組',
  teamId: 'team1',
  teamName: '紅隊',
  memberCount: 3,
};

beforeEach(() => {
  mockPeek.mockReset();
  mockAccept.mockReset();
  mockClear.mockReset();
  mockToastShow.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('SubgroupInviteAcceptDialog', () => {
  it('OK → 顯示標題（含俱樂部與小組名）→ 按「同意加入」呼叫 accept 一次並 toast、onDone、clearPendingSgi', async () => {
    mockPeek.mockResolvedValue(OK_RESULT);
    mockAccept.mockResolvedValue(JOINED_RESULT);
    const { onDone } = setup();

    await screen.findByText('是否同意加入 紅隊 A組？');

    fireEvent.click(screen.getByText('同意加入'));

    await waitFor(() => expect(mockAccept).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockToastShow).toHaveBeenCalledWith({
      message: '已加入「A組」小組。',
      tone: 'success',
    });
    expect(mockClear).toHaveBeenCalled();
  });

  it('OK → 按「先不要」不呼叫 accept、不送 toast，且 clear + onDone', async () => {
    mockPeek.mockResolvedValue(OK_RESULT);
    const { onDone } = setup();

    await screen.findByText('是否同意加入 紅隊 A組？');
    fireEvent.click(screen.getByText('先不要'));

    expect(mockAccept).not.toHaveBeenCalled();
    expect(mockToastShow).not.toHaveBeenCalled();
    expect(mockClear).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('NOT_MEMBER → 顯示提示與「加入俱樂部」，按下呼叫 onJoinClub 並 clear + onDone', async () => {
    mockPeek.mockResolvedValue({ status: 'NOT_MEMBER' });
    const { onJoinClub, onDone } = setup();

    await screen.findByText('先加入俱樂部，才能加入小組。');
    fireEvent.click(screen.getByText('加入俱樂部'));

    expect(onJoinClub).toHaveBeenCalledTimes(1);
    expect(mockClear).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('NOT_MEMBER → 按「關閉」也清暫存並 onDone', async () => {
    mockPeek.mockResolvedValue({ status: 'NOT_MEMBER' });
    const { onJoinClub, onDone } = setup();

    await screen.findByText('先加入俱樂部，才能加入小組。');
    expect(mockClear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('關閉'));

    expect(onJoinClub).not.toHaveBeenCalled();
    expect(mockClear).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('peek 錯誤終態 → 按「關閉」清暫存並 onDone', async () => {
    mockPeek.mockRejectedValue(new Error('boom'));
    const { onDone } = setup();

    await screen.findByText('發生問題，請稍後再試。');
    fireEvent.click(screen.getByText('關閉'));

    expect(mockClear).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('ALREADY_MEMBER → 顯示 already 文案並於顯示當下 clear', async () => {
    mockPeek.mockResolvedValue({ status: 'ALREADY_MEMBER', teamName: '紅隊', sgName: 'A組' });
    setup();

    await screen.findByText('你已經在「A組」小組。');
    await waitFor(() => expect(mockClear).toHaveBeenCalledTimes(1));
  });

  it.each([
    ['REVOKED', '這條邀請連結已失效。'],
    ['INVALID', '這條邀請連結已失效。'],
    ['EXPIRED', '這條邀請連結已過期。'],
    ['SUBGROUP_DELETED', '這個小組已不存在。'],
  ] as const)('%s → 顯示對應文案並於顯示當下 clear', async (status, expected) => {
    mockPeek.mockResolvedValue({ status } as PeekResult);
    setup();

    await screen.findByText(expected);
    await waitFor(() => expect(mockClear).toHaveBeenCalledTimes(1));
  });

  it('FULL → 顯示 full 文案並於顯示當下 clear', async () => {
    mockPeek.mockResolvedValue({ status: 'FULL', teamName: '紅隊', sgName: 'A組' });
    setup();

    await screen.findByText('這個小組已滿 200 人。');
    await waitFor(() => expect(mockClear).toHaveBeenCalledTimes(1));
  });

  it('peek 丟錯 → 顯示 error 且不 clear', async () => {
    mockPeek.mockRejectedValue(new Error('boom'));
    setup();

    await screen.findByText('發生問題，請稍後再試。');
    expect(mockClear).not.toHaveBeenCalled();
  });

  it('accept 非終態失敗 → toast error 且進入 error 終態（不停在 OK 讓人重按）', async () => {
    mockPeek.mockResolvedValue(OK_RESULT);
    mockAccept.mockRejectedValue(new Error('UNEXPECTED_FAILURE'));
    setup();

    await screen.findByText('是否同意加入 紅隊 A組？');
    fireEvent.click(screen.getByText('同意加入'));

    await screen.findByText('發生問題，請稍後再試。');
    expect(mockToastShow).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error' }));
    expect(screen.queryByText('同意加入')).toBeNull();
    expect(mockAccept).toHaveBeenCalledTimes(1);
  });

  it('accept 回 INVITE_INVALID → 進入「已失效」終態', async () => {
    mockPeek.mockResolvedValue(OK_RESULT);
    mockAccept.mockRejectedValue(new Error('INVITE_INVALID'));
    setup();

    await screen.findByText('是否同意加入 紅隊 A組？');
    fireEvent.click(screen.getByText('同意加入'));

    await screen.findByText('這條邀請連結已失效。');
    expect(screen.queryByText('同意加入')).toBeNull();
  });

  it('accept 帶終態錯誤碼（INVITE_REVOKED）→ 改顯示對應終態內文', async () => {
    mockPeek.mockResolvedValue(OK_RESULT);
    mockAccept.mockRejectedValue(new Error('INVITE_REVOKED'));
    setup();

    await screen.findByText('是否同意加入 紅隊 A組？');
    fireEvent.click(screen.getByText('同意加入'));

    await screen.findByText('這條邀請連結已失效。');
    expect(mockToastShow).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error' }));
  });

  it('peek 只呼叫一次', async () => {
    mockPeek.mockResolvedValue(OK_RESULT);
    setup();

    await waitFor(() => expect(mockPeek).toHaveBeenCalledTimes(1));
    // 再等一輪 microtask，確認沒有重複呼叫。
    await Promise.resolve();
    expect(mockPeek).toHaveBeenCalledTimes(1);
  });

  it('送出中按鈕停用、不重複送出（accept 用未 resolve 的 promise 驗證）', async () => {
    mockPeek.mockResolvedValue(OK_RESULT);
    const resolver: { fn: ((v: AcceptResult) => void) | null } = { fn: null };
    mockAccept.mockReturnValue(
      new Promise<AcceptResult>((resolve) => {
        resolver.fn = resolve;
      }),
    );
    setup();

    await screen.findByText('是否同意加入 紅隊 A組？');
    const okBtn = screen.getByText('同意加入').closest('button') as HTMLButtonElement;
    fireEvent.click(okBtn);

    await waitFor(() => expect(okBtn.disabled).toBe(true));
    // 第二次點擊應被擋下（busyRef 守門）。
    fireEvent.click(okBtn);
    expect(mockAccept).toHaveBeenCalledTimes(1);

    // 收尾：讓 pending promise 完成，避免影響後續。
    resolver.fn?.(JOINED_RESULT);
  });
});
