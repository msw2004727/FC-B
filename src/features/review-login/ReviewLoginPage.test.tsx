import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';

const SECRET = 'reviewer-pw-0123456789';

const { signInWithReviewerMock, routeMock, welcomeMock } = vi.hoisted(() => ({
  signInWithReviewerMock: vi.fn(),
  routeMock: vi.fn(),
  welcomeMock: vi.fn(),
}));

vi.mock('@/data/auth', () => ({
  signInWithReviewer: (...args: unknown[]) => signInWithReviewerMock(...args),
}));
vi.mock('./demo', () => ({
  openReviewerWelcome: () => welcomeMock(),
}));
vi.mock('preact-iso', async () => {
  const actual = await vi.importActual<typeof import('preact-iso')>('preact-iso');
  return {
    ...actual,
    useLocation: () => ({
      url: '/review-login',
      path: '/review-login',
      query: {} as Record<string, string>,
      previous: '/',
      route: (...args: unknown[]) => routeMock(...args),
    }),
  };
});

import ReviewLoginPage from './pages/ReviewLoginPage';

function mount() {
  const view = render(<ReviewLoginPage />);
  const agent = document.getElementById('review-agent') as HTMLInputElement;
  const password = document.getElementById('review-password') as HTMLInputElement;
  const form = view.container.querySelector('form') as HTMLFormElement;
  return { agent, password, form };
}

async function fillAndSubmit(agent: HTMLInputElement, password: HTMLInputElement, form: HTMLFormElement): Promise<void> {
  fireEvent.input(agent, { target: { value: 'reviewer' } });
  fireEvent.input(password, { target: { value: SECRET } });
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

beforeEach(async () => {
  signInWithReviewerMock.mockReset();
  routeMock.mockReset();
  welcomeMock.mockReset();
  welcomeMock.mockResolvedValue(undefined);
  document.head.querySelectorAll('meta[name="robots"]').forEach((node) => node.remove());
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
});

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('meta[name="robots"]').forEach((node) => node.remove());
  vi.restoreAllMocks();
});

describe('ReviewLoginPage', () => {
  it('標題、說明、兩個欄位與登入鈕；密碼欄防記入；頁面 noindex', () => {
    const { agent, password } = mount();
    expect(document.querySelector('h1')?.textContent).toBe('審查人員登入');
    expect(document.body.textContent).toContain('供應用程式商店審查使用');
    expect(agent).toBeInstanceOf(HTMLInputElement);
    expect(password.type).toBe('password');
    expect(password.getAttribute('autocomplete')).toBe('off');
    expect(password.hasAttribute('name')).toBe(false);
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex');
  });

  it('成功：以帳號、密碼呼叫，呼叫當下密碼欄已清空；回首頁並跳一次說明', async () => {
    const { agent, password, form } = mount();
    let valueAtCall = 'unset';
    signInWithReviewerMock.mockImplementation(async () => {
      valueAtCall = password.value;
      return { uid: 'U-r', displayName: null, pictureUrl: null };
    });
    await fillAndSubmit(agent, password, form);
    await waitFor(() => expect(routeMock).toHaveBeenCalledWith('/'));
    expect(signInWithReviewerMock).toHaveBeenCalledWith('reviewer', SECRET);
    expect(valueAtCall).toBe('');
    expect(welcomeMock).toHaveBeenCalledTimes(1);
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('失敗：只顯示「無法登入」、密碼清空、不換頁', async () => {
    const { agent, password, form } = mount();
    signInWithReviewerMock.mockRejectedValue(new Error('[auth] reviewer login failed'));
    await fillAndSubmit(agent, password, form);
    const alert = await waitFor(() => {
      const node = document.getElementById('review-login-error');
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('無法登入');
    expect(password.value).toBe('');
    expect(password.getAttribute('aria-invalid')).toBe('true');
    expect(routeMock).not.toHaveBeenCalled();
    expect(welcomeMock).not.toHaveBeenCalled();
  });

  it('帳號或密碼空白不送出', async () => {
    const { password, form } = mount();
    fireEvent.input(password, { target: { value: SECRET } });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(signInWithReviewerMock).not.toHaveBeenCalled();
  });
});
