// 廣告成效頁：等身分時不下結論、沒有權限不發查詢、只有使用分析權限的人也看不到。
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({ viewer: null as unknown, ready: true, authUid: null as string | null | undefined, callFn: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn: s.callFn }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => s.authUid }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => vi.fn() }));
vi.mock('@/features/admin-users/data/viewer-ready', () => ({ isViewerPermissionsLoaded: () => s.ready }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => s.viewer }));

import PromoPage from './PromoPage';

const viewer = (...codes: string[]): unknown => ({ uid: 'U', hasPermission: (code: string) => codes.includes(code) });
const counts = [320, 140, 70, 12];
beforeEach(() => {
  s.ready = true;
  s.authUid = null;
  s.callFn.mockReset();
  s.callFn.mockResolvedValue({
    v: 1, page: 'ads', asOf: '2027-02-13', requested: {}, clamped: false,
    window: { start: '2027-01-15', end: '2027-02-13', days: 30, curDays: 30, total: counts, creative: [{ wave: '01', code: 'a', counts }], wave: [{ code: '01', counts }], source: [{ code: 'm', counts }] },
  });
});
afterEach(cleanup);

it.each([
  ['訪客', { uid: null, hasPermission: () => false }],
  ['一般會員', viewer()],
  ['只有使用分析與數據儀表板權限', viewer('admin.usage.entry', 'admin.dashboard.entry')],
])('%s：權限不足，不發查詢', async (_name, who) => {
  s.viewer = who;
  render(<PromoPage />);
  await screen.findByText('權限不足');
  expect(s.callFn).not.toHaveBeenCalled();
});

it.each([['登入者還沒出現', { uid: null, hasPermission: () => false }, true], ['權限還沒載好', viewer(), false]])('%s：先轉圈，不說權限不足也不查', async (_name, who, ready) => {
  s.viewer = who;
  s.ready = ready;
  s.authUid = 'U';
  const view = render(<PromoPage />);
  expect(screen.getByRole('status')).toBeTruthy();
  expect(screen.queryByText('權限不足')).toBeNull();
  expect(s.callFn).not.toHaveBeenCalled();
  s.viewer = viewer('admin.ads.entry');
  s.ready = true;
  view.rerender(<PromoPage />);
  await screen.findByText('影片 A');
});

it('有這項權限：進頁只查一次 30 天，只送頁名與起訖；畫面沒有代號', async () => {
  s.viewer = viewer('admin.ads.entry');
  render(<PromoPage />);
  await waitFor(() => expect(screen.getByText('影片 A')).toBeTruthy());
  expect(s.callFn).toHaveBeenCalledTimes(1);
  expect(Object.keys(s.callFn.mock.calls[0]![1] as object).sort()).toEqual(['end', 'page', 'start']);
  expect(document.body.textContent).not.toMatch(/m01a|full486|tx_v4|meta\b/);
});
