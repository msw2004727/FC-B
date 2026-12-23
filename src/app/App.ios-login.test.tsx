import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import type { AuthUser } from '@/data/auth';
import { _resetFirebaseForTest } from '@/data/firebase';
import { _resetForTest, registerFeatures } from '@/core/feature-registry';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import { App } from './App';

// iOS App 登入接點只在 iOS App 內載入（A2）。
const auth = vi.hoisted(() => ({
  signIn: vi.fn<() => Promise<AuthUser>>(),
  getCurrentUser: vi.fn<() => Promise<AuthUser | null>>(),
  onAuthChanged: vi.fn<(callback: (user: AuthUser | null) => void) => () => void>(),
}));
vi.mock('@/data/auth', () => ({
  signIn: auth.signIn,
  getCurrentUser: auth.getCurrentUser,
  onAuthChanged: auth.onAuthChanged,
  acknowledgeMobileLoginHint: vi.fn(),
  isLoginRedirectingError: () => false,
}));

const bridge = vi.hoisted(() => ({ installed: vi.fn() }));
vi.mock('@/features/ios-login/bridge', () => ({ installIosLogin: bridge.installed }));

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const SAFARI = `${IPHONE} Version/17.0 Mobile/15E148 Safari/604.1`;
const originalUa = navigator.userAgent;

async function open(userAgent: string): Promise<void> {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
  render(<App />);
  await waitFor(() => expect(auth.onAuthChanged).toHaveBeenCalled());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
}

beforeEach(async () => {
  vi.resetAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  _resetFirebaseForTest();
  auth.getCurrentUser.mockResolvedValue(null);
  auth.onAuthChanged.mockReturnValue(() => undefined);
  _resetForTest();
  registerFeatures([{
    id: 'ios-login-test',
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
  _resetFirebaseForTest();
  _setDictLoaderForTest(null);
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: originalUa });
});

describe('iOS App 登入接點的載入', () => {
  it.each([
    ['iPhone Safari', SAFARI],
    ['Android Chrome', 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'],
    ['Android App', 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 ToosterXAndroid/1.0'],
    ['LINE 內（iPhone）', `${IPHONE} Mobile/15E148 Safari Line/14.0.0`],
  ])('%s：不裝', async (_label, ua) => {
    await open(ua);
    expect(bridge.installed).not.toHaveBeenCalled();
  });

  it('識別字串含 ToosterXiOS/1.0：載入並裝上', async () => {
    await open(`${IPHONE} Mobile/15E148 ToosterXiOS/1.0`);
    await waitFor(() => expect(bridge.installed).toHaveBeenCalledTimes(1));
  });
});
