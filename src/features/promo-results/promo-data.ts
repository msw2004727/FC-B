// 廣告成效的讀取：只走 getDashboardRange，權限、起始日、遮罩都以後端為準。
import type { DateRange, FixedRange } from '../ops-dashboard/board/board-types';
import { failureOf, lastDays, MAX_CUSTOM_DAYS } from '../ops-dashboard/board/range';
import { fetchDashboardRange } from '../ops-dashboard/data/dashboard-range';
import type { PromoResult } from './PromoBoard';
import type { PromoCounts, PromoCreative, PromoEntry, PromoWindow } from './promo-view';

/** 「全部」最多往回一年；起始日之前的由後端裁掉。 */
const DAYS: Record<FixedRange, number> = { d7: 7, d30: 30, d60: 60, d90: 90, all: MAX_CUSTOM_DAYS };

function bad(): never {
  throw new Error('RANGE_RESPONSE_INVALID');
}
const text = (v: unknown): string => (typeof v === 'string' && v !== '' ? v : bad());
/** -1＝少於 5。其他不是整數的一律當格式不對，不拿半套數字去畫。 */
const whole = (v: unknown, min: number): number => (Number.isInteger(v) && (v as number) >= min ? (v as number) : bad());
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : bad());
function counts(v: unknown): PromoCounts {
  if (!Array.isArray(v) || v.length !== 4) return bad();
  return [whole(v[0], -1), whole(v[1], -1), whole(v[2], -1), whole(v[3], -1)];
}
const entry = (row: Record<string, unknown>): PromoEntry => ({ code: text(row.code), counts: counts(row.counts) });

export function parsePromoWindow(d: Record<string, unknown>): PromoWindow {
  const days = whole(d.days, 1);
  return {
    start: text(d.start),
    end: text(d.end),
    days,
    curDays: Math.min(days, whole(d.curDays, 0)),
    total: counts(d.total),
    creative: list(d.creative).map((row): PromoCreative => ({ ...entry(row), wave: text(row.wave) })),
    wave: list(d.wave).map(entry),
    source: list(d.source).map(entry),
  };
}

export async function loadPromoRange(range: DateRange): Promise<PromoResult> {
  const res = await fetchDashboardRange('ads', range);
  return { asOf: text(res.asOf), clamped: res.clamped === true, window: parsePromoWindow(res.window) };
}

/** 固定期間：到昨天為止。凌晨還沒彙總時，後端會告訴我們最晚到哪天，照那天再問一次。 */
export async function loadPromoFixed(key: FixedRange): Promise<PromoResult> {
  let last: string | number = Date.now();
  for (let retried = false; ; retried = true) {
    try {
      return await loadPromoRange(lastDays(last, DAYS[key]));
    } catch (err: unknown) {
      const { reason, day } = failureOf(err);
      // 還沒開始統計：不是失敗。
      if (reason === 'before_data' && day) return { asOf: '', window: null, firstDay: day };
      if (retried || reason !== 'future' || !day) throw err;
      last = day;
    }
  }
}
