import { expect, it, vi } from 'vitest';

vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn: vi.fn() }));

import { USAGE_30D, USAGE_ALL, USAGE_HEALTH, USAGE_RANGE } from '../ops-dashboard/board/contract-fixtures';
import { parseUsageHealth, parseUsageWindow } from './usage-data';

const window = USAGE_RANGE.window as Record<string, unknown>;

it('契約範例：起訖、只有總量、推播', () => {
  expect(parseUsageWindow(USAGE_30D)).toMatchObject({ days: 30, curDays: 30, start: '2026-12-24', end: '2027-01-22', push: { web: { sent: 1260, accepted: 1204 }, iosApp: { sent: 90, accepted: 88 } } });
  expect(parseUsageWindow(USAGE_30D)).not.toHaveProperty('totalsOnly');
  expect(parseUsageWindow(USAGE_ALL).push).toBeNull();
  expect(parseUsageWindow(window)).toMatchObject({ days: 2, totalsOnly: true, push: { iosApp: { sent: -1, accepted: -1 } } });
});

it('推播：沒有這個鍵和空的分開；只有一邊有資料、一邊壞掉時各自判斷', () => {
  const { push: _omit, ...before } = window;
  expect(parseUsageWindow(before)).not.toHaveProperty('push');
  expect(parseUsageWindow({ ...window, push: { web: null, iosApp: { sent: 9, accepted: 8 } } }).push).toEqual({ web: null, iosApp: { sent: 9, accepted: 8 } });
  expect(parseUsageWindow({ ...window, push: { web: { sent: 9 }, iosApp: { sent: 1.5, accepted: 1 } } }).push).toBeNull();
});

it('健康狀態：有沒有新期間與裝置數；其中一邊沒有就是 null', () => {
  const doc = parseUsageHealth(USAGE_HEALTH);
  expect(doc.windows).toEqual(['7d', '28d', '30d', '60d', '90d', 'all']);
  expect(doc.devices).toEqual({ web: { android: 120, desktop: 60, ios_pwa: 25, other: 3 }, iosApp: 48 });
  expect(parseUsageHealth({ devices: { web: { android: 1 }, iosApp: null } }).devices).toEqual({ web: null, iosApp: null });
  const before = parseUsageHealth({ lastDate: '2026-12-24' });
  expect(before).not.toHaveProperty('windows');
  expect(before).not.toHaveProperty('devices');
});
