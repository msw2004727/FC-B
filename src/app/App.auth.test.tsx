import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { AuthUser } from '@/data/auth';
import { emit } from '@/core/events';
import { _resetLeavingForTest, isLeaving, mustDeferReload } from '@/core/leaving';
import { _resetForTest, registerFeatures } from '@/core/feature-registry';
import { _setDictLoaderForTest, setLocale, t } from '@/i18n/i18n';
import { App } from './App';

const auth = vi.hoisted(() => ({
  signIn: vi.fn<() => Promise<AuthUser>>(),
  getCurrentUser: vi.fn<() => Promise<AuthUser | null>>(),
  onAuthChanged: vi.fn<(callback: (user: AuthUser | null) => void) => () => void>(),
  stop: vi.fn(),
}));

vi.mock('@/data/auth', () => ({
  signIn: auth.signIn,
  getCurrentUser: auth.getCurrentUser,
  onAuthChanged: auth.onAuthChanged,
  // 測試同步更新（B1-02）：補上 App 實際會用到的判斷，失敗才會走到文案分流（缺匯出時會被外層 catch 吞成一般錯誤）。
  isLoginRedirectingError: () => false,
  acknowledgeMobileLoginHint: () => {},
}));

beforeEach(async () => {
  vi.resetAllMocks();
  auth.getCurrentUser.mockResolvedValue(null);
  auth.onAuthChanged.mockReturnValue(auth.stop);
  _resetForTest();
  registerFeatures([{
    id: 'auth-test-home',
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
  _resetForTest();
  _setDictLoaderForTest(null);
});

describe('App authentication', () => {
  it('calls lazy signIn once, shows pending state and replaces login with Avatar', async () => {
    let resolveLogin: ((user: AuthUser) => void) | undefined;
    auth.signIn.mockImplementation(() => new Promise((resolve) => {
      resolveLogin = resolve;
    }));
    render(<App />);
    await waitFor(() => expect(auth.onAuthChanged).toHaveBeenCalledOnce());

    const button = screen.getByRole('button', {
      name: t('ui.topBar.login'),
    }) as HTMLButtonElement;
    fireEvent.click(button);
    await waitFor(() => expect(auth.signIn).toHaveBeenCalledOnce());
    expect(button.disabled).toBe(true);
    button.click();
    expect(auth.signIn).toHaveBeenCalledOnce();

    await act(async () => {
      if (!resolveLogin) throw new Error('Login did not start');
      resolveLogin({ uid: 'u1', displayName: 'Alex', pictureUrl: null });
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: t('ui.topBar.login') })).toBeNull();
      // 測試同步更新（R-QA-005）：頂部列照 A，登入後顯示頭像（點了開名字／個人檔案／登出選單，M-017）。
      expect(document.querySelector('#line-user-topbar #line-avatar-topbar')).toBeTruthy();
    });
  });

  it('reacts to auth events and ignores stale user reads after sign-out', async () => {
    let resolveUser: ((user: AuthUser | null) => void) | undefined;
    auth.getCurrentUser.mockImplementation(() => new Promise((resolve) => {
      resolveUser = resolve;
    }));
    const view = render(<App />);
    await waitFor(() => expect(auth.onAuthChanged).toHaveBeenCalledOnce());
    await act(() => emit('auth:changed', { uid: 'u1' }));
    await waitFor(() => expect(auth.getCurrentUser).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button', { name: t('ui.topBar.login') })).toBeNull();

    await act(() => emit('auth:changed', { uid: null }));
    await act(async () => {
      resolveUser?.({ uid: 'u1', displayName: 'Stale', pictureUrl: null });
    });
    expect(screen.getByRole('button', { name: t('ui.topBar.login') })).toBeTruthy();
    view.unmount();
    expect(auth.stop).toHaveBeenCalledOnce();
  });

  it('handles login failure and permits retry', async () => {
    auth.signIn.mockRejectedValue(new Error('private provider details'));
    render(<App />);
    await waitFor(() => expect(auth.onAuthChanged).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: t('ui.topBar.login') }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(t('ui.shell.loginError'));
    });
    const button = screen.getByRole('button', {
      name: t('ui.topBar.login'),
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(document.body.textContent).not.toContain('private provider details');
    fireEvent.click(button);
    await waitFor(() => expect(auth.signIn).toHaveBeenCalledTimes(2));
  });

  it('LINE 權杖已失效（B1-02）：顯示專屬文案', async () => {
    auth.signIn.mockRejectedValue(Object.assign(new Error('expired'), { isLineSessionExpired: true }));
    render(<App />);
    await waitFor(() => expect(auth.onAuthChanged).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: t('ui.topBar.login') }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(t('ui.shell.loginExpired'));
    });
  });

  it('各頁直接登入遇到 LINE 權杖失效（事件）：也顯示專屬文案（B1-02）', async () => {
    render(<App />);
    await waitFor(() => expect(auth.onAuthChanged).toHaveBeenCalledOnce());
    await act(() => emit('auth:line-session-expired', {}));
    expect(screen.getByRole('alert').textContent).toBe(t('ui.shell.loginExpired'));
  });
});

describe('登入期間擋住自動更新的重整（顧問 §3.2080 第七點）', () => {
  afterEach(() => {
    _resetLeavingForTest();
  });

  it('手機提示框按下登入的當下就擋住，到登入結束才放開；不影響載入守門', async () => {
    let rejectLogin: (err: Error) => void = () => {};
    auth.signIn.mockImplementation(() => new Promise((_resolve, reject) => { rejectLogin = reject; }));
    render(<App />);
    await waitFor(() => expect(auth.onAuthChanged).toHaveBeenCalledOnce());
    await act(() => emit('auth:mobile-login-hint', {}));
    const confirm = await screen.findByRole('button', { name: '用目前瀏覽器登入' });
    expect(mustDeferReload()).toBe(false);

    fireEvent.click(confirm);
    expect(auth.signIn).not.toHaveBeenCalled();
    expect(mustDeferReload()).toBe(true);
    expect(isLeaving()).toBe(false);

    await waitFor(() => expect(auth.signIn).toHaveBeenCalledOnce());
    expect(mustDeferReload()).toBe(true);
    await act(async () => { rejectLogin(new Error('x')); });
    await waitFor(() => expect(mustDeferReload()).toBe(false));
  });

  it('按確認後發現已經登入：沒有開始登入也會放開', async () => {
    render(<App />);
    await waitFor(() => expect(auth.onAuthChanged).toHaveBeenCalledOnce());
    await act(() => emit('auth:mobile-login-hint', {}));
    fireEvent.click(await screen.findByRole('button', { name: '用目前瀏覽器登入' }));
    expect(mustDeferReload()).toBe(true);
    auth.getCurrentUser.mockResolvedValue({ uid: 'u1', displayName: 'A', pictureUrl: null });
    await act(() => emit('auth:changed', { uid: 'u1' }));
    await waitFor(() => expect(mustDeferReload()).toBe(false));
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it('直接按登入：下載登入程式那段就擋住', async () => {
    auth.signIn.mockImplementation(() => new Promise(() => {}));
    render(<App />);
    await waitFor(() => expect(auth.onAuthChanged).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: t('ui.topBar.login') }));
    expect(auth.signIn).not.toHaveBeenCalled();
    expect(mustDeferReload()).toBe(true);
  });
});
