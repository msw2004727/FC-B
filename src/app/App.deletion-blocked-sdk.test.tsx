import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { _resetForTest, registerFeatures } from '@/core/feature-registry';
import { startCallableErrorServer, type CallableErrorServer } from '@/data/testing/callable-error-server';
import { _setDictLoaderForTest, setLocale, t } from '@/i18n/i18n';

// 帳號刪除中登入被拒：真的 firebase/functions SDK（訊息帶「 [403]」）→ callFn → auth.ts → App。
const h = vi.hoisted(() => ({
  functions: undefined as unknown,
  liff: {
    init: vi.fn(async () => undefined),
    isLoggedIn: () => true,
    isInClient: () => false,
    login: vi.fn(),
    logout: vi.fn(),
    getAccessToken: () => 'line-access-token',
    getProfile: async () => ({ displayName: '小明', pictureUrl: null }),
  },
}));
vi.mock('@line/liff', () => ({ default: h.liff }));
vi.mock('firebase/auth', () => ({
  signOut: vi.fn(),
  signInWithCustomToken: vi.fn(),
  onAuthStateChanged: (_auth: unknown, cb: (user: null) => void) => { cb(null); return () => undefined; },
}));
vi.mock('@/data/firebase', async (o) => ({
  ...(await o<typeof import('@/data/firebase')>()),
  shouldUseEmulator: () => false,
  getFirebase: async () => ({ functions: h.functions, db: {}, auth: { currentUser: null }, app: {} }),
}));

import { App } from './App';

let server: CallableErrorServer;
beforeAll(async () => {
  server = await startCallableErrorServer();
  h.functions = server.functions;
});
afterAll(() => server.close());

beforeEach(async () => {
  vi.stubEnv('VITE_LIFF_ID', 'test-liff-id');
  _resetForTest();
  registerFeatures([{
    id: 'deletion-blocked-home',
    status: 'enabled',
    routes: [{ path: '/', titleKey: 'nav.home', load: async () => ({ default: () => null }) }],
    nav: [{ path: '/', labelKey: 'nav.home', icon: 'home', order: 2 }],
  }]);
  history.replaceState(null, '', '/');
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
});
afterEach(() => {
  cleanup();
  document.querySelector('#account-deletion-blocked')?.remove();
  _resetForTest();
  vi.unstubAllEnvs();
});

describe('帳號刪除中登入被拒（SDK 訊息帶狀態碼）', () => {
  it('只出現整頁說明，不疊一般登入失敗', async () => {
    server.reply({ status: 'PERMISSION_DENIED', message: 'ACCOUNT_DELETION_IN_PROGRESS' });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: t('ui.topBar.login') }));
    await waitFor(() => expect(document.querySelector('#account-deletion-blocked')?.textContent).toContain('帳號刪除處理中'), { timeout: 5000 });
    // 登入流程已收尾（按鈕恢復可按）後再看，避免只是還沒輪到顯示。
    await waitFor(() => expect((screen.getByRole('button', { name: t('ui.topBar.login') }) as HTMLButtonElement).disabled).toBe(false));
    expect(server.calls).toEqual(['createCustomToken']);
    expect(document.body.textContent).not.toContain(t('ui.shell.loginError'));
  });

  it('對照：其他登入拒絕仍顯示一般登入失敗、不出現整頁說明', async () => {
    server.reply({ status: 'PERMISSION_DENIED', message: 'SOMETHING_ELSE' });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: t('ui.topBar.login') }));
    await waitFor(() => expect(document.body.textContent).toContain(t('ui.shell.loginError')), { timeout: 5000 });
    expect(document.querySelector('#account-deletion-blocked')).toBeNull();
  });
});
