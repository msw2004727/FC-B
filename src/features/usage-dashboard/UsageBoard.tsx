// 使用分析的期間與讀取（讀法由外面給）：進頁讀健康狀態與 30 天各一份，換期間只多讀那一份，看過的不重讀。
import type { JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { boardT } from '../ops-dashboard/board/board-strings';
import { FIXED_RANGES, type DateRange, type FixedRange } from '../ops-dashboard/board/board-types';
import { lastDays, useRangeState } from '../ops-dashboard/board/range';
import { RangeBar } from '../ops-dashboard/board/RangeBar';
import { TEXT_KINDS, type NotifyStats, type TextBlocked } from './NotifyCards';
import { UsageDashboardView, type UsageHealth, type UsageTab } from './UsageDashboardView';
import { WINDOW_DOC, type UsageCustom, type UsageHealthDoc } from './usage-data';
import { get, type CatalogEvents, type UsageWindow } from './usage-view';

/** 後端還沒有新的期間時，原本就有的兩份。 */
const BEFORE: readonly FixedRange[] = ['d7', 'd90'];

export function availableRanges(health: UsageHealthDoc | null): readonly FixedRange[] {
  if (!health) return FIXED_RANGES;
  const { windows } = health;
  if (!windows) return BEFORE;
  const list = FIXED_RANGES.filter((key) => windows.includes(WINDOW_DOC[key]));
  return list.length > 0 ? list : FIXED_RANGES;
}

export function notifyStats(health: UsageHealthDoc | null, w: UsageWindow | null | undefined): NotifyStats | undefined {
  if (!health?.devices) return undefined;
  return {
    ...health.devices,
    delivery: w?.push ?? null,
    switches: w ? { on: get(w.cur.t, 'ac_web_push_on_ok'), off: get(w.cur.t, 'ac_web_push_off_ok') } : null,
  };
}

/** 六個都是 0 時分不出是沒人被擋還是還沒開始記，當作沒有資料。 */
export function textBlocked(w: UsageWindow | null | undefined): TextBlocked | null | undefined {
  if (w?.push === undefined) return undefined;
  const stats = Object.fromEntries(TEXT_KINDS.map((key) => [key, get(w.cur.t, `tb_${key}`)])) as TextBlocked;
  return TEXT_KINDS.some((key) => stats[key] !== 0) ? stats : null;
}

export interface UsageBoardProps {
  loadHealth: () => Promise<UsageHealthDoc | null>;
  loadWindow: (range: FixedRange) => Promise<UsageWindow | null>;
  loadCustom: (range: DateRange) => Promise<UsageCustom>;
  events: CatalogEvents;
  healthView: (doc: UsageHealthDoc | null) => UsageHealth | null;
  initialTab?: UsageTab;
}

export function UsageBoard({ loadHealth, loadWindow, loadCustom, events, healthView, initialTab }: UsageBoardProps): JSX.Element {
  const range = useRangeState(loadCustom, 'd30');
  const { value, pick } = range;
  const [windows, setWindows] = useState<Partial<Record<FixedRange, UsageWindow | null>>>({});
  /** undefined＝還在讀；null＝沒有這份文件或讀不到。 */
  const [health, setHealth] = useState<UsageHealthDoc | null | undefined>(undefined);
  const [healthFailed, setHealthFailed] = useState(false);
  /** 記哪個期間讀失敗：切回已讀過的期間不該還顯示失敗。 */
  const [failed, setFailed] = useState<FixedRange | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (key: FixedRange): Promise<void> => {
    const at = ++seq.current;
    setFailed(null);
    try {
      const win = await loadWindow(key);
      if (at !== seq.current) return;
      setWindows((prev) => ({ ...prev, [key]: win }));
    } catch {
      if (at === seq.current) setFailed(key);
    }
  }, [loadWindow]);

  useEffect(() => {
    if (value !== 'custom' && windows[value] === undefined) void load(value);
    return () => {
      seq.current += 1;
    };
  }, [value, load]);

  // 健康狀態只讀一次；讀不到就不顯示更新時間，期間鈕全畫，不影響數字。
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const info = await loadHealth();
        if (alive) setHealth(info);
      } catch {
        if (!alive) return;
        setHealthFailed(true);
        setHealth(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [loadHealth]);

  const available = availableRanges(health ?? null);
  const missing = Boolean(health) && value !== 'custom' && !available.includes(value);
  useEffect(() => {
    if (missing) pick(available[0]!);
  }, [missing, pick]);

  const custom = value === 'custom' ? range.custom : null;
  const read = value === 'custom' ? custom?.window : windows[value];
  // 還不知道後端有哪些期間時，讀不到先當作讀取中。
  const settled = health !== undefined && !missing;
  const lost = read === null && (healthFailed || Boolean(health?.lastDate));
  const isFailed = settled && ((value !== 'custom' && failed === value) || lost);
  const shown = isFailed || (read === null && !settled) ? undefined : read;
  const lastDay = health?.lastDate || lastDays(Date.now(), 1).end;
  const slash = (ymd: string): string => ymd.replace(/-/g, '/');
  const note = !shown?.start ? '' : value === 'all' ? boardT('since', { date: slash(shown.start) })
    : custom?.clamped ? boardT('fromDay', { date: slash(shown.start) }) : '';

  return (
    <UsageDashboardView
      window={shown}
      failed={isFailed}
      onRetry={() => { if (value !== 'custom') void load(value); }}
      events={events}
      health={healthView(health ?? null)}
      scope={custom ? `${custom.requested.start}_${custom.requested.end}` : value}
      staffRange={available.includes('d30')}
      notify={notifyStats(health ?? null, shown)}
      textBlocked={textBlocked(shown)}
      initialTab={initialTab}
      rangeBar={(
        <RangeBar
          key={lastDay}
          value={value}
          status={range.status}
          failure={range.failure}
          available={available}
          lastDay={lastDay}
          initial={custom?.requested ?? lastDays(lastDay, 7)}
          note={note}
          onPick={pick}
          onSubmit={(next) => void range.submit(next)}
        />
      )}
    />
  );
}
