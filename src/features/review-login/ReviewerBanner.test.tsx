import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import { readReviewerUid, rememberReviewerUid } from '@/data/reviewer-mode';

const { inspectMock, signOutMock, routeMock, loc } = vi.hoisted(() => ({
  inspectMock: vi.fn(),
  signOutMock: vi.fn(),
  routeMock: vi.fn(),
  loc: { path: '/' },
}));

vi.mock('@/data/auth', () => ({
  inspectReviewerAccount: (...args: unknown[]) => inspectMock(...args),
  signOutReviewer: (...args: unknown[]) => signOutMock(...args),
}));
vi.mock('preact-iso', async () => {
  const actual = await vi.importActual<typeof import('preact-iso')>('preact-iso');
  return { ...actual, useLocation: () => ({ url: loc.path, path: loc.path, query: {}, route: routeMock }) };
});

import { ReviewerBanner } from './components/ReviewerBanner';

beforeEach(async () => {
  inspectMock.mockReset();
  signOutMock.mockReset();
  routeMock.mockReset();
  loc.path = '/';
  localStorage.clear();
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe('ReviewerBanner', () => {
  it('顯示「示範帳號：Demo Reviewer」與登出；按登出回首頁', async () => {
    inspectMock.mockResolvedValue({ kind: 'reviewer', expiresAt: null });
    signOutMock.mockResolvedValue(true);
    render(<ReviewerBanner uid="U-r" />);
    expect(screen.getByText('示範帳號：Demo Reviewer')).toBeTruthy();
    expect(document.documentElement.style.getPropertyValue('--qa-banner-h')).not.toBe('');
    fireEvent.click(screen.getByRole('button', { name: '登出' }));
    await waitFor(() => expect(routeMock).toHaveBeenCalledWith('/'));
    expect(signOutMock).toHaveBeenCalledWith('U-r');
  });

  it('claims 確認不是審查帳號：撤掉本機標記、不顯示', async () => {
    rememberReviewerUid('U-r');
    inspectMock.mockResolvedValue({ kind: 'regular' });
    render(<ReviewerBanner uid="U-r" />);
    await waitFor(() => expect(screen.queryByText('示範帳號：Demo Reviewer')).toBeNull());
    expect(readReviewerUid()).toBeNull();
  });

  it('到期自動登出並回審查登入頁', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    inspectMock.mockResolvedValue({ kind: 'reviewer', expiresAt: now + 60_000 });
    signOutMock.mockResolvedValue(true);
    render(<ReviewerBanner uid="U-r" />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(signOutMock).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(signOutMock).toHaveBeenCalledWith('U-r');
    expect(routeMock).toHaveBeenCalledWith('/review-login');
  });

  it('橫幅下方的示範活動列：點了開示範活動；已在示範活動頁時不顯示', async () => {
    inspectMock.mockResolvedValue({ kind: 'reviewer', expiresAt: null });
    const { unmount } = render(<ReviewerBanner uid="U-r" />);
    const card = screen.getByText('可試完整報名流程').closest('a');
    expect(card?.getAttribute('href')).toBe('/events/rv-demo-event-0001');
    fireEvent.click(card as HTMLAnchorElement);
    expect(routeMock).toHaveBeenCalledWith('/events/rv-demo-event-0001');
    unmount();
    loc.path = '/events/rv-demo-event-0001';
    render(<ReviewerBanner uid="U-r" />);
    expect(screen.getByText('示範帳號：Demo Reviewer')).toBeTruthy();
    expect(screen.queryByText('可試完整報名流程')).toBeNull();
  });
});
