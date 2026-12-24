import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';

import { emit } from '@/core/events';
import { _resetForTest, registerFeatures } from '@/core/feature-registry';
import { _resetFirebaseForTest } from '@/data/firebase';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';

import { App } from './App';

// 整個 App：只有 iOS App 會查同意狀態、跳同意框；網站、LINE 內、Android 什麼都沒有。
const h = vi.hoisted(() => ({ call: vi.fn(), onAuthChanged: vi.fn(), started: vi.fn() }));
vi.mock('@/data/auth', () => ({
  signIn: vi.fn(),
  getCurrentUser: vi.fn(async () => null),
  onAuthChanged: h.onAuthChanged,
  signOutAndReload: vi.fn(),
  acknowledgeMobileLoginHint: vi.fn(),
  isLoginRedirectingError: () => false,
}));
vi.mock('@/features/ios-login/app-start', async (original) => {
  h.started();
  return original();
});
vi.mock('@/data/callables', async (original) => ({
  ...(await original<typeof import('@/data/callables')>()),
  callFn: h.call,
}));
vi.mock('@/data/firebase', async (original) => ({
  ...(await original<typeof import('@/data/firebase')>()),
  getFirebase: async () => ({ auth: { currentUser: { uid: 'U-fake' } } }),
}));

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const consentCalls = () => h.call.mock.calls.filter(([name]) => name === 'iosAppConsent');

async function open(ua: string): Promise<void> {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  render(<App />);
  await waitFor(() => expect(h.onAuthChanged).toHaveBeenCalled());
  await act(() => emit('auth:changed', { uid: 'U-fake' }));
  await act(async () => { await new Promise((r) => { setTimeout(r, 100); }); });
}

beforeEach(async () => {
  _resetFirebaseForTest();
  localStorage.clear();
  sessionStorage.clear();
  h.call.mockReset().mockImplementation(async () => ({ accepted: false, currentVersion: 'ios-1' }));
  h.onAuthChanged.mockReset().mockReturnValue(() => undefined);
  _resetForTest();
  registerFeatures([{
    id: 'ios-consent-test',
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
  _resetForTest();
  _setDictLoaderForTest(null);
  vi.restoreAllMocks();
});

// 網站的案例放前面：同一個檔案內模組一旦載入就不會再回報。
describe('同意框只在 iOS App', () => {
  it.each([
    ['iPhone Safari', `${IPHONE} Version/27.2 Mobile/15E148 Safari/604.1`],
    ['LINE 內', `${IPHONE} Mobile/15E148 Safari Line/14.0.0`],
    ['Android App', 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 ToosterXAndroid/1.0'],
    ['桌機', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'],
  ])('%s：不載入、不呼叫、不跳框', async (_label, ua) => {
    await open(ua);
    expect(h.started).not.toHaveBeenCalled();
    expect(consentCalls()).toEqual([]);
    expect(screen.queryByRole('dialog', { name: 'iPhone App 補充說明' })).toBeNull();
  });

  it('iOS App 已登入沒有紀錄：查一次並跳框', async () => {
    await open(`${IPHONE} Mobile/15E148 ToosterXiOS/1.0`);
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'iPhone App 補充說明' })).toBeTruthy(), { timeout: 4000 });
    expect(consentCalls()).toHaveLength(1);
  });
});
