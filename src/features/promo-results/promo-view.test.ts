// 廣告成效計算：排序、標最高、分母太小與遮罩、名稱不露代號。
import { describe, expect, it } from 'vitest';

import { promoRows, shareOf, shareText, type PromoCounts, type PromoNames, type PromoWindow } from './promo-view';

const names: PromoNames = { creative: { va: '影片 A', vb: '影片 B' }, wave: { w1: '第一波', w2: '第二波' }, source: { fb: 'Facebook' } };
const make = (creative: PromoWindow['creative']): PromoWindow => ({ start: '2027-01-05', end: '2027-02-03', days: 30, curDays: 30, total: [0, 0, 0, 0], creative, wave: [], source: [] });
const ad = (code: string, counts: PromoCounts, wave = 'w1') => ({ code, wave, counts });

describe('廣告成效計算', () => {
  it('分母少於 20 或遮罩過的不給百分比，剛好 20 就給', () => {
    expect(shareOf(5, 19)).toBeNull();
    expect(shareOf(5, 20)).toBe(0.25);
    expect(shareOf(-1, 500)).toBeNull();
    expect(shareOf(5, -1)).toBeNull();
    expect([null, 0, 0.0625, 1].map(shareText)).toEqual(['—', '0%', '6.3%', '100%']);
  });

  it('成功率高的在前並標最高；算不出來的排後面，未登記的固定最後', () => {
    const rows = promoRows(make([
      ad('other', [100, 50, 40, 30]), ad('vb', [400, 200, 100, 12]), ad('vb', [15, 9, 8, 6], 'w2'), ad('va', [300, 150, 90, 21]),
    ]), 'creative', names, '其他');
    expect(rows.map((r) => [r.name, r.note, shareText(r.rate), r.best])).toEqual([
      ['影片 A', '第一波', '7%', true], ['影片 B', '第一波', '3%', false], ['影片 B', '第二波', '—', false], ['其他', '第一波', '30%', false],
    ]);
  });

  it('只有一支能比、或同分時不標最高', () => {
    expect(promoRows(make([ad('va', [100, 9, 9, 9]), ad('vb', [10, 9, 9, 9])]), 'creative', names, '其他').some((r) => r.best)).toBe(false);
    expect(promoRows(make([ad('va', [100, 9, 9, 9]), ad('vb', [100, 9, 9, 9])]), 'creative', names, '其他').some((r) => r.best)).toBe(false);
  });

  it('要有兩支各滿 100 次進站才標最高；小樣本的比例更高時也不標', () => {
    const best = (list: PromoWindow['creative']) => promoRows(make(list), 'creative', names, '其他').filter((r) => r.best).map((r) => r.name);
    expect(best([ad('va', [100, 9, 9, 9]), ad('vb', [100, 9, 9, 8])])).toEqual(['影片 A']);
    expect(best([ad('va', [100, 9, 9, 9]), ad('vb', [99, 9, 9, 8])])).toEqual([]);
    expect(best([ad('va', [100, 9, 9, 9]), ad('vb', [100, 9, 9, 8]), ad('vb', [20, 9, 9, 9], 'w2')])).toEqual([]);
  });

  it('只有一個波次就不重複寫波次；查不到名稱寫「其他」，沒人進站的不列', () => {
    const rows = promoRows(make([ad('zz9', [50, 9, 9, 9]), ad('va', [0, 0, 0, 0])]), 'creative', names, '其他');
    expect(rows.map((r) => [r.name, r.note])).toEqual([['其他', '']]);
  });
});
