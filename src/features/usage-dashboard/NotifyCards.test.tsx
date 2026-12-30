import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, expect, it } from 'vitest';

import { NotifyCards, TextBlockedCard, type NotifyStats } from './NotifyCards';
import { UsageDashboardView } from './UsageDashboardView';
import type { UsageWindow } from './usage-view';

afterEach(cleanup);
const NOTIFY: NotifyStats = {
  web: { android: 156, desktop: 71, ios_pwa: 64, other: 9 }, iosApp: 88,
  delivery: { web: { sent: 1260, accepted: 1204 }, iosApp: { sent: 14, accepted: 13 } },
  switches: { on: 41, off: -1 },
};

it('網頁與 iPhone App 分列、不相加；送出不到 20 則不給比例；小數字寫少於 5', () => {
  const { container } = render(<NotifyCards stats={NOTIFY} />);
  const all = container.textContent ?? '';
  expect(all).toContain('網頁300');
  expect(all).toContain('iPhone App88');
  expect(all).not.toContain('388');
  expect([...container.querySelectorAll('.bd-table td:last-child')].map((td) => td.textContent)).toEqual(['96%', '—']);
  expect(all).toContain('關閉少於 5');
});

it('任一項讀不到只影響自己', () => {
  const { container } = render(<NotifyCards stats={{ web: null, iosApp: 88, delivery: null, switches: null }} />);
  expect(container.textContent).toContain('iPhone App88');
  expect(container.querySelectorAll('.bd-empty')).toHaveLength(2);
});

it('送達只有一邊有資料：另一邊三格都是一槓', () => {
  const { container } = render(<NotifyCards stats={{ ...NOTIFY, delivery: { web: { sent: 1260, accepted: 1204 }, iosApp: null } }} />);
  expect([...container.querySelectorAll('.bd-table tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent))).toEqual([['1,260', '1,204', '96%'], ['—', '—', '—']]);
});

it('文字被擋：次數與少於 5；沒有資料寫一句', () => {
  const { container, rerender } = render(<TextBlockedCard stats={{ event: 7, team: -1, comment: 0, reply: 0, nickname: 0, message: 0 }} />);
  expect(container.textContent).toContain('俱樂部少於 5');
  rerender(<TextBlockedCard stats={null} />);
  expect(container.textContent).toContain('資料還不夠');
});

it('有推播統計才出現「通知」分頁；趨勢沒有報名成功；註明不含 iPhone App', () => {
  const none = { p: {}, all: {}, t: {} };
  const window: UsageWindow = { days: 28, asOf: '2026-12-24', curDays: 28, prevDays: 0, cur: none, prev: none, series: [{ d: '2026-12-24', m: { visit: 3 } }] };
  const base = { window, failed: false, onRetry: () => undefined, events: {}, health: null, scope: 'd30', staffRange: true, rangeBar: null };
  const { container, rerender } = render(<UsageDashboardView {...base} />);
  expect(screen.queryByRole('tab', { name: '通知' })).toBeNull();
  expect(container.textContent).not.toContain('報名成功');
  rerender(<UsageDashboardView {...base} notify={NOTIFY} textBlocked={null} />);
  fireEvent.click(screen.getByRole('tab', { name: '通知' }));
  expect(container.textContent).toContain('推播裝置');
  fireEvent.click(screen.getByRole('tab', { name: '失敗' }));
  expect(container.textContent).toContain('不含 iPhone App');
});
