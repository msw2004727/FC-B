// 新卡片與「全部」、自訂趨勢的解析。每一組各自檢查：壞掉的那組當作還沒有資料，不影響其他組。
// 數字只收 -1（少於 5）與非負整數，其他一律不信。
import type { CancelStats, OpsInsights, SlotKey, SupplyStats } from '../board/board-types';
import type { RangeNoShowPoint, RangePoint, RangeTrend } from './ops-summary-types';

type Raw = Record<string, unknown>;
const isRecord = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isMasked = (v: unknown): v is number => v === -1 || isCount(v);
const SLOTS = new Set<unknown>(['wd.am', 'wd.pm', 'wd.night', 'we.am', 'we.pm', 'we.night'] satisfies SlotKey[]);
const TOP = 5;

function group<K extends string>(value: unknown, keys: readonly K[]): Record<K, number> | null {
  if (!isRecord(value) || !keys.every((key) => isMasked(value[key]))) return null;
  return Object.fromEntries(keys.map((key) => [key, value[key]])) as Record<K, number>;
}

function supply(value: unknown): SupplyStats | null {
  if (!isRecord(value) || !isCount(value.cells) || !Array.isArray(value.short) || !Array.isArray(value.loose)) return null;
  const rows = <K extends 'waiting' | 'fillPct'>(list: unknown[], key: K) => list.flatMap((item) => (
    isRecord(item) && typeof item.sport === 'string' && typeof item.region === 'string' && SLOTS.has(item.slot) && isCount(item.events) && (key === 'waiting' ? isMasked : isCount)(item[key])
      ? [{ sport: item.sport, region: item.region, slot: item.slot as SlotKey, events: item.events, [key]: item[key] } as unknown as { sport: string; region: string; slot: SlotKey; events: number } & Record<K, number>]
      : []
  )).slice(0, TOP);
  return { cells: value.cells, short: rows(value.short, 'waiting'), loose: rows(value.loose, 'fillPct') };
}

function cancel(value: unknown): CancelStats | null {
  if (!isRecord(value) || !Array.isArray(value.buckets) || value.buckets.length !== 4 || !value.buckets.every(isMasked)) return null;
  return { buckets: value.buckets as CancelStats['buckets'], refilledPct: isCount(value.refilledPct) ? value.refilledPct : null };
}

/** 沒有這個欄位＝後端還是舊版，回 undefined；有欄位但某組不能用，那組是 null。 */
export function parseInsights(value: unknown): OpsInsights | undefined {
  if (!isRecord(value)) return undefined;
  return {
    newcomer: group(value.newcomer, ['matured', 'first', 'second']),
    hosts: group(value.hosts, ['matured', 'again']),
    supply: supply(value.supply),
    capacity: group(value.capacity, ['capped', 'full', 'waited', 'promoted']),
    cancel: cancel(value.cancel),
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const POINT_KEYS = ['newUsers', 'eventsHeld', 'registrations', 'completed', 'counted', 'countedEvents', 'joined'] as const;
const NOSHOW_KEYS = ['noShow', 'counted', 'countedEvents'] as const;

function trendOf<P>(value: unknown, keys: readonly string[]): RangeTrend<P> | undefined {
  if (!isRecord(value) || !Array.isArray(value.points)) return undefined;
  const unit = value.unit;
  if (unit !== 'day' && unit !== 'week' && unit !== 'month') return undefined;
  const points = value.points.flatMap((item) => {
    if (!isRecord(item) || typeof item.d !== 'string' || typeof item.end !== 'string' || !DATE.test(item.d) || !DATE.test(item.end)) return [];
    // 只有 joined 會遮罩；其他欄位出現負數就不信。
    const nums = keys.map((key) => [key, (key === 'joined' ? isMasked : isCount)(item[key]) ? item[key] : null]);
    return [{ d: item.d, end: item.end, ...Object.fromEntries(nums) } as P];
  });
  return { unit, points };
}
export const parseRangeTrend = (value: unknown): RangeTrend<RangePoint> | undefined => trendOf(value, POINT_KEYS);
export const parseNoShowTrend = (value: unknown): RangeTrend<RangeNoShowPoint> | undefined => trendOf(value, NOSHOW_KEYS);
