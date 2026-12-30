import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emit } from '@/core/events';

const native = vi.hoisted(() => ({ show: vi.fn<(uid: string) => Promise<boolean>>() }));
vi.mock('./bridge', () => ({ showNativeQr: native.show }));
vi.mock('@/data/user-roles', () => ({ useUserRoles: () => ({}) }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => ({ uid: 'U1', role: 'user' }) }));
vi.mock('@/features/profile/data/qr', () => ({
  buildIdentityQrPayload: (uid: string) => uid,
  renderQrToCanvas: async () => undefined,
}));

import { UidQrModal } from '@/features/profile/components/legacy/UidQrModal';

const shownModal = (): boolean => document.getElementById('uid-qr-modal')?.style.display === 'flex';
const channel = (): void => {
  (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { toosterxApp: {} } };
};
const open = async (): Promise<void> => {
  await act(async () => {
    emit('qr:open', {});
    await new Promise((r) => setTimeout(r, 20));
  });
};

beforeEach(() => { native.show.mockReset(); });
afterEach(() => {
  cleanup();
  delete (window as unknown as { webkit?: unknown }).webkit;
});

describe('QR 彈窗與 App 原生 QR', () => {
  it('沒有通道：照舊開彈窗，不問 App', async () => {
    render(<UidQrModal />);
    await open();
    expect(shownModal()).toBe(true);
    expect(native.show).not.toHaveBeenCalled();
  });

  it.each([false, true])('原生開成功就不開彈窗（第一次帶 defaultOpen=%s）', async (defaultOpen) => {
    channel();
    native.show.mockResolvedValue(true);
    render(<UidQrModal defaultOpen={defaultOpen} />);
    if (!defaultOpen) await open();
    else await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(native.show).toHaveBeenCalledExactlyOnceWith('U1');
    expect(shownModal()).toBe(false);
  });

  it.each([['回 false', () => Promise.resolve(false)], ['丟例外', () => Promise.reject(new Error('x'))]])(
    '原生%s：開網頁彈窗', async (_name, result) => {
      channel();
      native.show.mockImplementation(result);
      render(<UidQrModal />);
      await open();
      expect(shownModal()).toBe(true);
    });
});
