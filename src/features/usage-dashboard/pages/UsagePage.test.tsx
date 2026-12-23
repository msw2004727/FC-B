// 使用分析頁：權限不足 0 讀、每次只讀一份區間＋健康狀態、切回不重讀、沒有資料與讀取失敗分開。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({
  viewer: null as unknown,
  docs: {} as Record<string, unknown>,
  fail: new Set<string>(),
  reads: [] as string[],
}));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  getDoc: async (path: string) => {
    s.reads.push(path);
    if (s.fail.has(path)) throw Object.assign(new Error(path), { code: 'permission-denied' });
    return { exists: () => path in s.docs, data: () => s.docs[path] };
  },
}));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => null }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => vi.fn() }));
vi.mock('@/features/admin-users/data/viewer-ready', () => ({ isViewerPermissionsLoaded: () => true }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => s.viewer }));

import UsagePage, { healthView } from './UsagePage';

const viewer = (ok: boolean): unknown => ({ uid: 'U', hasPermission: (code: string) => ok && code === 'admin.usage.entry' });
const totals = (visit: number): unknown => ({ p: {}, all: { visit, dev_day: 280 }, t: {} });
const windowDoc = (days: number, visit: number): unknown => ({ days, asOf: '2026-12-22', curDays: days, prevDays: days, cur: totals(visit), prev: totals(visit), series: [] });

beforeEach(() => {
  s.viewer = viewer(true);
  s.reads.length = 0;
  s.fail.clear();
  s.docs = {
    'usageWindows/28d': windowDoc(28, 4321),
    'usageWindows/7d': windowDoc(7, 987),
    'usageHealth/latest': { lastDate: '2026-12-22', lastRunAt: { toMillis: () => Date.now() }, yesterday: { batches: 55 } },
  };
});
afterEach(cleanup);

describe('UsagePage', () => {
  it('沒有權限：不讀任何文件', async () => {
    s.viewer = viewer(false);
    render(<UsagePage />);
    await screen.findByText('權限不足');
    expect(s.reads).toEqual([]);
  });

  it('進頁讀 2 份；切期間再讀那一份，切回不重讀', async () => {
    render(<UsagePage />);
    await screen.findByText('4,321');
    expect([...s.reads].sort()).toEqual(['usageHealth/latest', 'usageWindows/28d']);
    fireEvent.click(screen.getByRole('button', { name: '7 天' }));
    await screen.findByText('987');
    expect([...s.reads].sort()).toEqual(['usageHealth/latest', 'usageWindows/28d', 'usageWindows/7d']);
    const n = s.reads.length;
    fireEvent.click(screen.getByRole('button', { name: '28 天' }));
    await screen.findByText('4,321');
    expect(s.reads).toHaveLength(n);
  });

  it('健康狀態讀不到：數字照常顯示，只少了更新時間', async () => {
    s.fail.add('usageHealth/latest');
    render(<UsagePage />);
    await screen.findByText('4,321');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/更新於/)).toBeNull();
  });

  it('某天少於 5 次：趨勢圖不畫到圖外', async () => {
    s.docs['usageWindows/28d'] = { ...(windowDoc(28, 4321) as object), series: [{ d: '2026-12-21', m: { visit: 10 } }, { d: '2026-12-22', m: { visit: -1 } }] };
    const { container } = render(<UsagePage />);
    await screen.findByText('少於 5');
    expect(Number(container.querySelector('.ua-trend circle')!.getAttribute('cy'))).toBeLessThanOrEqual(110);
  });

  it('還沒有彙總：顯示「還沒有數字」', async () => {
    s.docs = {};
    render(<UsagePage />);
    await screen.findByText('還沒有數字');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('讀取失敗：顯示失敗與重試，不當成沒有資料；切到讀得到的期間會恢復', async () => {
    s.fail.add('usageWindows/28d');
    render(<UsagePage />);
    await screen.findByRole('alert');
    expect(screen.queryByText('還沒有數字')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '7 天' }));
    await screen.findByText('987');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '28 天' }));
    await screen.findByRole('alert');
    s.fail.clear();
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await screen.findByText('4,321');
  });
});

describe('healthView', () => {
  const at = (iso: string): number => Date.parse(iso);
  it('04:00 前還沒彙總昨天不算落後，之後才標', () => {
    const doc = { lastDate: '2026-12-21', ranAt: at('2026-12-22T03:20:00+08:00'), batches: 1 };
    expect(healthView(doc, at('2026-12-23T03:30:00+08:00'))).toMatchObject({ when: '昨天 03:20', stale: false });
    expect(healthView(doc, at('2026-12-23T04:00:00+08:00'))!.stale).toBe(true);
    expect(healthView({ ...doc, lastDate: '2026-12-22' }, at('2026-12-23T09:00:00+08:00'))!.stale).toBe(false);
    expect(healthView(null, 0)).toBeNull();
  });
});
