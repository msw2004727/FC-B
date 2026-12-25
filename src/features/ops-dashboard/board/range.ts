// 自訂期間：日期檢查（後端會再查一次，以後端為準）與讀取狀態。
import { useCallback, useRef, useState } from 'preact/hooks';

import { formatTaipei, parseTaipei } from '@/core/taipei-time';

import type { DateRange, FixedRange, RangeKey } from './board-types';

export const MAX_CUSTOM_DAYS = 365;
const DAY_MS = 86_400_000;
export type RangeError = 'err.dates' | 'err.order' | 'err.range' | 'err.future';

const dayMs = (ymd: string): number | null => (/^\d{4}-\d{2}-\d{2}$/.test(ymd) ? parseTaipei(ymd) : null);

/** 含頭尾的天數；日期不對或倒過來回 null。 */
export function rangeDays({ start, end }: DateRange): number | null {
  const from = dayMs(start);
  const to = dayMs(end);
  return from === null || to === null || from > to ? null : Math.round((to - from) / DAY_MS) + 1;
}

/** 到 last 為止的 count 天；last 給時間就從昨天（台北）算起。 */
export function lastDays(last: string | number, count: number): DateRange {
  const end = typeof last === 'number' ? last - DAY_MS : (dayMs(last) ?? Date.now() - DAY_MS);
  const ymd = (ms: number): string => formatTaipei(ms, 'YYYY/MM/DD HH:mm').slice(0, 10).replace(/\//g, '-');
  return { start: ymd(end - (count - 1) * DAY_MS), end: ymd(end) };
}

/** lastDay＝昨天（台北），彙總只到這天。 */
export function rangeError({ start, end }: DateRange, lastDay: string): RangeError | null {
  const from = dayMs(start);
  const to = dayMs(end);
  if (from === null || to === null) return 'err.dates';
  if (from > to) return 'err.order';
  if (end > lastDay) return 'err.future';
  return (rangeDays({ start, end }) ?? 0) > MAX_CUSTOM_DAYS ? 'err.range' : null;
}

export type CustomStatus = 'idle' | 'loading' | 'error';

/** 後端回的原因代碼；day＝最晚或最早可選的日期。 */
export interface RangeFailure { reason: string; day?: string }

/** 守門與連線層沒有 reason，用錯誤代碼對。 */
const BY_CODE: Record<string, string> = { 'permission-denied': 'no_permission', unauthenticated: 'sign_in', 'resource-exhausted': 'rate' };

export function failureOf(err: unknown): RangeFailure {
  const { code, details } = (err ?? {}) as { code?: unknown; details?: unknown };
  const info = (details && typeof details === 'object' ? details : {}) as Record<string, unknown>;
  const day = info.lastDay ?? info.firstDay;
  const reason = typeof info.reason === 'string' ? info.reason : BY_CODE[String(code).replace(/^functions\//, '')] ?? 'read_failed';
  return { reason, ...(typeof day === 'string' && dayMs(day) !== null ? { day } : {}) };
}

export interface RangeState<T> {
  /** 畫面上的數字屬於哪個期間。自訂讀到了才會變成 custom，失敗時維持原來的。 */
  value: RangeKey;
  status: CustomStatus;
  /** status 是 error 時的原因。 */
  failure: RangeFailure | null;
  custom: T | null;
  pick: (range: FixedRange) => void;
  submit: (range: DateRange) => Promise<void>;
}

/** 自訂失敗只影響自訂：固定期間的數字照樣留在畫面上。較晚回來的舊查詢一律丟掉。 */
export function useRangeState<T>(load: (range: DateRange) => Promise<T>, initial: FixedRange = 'd30'): RangeState<T> {
  const [value, setValue] = useState<RangeKey>(initial);
  const [status, setStatus] = useState<CustomStatus>('idle');
  const [failure, setFailure] = useState<RangeFailure | null>(null);
  const [custom, setCustom] = useState<T | null>(null);
  const seq = useRef(0);
  const pick = useCallback((range: FixedRange): void => {
    seq.current += 1;
    setStatus('idle');
    setValue(range);
  }, []);
  const submit = useCallback(async (range: DateRange): Promise<void> => {
    const at = ++seq.current;
    setStatus('loading');
    try {
      const data = await load(range);
      if (at !== seq.current) return;
      setCustom(data);
      setValue('custom');
      setStatus('idle');
    } catch (err: unknown) {
      if (at !== seq.current) return;
      setFailure(failureOf(err));
      setStatus('error');
    }
  }, [load]);
  return { value, status, failure: status === 'error' ? failure : null, custom, pick, submit };
}
