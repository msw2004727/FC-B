import { describe, expect, it } from 'vitest';

import catalog from '@/core/usage-catalog.json';

import { delta, failRows, flows, pageRows, pct, returnRate, show, staticRows, type CatalogEvents, type Counts, type UsageWindow } from './usage-view';

const ev = catalog.events as CatalogEvents;

function win(over: Partial<UsageWindow> = {}, all: Counts = {}, t: Counts = {}, p: Record<string, Counts> = {}): UsageWindow {
  return { days: 28, asOf: '2026-12-22', curDays: 28, prevDays: 28, cur: { p, all, t }, prev: { p: {}, all: {}, t: {} }, series: [], ...over };
}

describe('使用分析計算', () => {
  it('遮罩值顯示「少於 5」，不參與百分比；分母不足 20 不給百分比', () => {
    expect(show(-1)).toBe('少於 5');
    expect(show(1284)).toBe('1,284');
    expect(pct(-1, 100)).toBeNull();
    expect(pct(5, 19)).toBeNull();
    expect(pct(5, 20)).toBe(25);
  });

  it('前期天數不足不比較', () => {
    expect(delta(win({ prevDays: 27 }), 200, 100)).toBeNull();
    expect(delta(win(), 200, 100)).toBe(100);
    expect(delta(win(), 200, 19)).toBeNull();
  });

  it('頁面依瀏覽次數排序；停留只在全部平台顯示', () => {
    const w = win({}, { pv_root: 30, pv_activities: 90 }, { st_activities_a: 10, st_activities_b: 10, st_activities_c: 10 }, { line: { pv_activities: 40 } });
    expect(pageRows(w, ev, 'all').map((r) => r.key)[0]).toBe('pv_activities');
    expect(pageRows(w, ev, 'all')[0]!.stay).toEqual([10, 10, 10]);
    expect(pageRows(w, ev, 'line')).toMatchObject([{ key: 'pv_activities', value: 40, stay: null }]);
  });

  it('停留有一級被遮罩就不畫比例', () => {
    const w = win({}, { pv_activities: 90 }, { st_activities_a: 100, st_activities_b: 100, st_activities_c: -1 });
    expect(pageRows(w, ev, 'all')[0]!.stay).toBeNull();
  });

  it('成功次數被遮罩時失敗率不超過 100%，也不會漏列', () => {
    const key = Object.keys(ev).find((k) => k.startsWith('wr_') && k.endsWith('_err'))!;
    const base = key.slice(0, -4);
    expect(failRows(win({}, {}, { [key]: 20, [`${base}_ok`]: -1 }), ev)).toMatchObject([{ key, total: 20, rate: 100, high: true }]);
  });

  it('靜態頁讀總量、不列 0', () => {
    expect(staticRows(win({}, {}, { sp_blog: 12, sp_seo: 0 }), ev).map((r) => [r.key, r.value])).toEqual([['sp_blog', 12]]);
  });

  it('流程附加事件列在流程下方、0 不列', () => {
    const signup = flows(win({}, { fx_signup_blocked: 7 }), ev, 'all').find((f) => f.id === 'signup')!;
    expect(signup.extras.map((x) => [x.key, x.value])).toEqual([['fx_signup_blocked', 7]]);
  });

  it('累積未滿 30 天不顯示回訪率；滿了排除 iPhone 瀏覽器', () => {
    const p = { line: { dev_new: 40, ret_1: 10 }, web_ios: { dev_new: 100, ret_1: 0 } };
    expect(returnRate(win({ curDays: 28, prevDays: 1 }, {}, {}, p), 'ret_1')).toBeNull();
    expect(returnRate(win({ curDays: 28, prevDays: 2 }, {}, {}, p), 'ret_1')).toBe(25);
    // 遮罩值不能當成 0%；占比很小時才照算。
    expect(returnRate(win({}, {}, {}, { line: { dev_new: 40, ret_1: -1 } }), 'ret_1')).toBeNull();
    expect(returnRate(win({}, {}, {}, { line: { dev_new: 1000, ret_1: 200 }, web: { dev_new: 10, ret_1: -1 } }), 'ret_1')).toBe(20);
  });
});
