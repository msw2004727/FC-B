import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';

import { emit } from '@/core/events';
import { _resetForTest, registerFeatures } from '@/core/feature-registry';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { _resetAutoLoginSuppressForTest } from '@/data/login-redirect';
import { _resetFirebaseForTest } from '@/data/firebase';
import { _setDictLoaderForTest, setLocale, t } from '@/i18n/i18n';

import { App } from './App';

// iOS App 內：App 層每一個登入入口都走真的 signIn()，結果是開 App 登入框、不載入 LIFF。
const h = vi.hoisted(() => ({
  liff: { init: vi.fn(async () => undefined), login: vi.fn(), isLoggedIn: vi.fn(() => false), isInClient: vi.fn(() => false), logout: vi.fn() },
}));
vi.mock('@line/liff', () => ({ default: h.liff }));
vi.mock('@/data/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/auth')>()),
  getCurrentUser: vi.fn(async () => null),
  onAuthChanged: vi.fn(() => () => undefined),
}));

const APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ToosterXiOS/1.0';
const w = window as unknown as { webkit?: unknown };

beforeEach(async () => {
  _resetFirebaseForTest();
  _resetOverlayBackForTest();
  _resetAutoLoginSuppressForTest();
  localStorage.clear();
  sessionStorage.clear();
  for (const fn of Object.values(h.liff)) fn.mockClear();
  w.webkit = { messageHandlers: { toosterxLogin: { postMessage: async () => ({}) } } };
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP_UA);
  _resetForTest();
  registerFeatures([{
    id: 'ios-entries-test',
    status: 'enabled',
    routes: [
      { path: '/', titleKey: 'nav.home', load: async () => ({ default: () => null }) },
      { path: '/profile', titleKey: 'nav.profile', load: async () => ({ default: () => null }) },
    ],
    nav: [{ path: '/', labelKey: 'nav.home', icon: 'home', order: 2 }],
  }]);
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
  history.replaceState(null, '', '/');
  render(<App />);
  await act(() => emit('auth:changed', { uid: null }));
});
afterEach(() => {
  cleanup();
  delete w.webkit;
  _resetForTest();
  _setDictLoaderForTest(null);
  vi.restoreAllMocks();
});

const click = async (selector: string): Promise<void> => {
  const el = await waitFor(() => {
    const found = document.querySelector<HTMLElement>(selector);
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.click(el);
};

async function expectAppSheet(): Promise<void> {
  await screen.findByRole('dialog', { name: '登入 ToosterX' });
  expect(screen.getByRole('button', { name: '用 LINE 登入' })).toBeTruthy();
  expect(h.liff.init).not.toHaveBeenCalled();
  expect(h.liff.login).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/');
}

describe('iOS App 登入入口', () => {
  it('頂欄登入鈕', async () => {
    fireEvent.click(screen.getByRole('button', { name: t('ui.topBar.login') }));
    await expectAppSheet();
  });

  it('底部分頁「我的」守門', async () => {
    await click('[data-page="page-profile"]');
    await expectAppSheet();
  });

  it('QR 視窗的 LINE 登入', async () => {
    await act(() => emit('qr:open', {}));
    fireEvent.click(await screen.findByRole('button', { name: 'LINE 登入' }));
    await expectAppSheet();
  });

  it.each([['使用者按的', {}], ['頁面自動要求', { auto: true }]])('auth:login-request（%s；各頁「登入」鈕共用）', async (_name, payload) => {
    await act(() => emit('auth:login-request', payload));
    await expectAppSheet();
  });
});
