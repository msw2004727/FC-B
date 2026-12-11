// 12-11 小卡批：舊午休只在當天場次範圍內插列（顧問 §3.1427 ②）、自訂同分排序三鍵有文案（規則頁 P3③）。
import { describe, expect, it } from 'vitest';
import { criterionKey } from '../data/tie-present';
import { legacyLunchFits } from './schedule-board';

const LUNCH = { start: '12:00', end: '13:00' };
const at = (...t: Array<string | null>) => t.map((time) => ({ time }));

describe('legacyLunchFits', () => {
  it.each([
    ['上午、下午都有場次', at('09:00', '13:00'), true],
    ['下午場晚於午休結束', at('10:00', '14:30'), true],
    ['只有上午', at('09:00', '11:00'), false],
    ['只有下午', at('13:00', '15:00'), false],
    ['最後一場在午休中開始', at('09:00', '12:30'), false],
    ['沒有時間（待定）', at(null, null), false],
    ['沒有場次', [], false],
  ] as const)('%s', (_name, matches, want) => {
    expect(legacyLunchFits('2026-12-13', matches, LUNCH)).toBe(want);
  });

  it('待定日即使場次帶時間也不插', () => {
    expect(legacyLunchFits('tbd', at('09:00', '14:00'), LUNCH)).toBe(false);
  });
});

describe('criterionKey 自訂排序三鍵', () => {
  it.each([
    ['headToHeadWins', 'critH2hW'],
    ['wins', 'critWins'],
    ['seed', 'critSeed'],
  ])('%s → %s', (c, key) => {
    expect(criterionKey(c)).toBe(key);
  });
});
