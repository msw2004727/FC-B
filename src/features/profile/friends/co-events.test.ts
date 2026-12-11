import { describe, expect, it } from 'vitest';

import { normalizeUserAttendanceSummary } from '../data/attendance-summary';
import { CO_EVENT_HASH_LENGTH, coEventCount, coEventText } from './co-events';

const h = (k: number): string => 'h' + String(k).padStart(5, '0');
const co = (from: number, to: number): string => Array.from({ length: to - from }, (_, i) => h(from + i)).join('');
const sum = (uid: string, data: Record<string, unknown> | null, exists = true) =>
  normalizeUserAttendanceSummary(uid, data, exists);

describe('coEventCount', () => {
  it('每場 6 字元，和 Functions 的 CO_EVENT_HASH_LENGTH 一致', () => {
    expect(CO_EVENT_HASH_LENGTH).toBe(6);
    expect(h(1)).toHaveLength(6);
  });

  it('算兩人雜湊串的交集', () => {
    const me = sum('U-me', { coEvents: co(0, 10) });
    const peer = sum('U-p', { coEvents: co(5, 20) });
    expect(coEventCount(me, peer)).toEqual({ n: 5, capped: false });
    expect(coEventText(coEventCount(me, peer))).toBe('5');
  });

  it('沒有欄位（還沒重算、計算失敗）不是 0 場：回 null、顯示 --', () => {
    const me = sum('U-me', { coEvents: co(0, 10) });
    const noField = sum('U-p', { expectedCount: 3 });
    expect(noField).not.toHaveProperty('coEvents');
    expect(coEventCount(me, noField)).toBeNull();
    expect(coEventCount(noField, me)).toBeNull();
    expect(coEventText(null)).toBe('--');
  });

  it('沒有文件或讀不到回 null', () => {
    const me = sum('U-me', { coEvents: co(0, 3) });
    expect(coEventCount(me, sum('U-p', null, false))).toBeNull();
    expect(coEventCount(me, null)).toBeNull();
    expect(coEventCount(null, me)).toBeNull();
  });

  it('有欄位但空字串＝0 場', () => {
    const me = sum('U-me', { coEvents: co(0, 3) });
    const peer = sum('U-p', { coEvents: '' });
    expect(coEventCount(me, peer)).toEqual({ n: 0, capped: false });
    expect(coEventText(coEventCount(me, peer))).toBe('0');
  });

  it('任一方被截斷顯示 n+', () => {
    const me = sum('U-me', { coEvents: co(0, 4) });
    const peer = sum('U-p', { coEvents: co(2, 6), coEventsCapped: true });
    expect(coEventCount(me, peer)).toEqual({ n: 2, capped: true });
    expect(coEventText(coEventCount(me, peer))).toBe('2+');
  });

  it('非字串欄位當成沒有欄位', () => {
    expect(sum('U-p', { coEvents: 123 })).not.toHaveProperty('coEvents');
  });
});
