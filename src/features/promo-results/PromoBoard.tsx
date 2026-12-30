// 廣告成效的期間與讀取（讀法由外面給）：進頁只讀 30 天，換期間只多讀那一份，看過的不重讀。
import type { JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { boardT } from '../ops-dashboard/board/board-strings';
import type { DateRange, FixedRange } from '../ops-dashboard/board/board-types';
import { lastDays, useRangeState } from '../ops-dashboard/board/range';
import { RangeBar } from '../ops-dashboard/board/RangeBar';
import { PromoView } from './PromoView';
import type { PromoGroup, PromoNames, PromoWindow } from './promo-view';

const RANGES: readonly FixedRange[] = ['d30', 'd60', 'd90', 'all'];

export interface PromoResult {
  /** 後端彙總到哪一天。 */
  asOf: string;
  window: PromoWindow | null;
  /** 起始日比選的期間晚，改從起始日算。 */
  clamped?: boolean;
  /** 還沒開始統計時，哪一天開始。 */
  firstDay?: string;
}
interface PromoBoardProps {
  loadFixed: (range: FixedRange) => Promise<PromoResult>;
  loadCustom: (range: DateRange) => Promise<PromoResult>;
  names: PromoNames;
  initialGroup?: PromoGroup;
}

export function PromoBoard({ loadFixed, loadCustom, names, initialGroup }: PromoBoardProps): JSX.Element {
  const range = useRangeState(loadCustom, 'd30');
  const { value, pick } = range;
  const [seen, setSeen] = useState<Partial<Record<FixedRange, PromoResult>>>({});
  /** 記哪個期間讀失敗：切到讀得到的期間不該還顯示失敗。 */
  const [failed, setFailed] = useState<FixedRange | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (key: FixedRange): Promise<void> => {
    const at = ++seq.current;
    setFailed(null);
    try {
      const result = await loadFixed(key);
      if (at === seq.current) setSeen((prev) => ({ ...prev, [key]: result }));
    } catch {
      if (at === seq.current) setFailed(key);
    }
  }, [loadFixed]);

  useEffect(() => {
    if (value !== 'custom' && seen[value] === undefined) void load(value);
    return () => {
      seq.current += 1;
    };
  }, [value, load]);

  const shown = value === 'custom' ? range.custom : seen[value];
  const asOf = shown?.asOf ?? Object.values(seen)[0]?.asOf ?? '';
  const lastDay = asOf || lastDays(Date.now(), 1).end;
  const start = shown?.window?.start;
  const since = start && (value === 'all' || shown.clamped) ? start.replace(/-/g, '/') : '';
  return (
    <PromoView
      window={shown ? shown.window : undefined}
      failed={value !== 'custom' && failed === value}
      onRetry={() => { if (value !== 'custom') void load(value); }}
      names={names}
      asOf={asOf}
      firstDay={shown?.firstDay}
      initialGroup={initialGroup}
      rangeBar={(
        <RangeBar
          key={lastDay}
          value={value}
          status={range.status}
          failure={range.failure}
          available={RANGES}
          lastDay={lastDay}
          initial={lastDays(lastDay, 7)}
          note={since && boardT(value === 'custom' ? 'fromDay' : 'since', { date: since })}
          onPick={pick}
          onSubmit={(next) => void range.submit(next)}
        />
      )}
    />
  );
}
