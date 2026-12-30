import { describe, expect, it } from 'vitest';

import catalog from '@/core/usage-catalog.json';

import { delta, failRows, flows, hasPrev, pageRows, pct, returnRate, show, staticRows, trendSpots, type CatalogEvents, type Counts, type UsageWindow } from './usage-view';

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

  it.each([7, 30, 60, 90])('%i 天：上一期從第一天開始就有上一期，早一天就沒有', (days) => {
    // 本期起日＝第一天＋days，上一期剛好從第一天開始
    const start = (shift: number): string => new Date(Date.UTC(2026, 11, 24 + days + shift)).toISOString().slice(0, 10);
    expect(hasPrev(win({ days, prevDays: days, start: start(0) }))).toBe(true);
    expect(hasPrev(win({ days, prevDays: days - 1, start: start(-1) }))).toBe(false);
    // 滿兩期後中間缺一天：仍有上一期，由 delta 給「—」
    const gap = win({ days, prevDays: days - 1, start: start(0) });
    expect(hasPrev(gap)).toBe(true);
    expect(delta(gap, 200, 100)).toBeNull();
    expect(hasPrev(win({ days, prevDays: days - 1 }))).toBe(true);
    expect(hasPrev(win({ days, prevDays: 0, start: start(5) }))).toBe(false);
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
    expect(returnRate(win({ days: 30, curDays: 28, prevDays: 1 }, {}, {}, p), 'ret_1')).toBeNull();
    expect(returnRate(win({ days: 30, curDays: 28, prevDays: 2 }, {}, {}, p), 'ret_1')).toBe(25);
    expect(returnRate(win({ days: 29, curDays: 29, prevDays: 29 }, {}, {}, p), 'ret_1')).toBeNull();
    // 遮罩值不能當成 0%；占比很小時才照算。
    expect(returnRate(win({ days: 30 }, {}, {}, { line: { dev_new: 40, ret_1: -1 } }), 'ret_1')).toBeNull();
    expect(returnRate(win({ days: 30 }, {}, {}, { line: { dev_new: 1000, ret_1: 200 }, web: { dev_new: 10, ret_1: -1 } }), 'ret_1')).toBe(20);
  });
});

describe('趨勢的點', () => {
  const series = (days: number, m: (i: number) => Counts | null) => Array.from({ length: days }, (_, i) => ({ d: new Date(Date.UTC(2026, 1, 26 + i)).toISOString().slice(0, 10), m: m(i) }));

  it('92 天以內每天一點，缺的那天斷線', () => {
    const spots = trendSpots(series(92, (i) => (i === 1 ? null : { visit: 3, dev_day: 2 })));
    expect(spots).toHaveLength(92);
    expect(spots[0]).toEqual({ axis: '02/26', tip: '02/26', m: { visit: 3, dev_day: 2 } });
    expect(spots[1]!.m).toBeNull();
  });

  it('超過 92 天按月：造訪加總、裝置取有資料那幾天的平均、整月沒有就斷線', () => {
    // 二月 3 天，其中 1 天沒彙總；三月整月沒有。
    const spots = trendSpots(series(93, (i) => (i === 1 || (i >= 3 && i < 34) ? null : { visit: 10, dev_day: i === 0 ? 5 : 8 })));
    expect(spots.map((p) => p.axis)).toEqual(['26/02', '26/03', '26/04', '26/05']);
    expect(spots[0]).toMatchObject({ tip: '2026/02', m: { visit: 20, dev_day: 7 } });
    expect(spots[1]!.m).toBeNull();
    expect(spots[2]!.m).toEqual({ visit: 300, dev_day: 8 });
  });

  it('開頭沒資料的日子不畫，和自訂選同一段相同；中間與結尾缺的照樣斷線；全部沒資料時照原樣', () => {
    const day = (i: number): Counts | null => (i < 18 || i === 20 || i === 29 ? null : { visit: i, dev_day: 2 });
    const fixed = series(30, day);
    const spots = trendSpots(fixed);
    expect(spots).toEqual(trendSpots(fixed.slice(18)));
    expect(spots).toHaveLength(12);
    expect(spots.flatMap((p, i) => (p.m ? [] : [i]))).toEqual([2, 11]);
    // 固定 120 天、只有最後 40 天有資料：和自訂 40 天一樣按日
    const long = series(120, (i) => (i < 80 ? null : { visit: 1, dev_day: 1 }));
    expect(trendSpots(long)).toEqual(trendSpots(long.slice(80)));
    expect(trendSpots(long)).toHaveLength(40);
    expect(trendSpots(series(7, () => null))).toHaveLength(7);
    expect(trendSpots([])).toEqual([]);
  });

  it('按月時少於 5 的那天不拿去減；整月都少於 5 才寫少於 5', () => {
    const spots = trendSpots(series(93, (i) => ({ visit: i < 3 ? -1 : i === 3 ? -1 : 10, dev_day: i < 3 ? -1 : 0 })));
    expect(spots[0]!.m).toEqual({ visit: -1, dev_day: -1 });
    expect(spots[1]!.m).toEqual({ visit: 300, dev_day: 0 });
  });
});
