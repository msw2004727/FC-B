import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';

import { emit } from '@/core/events';
import { _resetForTest, registerFeatures } from '@/core/feature-registry';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { _resetAutoLoginSuppressForTest } from '@/data/login-redirect';
import { _resetFirebaseForTest } from '@/data/firebase';
import { _setDictLoaderForTest, setLocale, t } from '@/i18n/i18n';

import { App } from './App';

// App 內按登入開 App 專用登入框；一般瀏覽器仍是原本的提示框。
const h = vi.hoisted(() => ({ signIn: vi.fn(), onAuthChanged: vi.fn() }));
vi.mock('@/data/auth', () => ({
  signIn: h.signIn,
  getCurrentUser: vi.fn(async () => null),
  onAuthChanged: h.onAuthChanged,
  acknowledgeMobileLoginHint: vi.fn(),
  isLoginRedirectingError: (err: unknown) => (err as { isRedirecting?: boolean })?.isRedirecting === true,
}));

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const w = window as unknown as { webkit?: unknown };
let sent: string[];
let reply: (value: unknown) => void;

async function open(ua: string): Promise<void> {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  render(<App />);
  await waitFor(() => expect(h.onAuthChanged).toHaveBeenCalled());
  await act(() => emit('auth:changed', { uid: null }));
}
const openApp = () => open(`${IPHONE} Mobile/15E148 ToosterXiOS/1.0`);
const sheetTitle = () => screen.findByRole('dialog');

beforeEach(async () => {
  _resetFirebaseForTest();
  _resetOverlayBackForTest();
  _resetAutoLoginSuppressForTest();
  localStorage.clear();
  sessionStorage.clear();
  h.signIn.mockReset().mockImplementation(async () => {
    emit('auth:mobile-login-hint', {});
    throw Object.assign(new Error('x'), { isRedirecting: true });
  });
  h.onAuthChanged.mockReset().mockReturnValue(() => undefined);
  sent = [];
  w.webkit = { messageHandlers: { toosterxLogin: { postMessage: (m: { type: string }) => {
    sent.push(m.type);
    return new Promise((resolve) => { if (m.type === 'line') reply = resolve; });
  } } } };
  _resetForTest();
  registerFeatures([{
    id: 'ios-sheet-test',
    status: 'enabled',
    routes: [{ path: '/', titleKey: 'nav.home', load: async () => ({ default: () => null }) }],
    nav: [{ path: '/', labelKey: 'nav.home', icon: 'home', order: 2 }],
  }]);
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
  history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  delete w.webkit;
  _resetForTest();
  _setDictLoaderForTest(null);
  vi.restoreAllMocks();
});

describe('iOS App', () => {
  it('按登入 → 開框 → 送出 → 取消關閉；自動要求不再開，手動仍可開', async () => {
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: t('ui.topBar.login') }));
    await sheetTitle();
    // 外觀沿用網站提示框的 id；確認開的是 App 版：只有一個框，沒有「在 LINE App 中登入」「用目前瀏覽器登入」
    expect(document.querySelectorAll('#mobile-line-login-hint-modal')).toHaveLength(1);
    expect(document.querySelector('a.line-login-hint-open, .line-login-hint-login')).toBeNull();
    const reviewer = () => screen.getByRole('button', { name: 'Reviewer sign-in' }) as HTMLButtonElement;
    expect(reviewer().disabled).toBe(false);

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '用 LINE 登入' }));
    await waitFor(() => expect(sent).toEqual(['line']));
    expect(reviewer().disabled).toBe(true);
    await act(async () => { reply({ ok: false, code: 'L09' }); });
    expect((await screen.findByRole('alert')).dataset.code).toBe('L09');
    expect(reviewer().disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    h.signIn.mockClear();
    await act(() => emit('auth:login-request', { auto: true }));
    await act(async () => { await new Promise((r) => { setTimeout(r, 50); }); });
    expect(h.signIn).not.toHaveBeenCalled();
    await act(() => emit('auth:login-request', {}));
    await sheetTitle();
  });

  it('登入後框自動關閉', async () => {
    await openApp();
    await act(() => emit('auth:mobile-login-hint', {}));
    await sheetTitle();
    await act(() => emit('auth:changed', { uid: 'U-fake' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('改用審查登入：關框並進帳號密碼頁', async () => {
    await openApp();
    await act(() => emit('auth:mobile-login-hint', {}));
    fireEvent.click(await screen.findByRole('button', { name: 'Reviewer sign-in' }));
    await waitFor(() => expect(location.pathname).toBe('/review-login'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

it('iPhone Safari：仍是原本的提示框', async () => {
  await open(`${IPHONE} Version/27.2 Mobile/15E148 Safari/604.1`);
  await act(() => emit('auth:mobile-login-hint', {}));
  await waitFor(() => expect(document.getElementById('mobile-line-login-hint-modal')).not.toBeNull());
  expect(sent).toEqual([]);
});
