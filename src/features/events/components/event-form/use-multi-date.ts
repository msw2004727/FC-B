import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { useLegacyT } from '@/i18n/i18n';
import { MAX_EVENT_DATES } from './EventDatePickerSheet';

export interface MultiDateView {
  dates: readonly string[];
  isMultiDate: boolean;
  countText: string;
  onRemove(date: string): void;
}

interface MultiDateInput {
  mode: 'create' | 'edit';
  dateVal: string;
  onDateValChange(next: string): void;
}

interface MultiDateResult {
  view: MultiDateView;
  /** 日期面板按 ✓ 時套用整組日期（建立模式）；取消不呼叫。 */
  apply(next: readonly string[]): void;
  reset(): void;
  dates: readonly string[];
}

/**
 * 建立模式的日期清單：1 天＝單日活動（dateVal 為那一天），2 天以上＝多日期批次建立（dateVal 清空）。
 * 站長 12-01：改由日期面板一次複選、按 ✓ 套用（取代原本「選一天、關閉、再開再選」的 blur 累加）。
 */
export function useMultiDate(input: MultiDateInput): MultiDateResult {
  const lt = useLegacyT();
  const [dates, setDates] = useState<readonly string[]>([]);
  const datesRef = useRef<readonly string[]>([]);
  const latest = useRef(input);
  latest.current = input;
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const publish = useCallback((next: readonly string[]) => {
    if (!mounted.current) return;
    datesRef.current = next;
    setDates(next);
    latest.current.onDateValChange(next.length === 1 ? next[0] ?? '' : '');
  }, []);

  const apply = useCallback((next: readonly string[]) => {
    if (!mounted.current || latest.current.mode !== 'create') return;
    publish([...new Set(next)].sort().slice(0, MAX_EVENT_DATES));
  }, [publish]);

  const onRemove = useCallback((date: string) => {
    if (!mounted.current || latest.current.mode !== 'create') return;
    publish(datesRef.current.filter(value => value !== date));
  }, [publish]);

  const reset = useCallback(() => {
    publish([]);
  }, [publish]);

  const isMultiDate = input.mode === 'create' && dates.length >= 2;
  return {
    dates,
    view: {
      dates,
      isMultiDate,
      countText: isMultiDate
        ? lt('已選 {N} 個日期（上限 30）', '已選 {N} 個日期（上限 30）', { N: dates.length })
        : '',
      onRemove,
    },
    apply,
    reset,
  };
}
