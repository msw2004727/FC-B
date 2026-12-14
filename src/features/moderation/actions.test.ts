import { describe, expect, it, vi, beforeEach } from 'vitest';

const appConfirmMock = vi.fn();
vi.mock('@/ui/AppConfirm', () => ({
  appConfirm: (...args: unknown[]) => appConfirmMock(...args),
}));

const toastShowMock = vi.fn();
vi.mock('@/ui/Toast', () => ({
  toast: { show: (...args: unknown[]) => toastShowMock(...args) },
}));

const t = (k: string, p?: Record<string, string | number>): string =>
  p && typeof p.name === 'string' ? `${k}:${p.name}` : k;
vi.mock('./moderation-i18n', () => ({
  useModerationT: () => t,
  getModerationT: async () => t,
}));

const blockUserMock = vi.fn();
const unblockUserMock = vi.fn();
vi.mock('./data/block-store', () => {
  class BlockCallError extends Error {
    readonly code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  }
  return {
    BlockCallError,
    blockUser: (...args: unknown[]) => blockUserMock(...args),
    unblockUser: (...args: unknown[]) => unblockUserMock(...args),
  };
});

import { confirmBlock, confirmUnblock } from './actions';
import { BlockCallError } from './data/block-store';

describe('confirmBlock', () => {
  beforeEach(() => vi.clearAllMocks());

  it('取消確認不呼叫 blockUser', async () => {
    appConfirmMock.mockResolvedValue(false);
    await confirmBlock({ uid: 'U1', name: 'Alice' });
    expect(blockUserMock).not.toHaveBeenCalled();
  });

  it('確認後呼叫 blockUser 與成功 toast', async () => {
    appConfirmMock.mockResolvedValue(true);
    blockUserMock.mockResolvedValue('ok');
    await confirmBlock({ uid: 'U1', name: 'Alice' });
    expect(blockUserMock).toHaveBeenCalled();
    expect(toastShowMock).toHaveBeenCalledWith({ message: 'blockedToast', tone: 'success' });
  });

  it('BLOCK_LIST_FULL → err.blockFull', async () => {
    appConfirmMock.mockResolvedValue(true);
    blockUserMock.mockRejectedValue(new BlockCallError('BLOCK_LIST_FULL'));
    await confirmBlock({ uid: 'U1', name: 'Alice' });
    expect(toastShowMock).toHaveBeenCalledWith({ message: 'err.blockFull', tone: 'error' });
  });

  it("'demo' 不 toast", async () => {
    appConfirmMock.mockResolvedValue(true);
    blockUserMock.mockResolvedValue('demo');
    await confirmBlock({ uid: 'U1', name: 'Alice' });
    expect(toastShowMock).not.toHaveBeenCalled();
  });
});

describe('confirmUnblock', () => {
  beforeEach(() => vi.clearAllMocks());

  it('danger 為 false', async () => {
    appConfirmMock.mockResolvedValue(true);
    unblockUserMock.mockResolvedValue('ok');
    await confirmUnblock({ uid: 'U1', name: 'Alice' });
    expect(appConfirmMock).toHaveBeenCalledWith(
      'unblockConfirm:Alice',
      expect.objectContaining({ danger: false }),
    );
  });
});
