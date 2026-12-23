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

// 顧問 §3.1975：Android App 內只留「用目前瀏覽器登入」，網頁版維持兩顆。
describe('MobileLineLoginHintModal Android App 內的登入按鈕', () => {
  const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
  const IOS_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

  function setUserAgent(userAgent: string, maxTouchPoints = 5) {
    Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: maxTouchPoints, configurable: true });
  }

  function expectBothButtons() {
    expect(screen.getByRole('link', { name: '在 LINE App 中登入' })).toBeTruthy();
    expect(screen.getByText('之後都在 LINE 裡使用')).toBeTruthy();
    expect(screen.getByText('或')).toBeTruthy();
    expect(screen.getByRole('button', { name: '用目前瀏覽器登入' })).toBeTruthy();
  }

  it('App 內：只剩「用目前瀏覽器登入」，點了照舊呼叫 onConfirm，審查入口仍在', () => {
    setUserAgent(ANDROID_CHROME);
    detectAndroidApp('android-app://com.toosterx.app');
    const onConfirm = vi.fn();
    render(<MobileLineLoginHintModal open onConfirm={onConfirm} onCancel={vi.fn()} />);
    expect(screen.queryByRole('link', { name: '在 LINE App 中登入' })).toBeNull();
    expect(screen.queryByText('之後都在 LINE 裡使用')).toBeNull();
    expect(screen.queryByText('或')).toBeNull();
    expect(screen.getByText('LINE 確認後回到這個瀏覽器')).toBeTruthy();
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reviewer sign-in' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '用目前瀏覽器登入' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('一般 Android Chrome：兩顆都在', () => {
    setUserAgent(ANDROID_CHROME);
    render(<MobileLineLoginHintModal open onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expectBothButtons();
  });

  it('iOS Safari：兩顆都在', () => {
    setUserAgent(IOS_SAFARI);
    render(<MobileLineLoginHintModal open onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expectBothButtons();
  });

  it('sessionStorage 讀取失敗：當作不是 App，兩顆都在', () => {
    setUserAgent(ANDROID_CHROME);
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      render(<MobileLineLoginHintModal open onConfirm={vi.fn()} onCancel={vi.fn()} />);
      expectBothButtons();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('MobileLineLoginHintModal iOS App 內', () => {
  afterEach(() => vi.restoreAllMocks());

  it('有審查登入入口，點了進 /review-login', () => {
    Object.defineProperty(window.navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ToosterXiOS/1.0', configurable: true });
    render(<MobileLineLoginHintModal open onConfirm={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reviewer sign-in' }));
    expect(routeMock).toHaveBeenCalledWith('/review-login');
  });
});
