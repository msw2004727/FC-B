import { useIosAppSignIn } from '@/features/ios-login/ios-entry.testkit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import type { ViewerView } from '../data/viewer';
import { createGuestViewer, createMinimalViewer } from '../data/viewer';
import QrPage from './QrPage';

const mockViewerState: { current: ViewerView } = {
  current: createGuestViewer(),
};

const mockRolesState: { current: Record<string, string> } = {
  current: {},
};

const mockRenderQrToCanvas = vi.fn<
  (canvas: HTMLCanvasElement, text: string) => Promise<void>
>();

vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  useT: () => (key: string) => key,
}));

vi.mock('../data/viewer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/viewer')>();
  return {
    ...actual,
    useViewer: () => mockViewerState.current,
  };
});

vi.mock('@/data/user-roles', () => ({
  useUserRoles: () => mockRolesState.current,
  loadUserRoles: vi.fn(async () => mockRolesState.current),
  getCachedUserLevel: vi.fn(() => undefined),
}));

vi.mock('../data/qr', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/qr')>();
  return {
    ...actual,
    renderQrToCanvas: (canvas: HTMLCanvasElement, text: string) =>
      mockRenderQrToCanvas(canvas, text),
  };
});

beforeEach(() => {
  mockViewerState.current = createGuestViewer();
  mockRolesState.current = {};
  mockRenderQrToCanvas.mockReset();
  mockRenderQrToCanvas.mockImplementation(async (canvas) => {
    canvas.dataset.rendered = '1';
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('QrPage (/profile/qr legacy #page-qrcode DOM, M-028)', () => {
  it('renders legacy #page-qrcode structure and hides raw UID text for regular user', async () => {
    const uid = 'Uuser1234567890abcdef1234567890ab';
    mockViewerState.current = createMinimalViewer(uid);
    mockRolesState.current = { [uid]: 'user' };

    const { container, queryByText } = render(
      <LocationProvider>
        <QrPage />
      </LocationProvider>,
    );

    expect(container.querySelector('.legacy-ui section#page-qrcode')).not.toBeNull();
    expect(container.querySelector('#page-qrcode .page-header .back-btn')).not.toBeNull();
    expect(container.querySelector('#page-qrcode .page-header h2')?.textContent).toBe(
      '我的 QR Code',
    );
    expect(container.querySelector('#page-qr-canvas.qr-box')).not.toBeNull();

    await waitFor(() => {
      expect(mockRenderQrToCanvas).toHaveBeenCalledTimes(1);
    });

    expect(container.querySelector('#page-qr-uid')?.textContent).toBe('簽到 QR Code');
    expect(queryByText('掃碼查看個人資料卡片')).not.toBeNull();
    expect(queryByText(uid)).toBeNull();
  });

  it('shows raw UID in #page-qr-uid for admin role', async () => {
    const uid = 'Uadmin1234567890abcdef1234567890a';
    mockViewerState.current = {
      ...createMinimalViewer(uid),
      role: 'admin',
    };
    mockRolesState.current = { [uid]: 'admin' };

    const { container } = render(
      <LocationProvider>
        <QrPage />
      </LocationProvider>,
    );

    await waitFor(() => {
      expect(mockRenderQrToCanvas).toHaveBeenCalledTimes(1);
    });

    expect(container.querySelector('#page-qr-uid')?.textContent).toBe(uid);
  });

  it('shows guest login prompt and LINE login button when unauthenticated', () => {
    mockViewerState.current = createGuestViewer();

    const { getByText } = render(
      <LocationProvider>
        <QrPage />
      </LocationProvider>,
    );

    expect(getByText('登入後即可顯示簽到 QR Code')).not.toBeNull();
    expect(getByText('LINE 登入')).not.toBeNull();
    expect(mockRenderQrToCanvas).not.toHaveBeenCalled();
    expect(document.querySelector('.line-avatar-spinner')).toBeNull();
  });

  // L-43：登入狀態還沒判定時當載入中，不先閃登入提示與登入鈕；判定未登入後才顯示。
  it('登入狀態尚未判定時顯示載入圈，不顯示登入提示；判定後才顯示', () => {
    mockViewerState.current = { ...createGuestViewer(), authPending: true };
    const view = render(
      <LocationProvider>
        <QrPage />
      </LocationProvider>,
    );
    expect(view.queryByText('登入後即可顯示簽到 QR Code')).toBeNull();
    expect(view.queryByText('LINE 登入')).toBeNull();
    expect(document.querySelector('.line-avatar-spinner')).not.toBeNull();
    expect(mockRenderQrToCanvas).not.toHaveBeenCalled();

    mockViewerState.current = createGuestViewer();
    view.rerender(
      <LocationProvider>
        <QrPage />
      </LocationProvider>,
    );
    expect(view.getByText('登入後即可顯示簽到 QR Code')).not.toBeNull();
    expect(document.querySelector('.line-avatar-spinner')).toBeNull();
  });

  it('產生中方塊內有既有旋轉圈，完成後換成 canvas', async () => {
    const uid = 'Uuser1234567890abcdef1234567890ab';
    mockViewerState.current = createMinimalViewer(uid);
    let resolveQr: (() => void) | undefined;
    mockRenderQrToCanvas.mockReturnValue(new Promise((resolve) => {
      resolveQr = resolve;
    }));

    const { container } = render(
      <LocationProvider>
        <QrPage />
      </LocationProvider>,
    );

    const box = container.querySelector('#page-qr-canvas');
    expect(box?.getAttribute('aria-busy')).toBe('true');
    expect(box?.querySelector('.line-avatar-spinner')).toBeTruthy();
    expect(box?.textContent).toContain('QR');

    resolveQr?.();
    await waitFor(() => {
      expect(container.querySelector('#page-qr-canvas canvas')).not.toBeNull();
    });
    expect(container.querySelector('.line-avatar-spinner')).toBeNull();
    expect(container.querySelector('#page-qr-canvas')?.getAttribute('aria-busy')).toBe('false');
  });
});

it('iOS App：QR 簽到頁的「LINE 登入」→ 開登入框、不走 LIFF', async () => {
  const ios = await useIosAppSignIn();
  // 這個檔沒有 auth 替身：按鈕呼叫的就是真的 signIn
  mockViewerState.current = createGuestViewer();
  const { getByText } = render(<LocationProvider><QrPage /></LocationProvider>);
  fireEvent.click(getByText('LINE 登入'));
  await ios.expectSheetRequested();
  ios.stop();
});

it('登入後不重整就變會員：QR 簽到頁畫出自己的 QR', async () => {
  const view = render(<LocationProvider><QrPage /></LocationProvider>);
  expect(view.getByText('LINE 登入')).not.toBeNull();
  const uid = 'Uuser1234567890abcdef1234567890ab';
  mockViewerState.current = createMinimalViewer(uid);
  view.rerender(<LocationProvider><QrPage /></LocationProvider>);
  await waitFor(() => expect(mockRenderQrToCanvas).toHaveBeenCalledWith(expect.anything(), uid));
  expect(view.queryByText('LINE 登入')).toBeNull();
});
