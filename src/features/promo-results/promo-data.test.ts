// 廣告成效的讀取：期間換算、凌晨還沒彙總、還沒開始統計、回傳格式。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { callFn } = vi.hoisted(() => ({ callFn: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn }));

import { codeFromUtm } from '../events/components/event-form/entry-codes';
import { loadPromoFixed, loadPromoRange, parsePromoWindow } from './promo-data';
import { PROMO_NAMES } from './promo-names';

/** 後端 buildEntryWindow 的輸出形狀。 */
const WINDOW = {
  start: '2027-01-15', end: '2027-02-13', days: 30, curDays: 29, total: [320, 140, 70, -1],
  creative: [{ wave: '01', code: 'a', counts: [300, 130, 65, -1] }, { wave: 'other', code: 'other', counts: [20, 10, 5, 0] }],
  wave: [{ code: '01', counts: [300, 130, 65, -1] }, { code: 'other', counts: [20, 10, 5, 0] }],
  source: [{ code: 'm', counts: [300, 130, 65, -1] }, { code: 'other', counts: [20, 10, 5, 0] }],
};
const reply = (patch: object = {}) => ({ v: 1, page: 'ads', asOf: '2027-02-13', requested: { start: '', end: '' }, clamped: false, window: WINDOW, ...patch });
const refuse = (reason: string, extra: object = {}) => ({ code: 'functions/out-of-range', details: { reason, ...extra } });
const asked = () => callFn.mock.calls.map(([, req]) => req as unknown);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse('2027-02-14T10:00:00+08:00'));
  callFn.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('固定期間', () => {
  it.each([['d30', '2027-01-15'], ['d60', '2026-12-16'], ['d90', '2026-11-16'], ['all', '2026-02-14']] as const)('%s 到昨天為止', async (key, start) => {
    callFn.mockResolvedValue(reply());
    const res = await loadPromoFixed(key);
    expect(callFn.mock.calls).toEqual([['getDashboardRange', { page: 'ads', start, end: '2027-02-13' }]]);
    expect(res).toEqual({ asOf: '2027-02-13', clamped: false, window: WINDOW });
  });

  it('昨天還沒彙總：照後端給的最後一天再問一次，天數不變', async () => {
    callFn.mockRejectedValueOnce(refuse('future', { lastDay: '2027-02-12' })).mockResolvedValue(reply({ asOf: '2027-02-12' }));
    expect((await loadPromoFixed('d30')).asOf).toBe('2027-02-12');
    expect(asked()).toEqual([{ page: 'ads', start: '2027-01-15', end: '2027-02-13' }, { page: 'ads', start: '2027-01-14', end: '2027-02-12' }]);
  });

  it('再問一次還是不行就當失敗，不會一直問', async () => {
    callFn.mockRejectedValue(refuse('future', { lastDay: '2027-02-12' }));
    await expect(loadPromoFixed('d30')).rejects.toMatchObject({ details: { reason: 'future' } });
    expect(callFn).toHaveBeenCalledTimes(2);
  });

  it.each([1, 2])('還沒開始統計（第 %i 次才知道）：回開始日，不當失敗', async (at) => {
    if (at === 2) callFn.mockRejectedValueOnce(refuse('future', { lastDay: '2027-01-14' }));
    callFn.mockRejectedValue(refuse('before_data', { firstDay: '2027-01-15' }));
    expect(await loadPromoFixed('all')).toEqual({ asOf: '', window: null, firstDay: '2027-01-15' });
    expect(callFn).toHaveBeenCalledTimes(at);
  });

  it.each(['no_permission', 'rate', 'not_ready', 'read_failed'])('%s：原樣往外丟，不重問', async (reason) => {
    const err = refuse(reason);
    callFn.mockRejectedValue(err);
    expect(await loadPromoFixed('d30').catch((e: unknown) => e)).toBe(err);
    expect(callFn).toHaveBeenCalledTimes(1);
  });
});

describe('自訂期間與格式', () => {
  it('起始日被改過會帶出來；早於開始日的錯誤交給期間列顯示', async () => {
    callFn.mockResolvedValue(reply({ clamped: true }));
    expect((await loadPromoRange({ start: '2027-01-01', end: '2027-01-20' })).clamped).toBe(true);
    const err = refuse('before_data', { firstDay: '2027-01-15' });
    callFn.mockRejectedValue(err);
    expect(await loadPromoRange({ start: '2027-01-01', end: '2027-01-02' }).catch((e: unknown) => e)).toBe(err);
  });

  it.each([
    ['使用分析的內容', { days: 30, cur: {}, series: [] }],
    ['少一步', { ...WINDOW, total: [1, 2, 3] }],
    ['小數', { ...WINDOW, total: [1.5, 0, 0, 0] }],
    ['小於 -1', { ...WINDOW, total: [-2, 0, 0, 0] }],
    ['沒有天數', { ...WINDOW, days: undefined }],
    ['沒有代號', { ...WINDOW, source: [{ counts: [1, 1, 1, 1] }] }],
  ])('%s：當讀取失敗', (_name, bad) => {
    expect(() => parsePromoWindow(bad)).toThrow('RANGE_RESPONSE_INVALID');
  });
});

it('投放中的代號三欄都有名稱，不會顯示成「其他」', () => {
  const code = codeFromUtm('?utm_source=meta&utm_medium=paid_social&utm_campaign=tx_v4_host_20261230&utm_content=full486')!;
  expect(PROMO_NAMES.source[code[0]!]).toBeTruthy();
  expect(PROMO_NAMES.wave[code.slice(1, 3)]).toBeTruthy();
  expect(PROMO_NAMES.creative[code[3]!]).toBeTruthy();
});
