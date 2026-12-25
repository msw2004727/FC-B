import { beforeEach, describe, expect, it, vi } from 'vitest';

const { callFn } = vi.hoisted(() => ({ callFn: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn }));
import { fetchDashboardRange } from './dashboard-range';

const RANGE = { start: '2026-12-20', end: '2026-12-21' };
const env = { v: 1, asOf: '2026-12-24', requested: RANGE, clamped: false };
beforeEach(() => { callFn.mockReset(); });

describe('自訂期間讀取', () => {
  it('只送頁面與起訖三個欄位', async () => {
    callFn.mockResolvedValue({ ...env, page: 'usage', window: { days: 2 } });
    const res = await fetchDashboardRange('usage', { ...RANGE, extra: 1 } as typeof RANGE);
    expect(callFn).toHaveBeenCalledWith('getDashboardRange', { page: 'usage', ...RANGE });
    expect(res.window).toEqual({ days: 2 });
  });
  it.each([null, {}, { ...env, page: 'usage', window: {} }, { ...env, page: 'ops', block: null }, { ...env, v: 2, page: 'ops', block: {} }])('外層不對就當失敗 %#', async (bad) => {
    callFn.mockResolvedValue(bad);
    await expect(fetchDashboardRange('ops', RANGE)).rejects.toThrow('RANGE_RESPONSE_INVALID');
  });
  it('後端的錯誤原樣往外丟', async () => {
    const err = { code: 'resource-exhausted', details: { reason: 'rate' } };
    callFn.mockRejectedValue(err);
    expect(await fetchDashboardRange('ops', RANGE).catch((e: unknown) => e)).toBe(err);
  });
});
