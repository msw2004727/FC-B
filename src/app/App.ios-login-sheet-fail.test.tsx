import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';

import { emit } from '@/core/events';
import { t } from '@/i18n/i18n';

import { App } from './App';

// 登入框的程式檔載入失敗時要有提示。
const h = vi.hoisted(() => ({ onAuthChanged: vi.fn(() => () => undefined) }));
vi.mock('@/data/auth', () => ({
  signIn: vi.fn(), getCurrentUser: vi.fn(async () => null), onAuthChanged: h.onAuthChanged,
  acknowledgeMobileLoginHint: vi.fn(), isLoginRedirectingError: () => true,
}));
vi.mock('@/features/ios-login/IosLoginSheet', () => { throw new Error('chunk failed'); });

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('顯示既有的「無法完成 LINE 登入」', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile/15E148 ToosterXiOS/1.0');
  render(<App />);
  await waitFor(() => expect(h.onAuthChanged).toHaveBeenCalled());
  await act(() => emit('auth:mobile-login-hint', {}));
  expect((await screen.findByRole('alert')).textContent).toBe(t('ui.shell.loginError'));
  expect(screen.queryByRole('dialog')).toBeNull();
});
