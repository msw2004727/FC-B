import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import { detectAndroidApp } from '@/core/android-app';
import { MobileLineLoginHintModal } from './MobileLineLoginHintModal';

const { routeMock } = vi.hoisted(() => ({ routeMock: vi.fn() }));

vi.mock('@/ui/mini-app-share-url', () => ({
  getMiniAppShareUrl: () => 'https://liff.line.me/2008123456-AbCd',
}));
vi.mock('@/features/pwa/pwa-install', () => ({
  isStandalonePwa: vi.fn(() => false),
}));
vi.mock('preact-iso', async () => {
  const actual = await vi.importActual<typeof import('preact-iso')>('preact-iso');
  return { ...actual, useLocation: () => ({ url: '/', path: '/', query: {}, route: routeMock }) };
});

beforeEach(async () => {
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
  sessionStorage.clear();
  routeMock.mockReset();
});

afterEach(() => {
  cleanup();
  _resetOverlayBackForTest();
  sessionStorage.clear();
});

// 3b 審查專用登入入口（站長 12-14 定案）：只在 Android App 內出現，在「取消」下方。
describe('MobileLineLoginHintModal 審查登入入口', () => {
  it('一般瀏覽器：沒有「Reviewer sign-in」', () => {
    render(<MobileLineLoginHintModal open onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Reviewer sign-in' })).toBeNull();
  });

  it('Android App 內：在取消下方，點了關閉提示框並進 /review-login', () => {
    detectAndroidApp('android-app://com.toosterx.app');
    const onCancel = vi.fn();
    render(<MobileLineLoginHintModal open onConfirm={vi.fn()} onCancel={onCancel} />);
    const link = screen.getByRole('button', { name: 'Reviewer sign-in' });
    const cancel = screen.getByRole('button', { name: '取消' });
    expect(cancel.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.closest('.rv-hint-foot')).not.toBeNull();
    fireEvent.click(link);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(routeMock).toHaveBeenCalledWith('/review-login');
  });
});
