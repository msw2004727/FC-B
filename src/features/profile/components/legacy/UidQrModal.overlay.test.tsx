// 我的 QR 彈窗與返回鍵（真的 history）。
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { emit } from '@/core/events';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { enterPage, pressBack, step } from '@/core/overlay-back.history-test-utils';
import { Modal } from '@/ui/Modal';
import { UidQrModal } from './UidQrModal';

vi.mock('../../data/viewer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/viewer')>();
  const guest = actual.createGuestViewer();
  return { ...actual, useViewer: () => guest };
});

vi.mock('@/data/user-roles', () => ({ useUserRoles: () => ({}) }));

afterEach(() => {
  cleanup();
  _resetOverlayBackForTest();
});

const shown = (): boolean => document.getElementById('uid-qr-modal')?.style.display === 'flex';
const closeButton = (): HTMLButtonElement => document.querySelector('.uid-qr-close') as HTMLButtonElement;
const open = () => step(() => { emit('qr:open', {}); });

describe('UidQrModal 返回鍵', () => {
  it('返回關彈窗並留在原頁，再按一次才離開', async () => {
    const { prev, page } = enterPage();
    render(<UidQrModal />);
    await open();
    expect(shown()).toBe(true);
    await pressBack();
    expect(shown()).toBe(false);
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('延遲載入首次掛載（defaultOpen）也攔返回鍵', async () => {
    const { page } = enterPage();
    render(<UidQrModal defaultOpen />);
    await step();
    await pressBack();
    expect(shown()).toBe(false);
    expect(location.pathname).toBe(page);
  });

  it('按 ✕ 或點遮罩關閉不多退一頁、不留紀錄；可再開', async () => {
    const { prev, page } = enterPage();
    render(<UidQrModal />);
    await open();
    await step(() => { fireEvent.click(closeButton()); });
    expect(location.pathname).toBe(page);
    await open();
    await step(() => { fireEvent.click(document.getElementById('uid-qr-modal') as HTMLElement); });
    expect(location.pathname).toBe(page);
    // 同一刻關了又開
    await open();
    await step(() => { fireEvent.click(closeButton()); emit('qr:open', {}); });
    expect(shown()).toBe(true);
    await step(() => { fireEvent.click(closeButton()); });
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('開著時卸載會收乾淨；重掛載仍正常', async () => {
    const { prev, page } = enterPage();
    const first = render(<UidQrModal defaultOpen />);
    await step();
    let second: ReturnType<typeof render> | null = null;
    await step(() => { first.unmount(); second = render(<UidQrModal defaultOpen />); });
    await pressBack();
    expect(shown()).toBe(false);
    expect(location.pathname).toBe(page);
    await open();
    await step(() => { second?.unmount(); });
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('疊在另一個彈窗上時，返回只關最上層', async () => {
    const { page } = enterPage();
    const onClose = vi.fn();
    render(<Modal open title="下層" onClose={onClose}>內容</Modal>);
    render(<UidQrModal />);
    await open();
    await pressBack();
    expect(shown()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    await pressBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(location.pathname).toBe(page);
  });
});
