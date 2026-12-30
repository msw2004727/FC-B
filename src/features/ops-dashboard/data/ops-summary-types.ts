/**
 * `opsSummary/latest` 與 `opsSummary/noshow` 的讀取型別。
 * 形狀照指標字典 §3.3、§3.4。C3a 畫 K1～K6 與需要注意；
 * 7～90 天的趨勢用這裡的 `trend`；「全部」與自訂用期間自己帶的 `trend`（後端已分好日／週／月）。
 *C3c 用 `topEvents`／`topHosts`／`cost` 畫排行與費用卡。
 */

import type { FixedRange, OpsInsights } from '../board/board-types';

export { FIXED_RANGES as OPS_PERIODS } from '../board/board-types';
export type OpsPeriod = FixedRange;

export interface CountPair {
  cur: number | null;
  prev: number | null;
}

export interface AttendKpi {
  completed: number;
  counted: number;
  countedEvents: number;
  prevCompleted: number;
  prevCounted: number;
  prevCountedEvents: number;
}

export interface PeriodKpi {
  activeUsers: CountPair;
  /** 參加活動的人數，已遮罩（-1＝少於 5）；只有「全部」與自訂有。 */
  joined?: CountPair;
  newUsers: CountPair;
  eventsHeld: CountPair;
  registrations: CountPair;
  attend: AttendKpi;
}

export interface TopEvent {
  docId: string;
  title: string;
  dateKey: string;
  occupied: number;
  max: number;
}

export interface TopHost {
  uid: string;
  name: string;
  events: number;
  registrations: number;
}

export interface PeriodBlock {
  start: string;
  end: string;
  prevStart: string;
  prevEnd: string;
  complete: boolean;
  prevComplete: boolean;
  kpi: PeriodKpi;
  topEvents: TopEvent[];
  topHosts: TopHost[];
  /** 後端是舊版時沒有這個欄位，新卡片整組不顯示。 */
  insights?: OpsInsights;
  trend?: RangeTrend<RangePoint>;
}

export interface RangeTrend<P> { unit: 'day' | 'week' | 'month'; points: P[] }
interface RangeSpan {
  /** 這一點的頭尾日期，頭尾兩點可能被期間切短。 */
  d: string;
  end: string;
  counted: number | null;
  countedEvents: number | null;
}
/** null＝那段時間沒有彙總，線斷開。joined 已遮罩。 */
export interface RangePoint extends RangeSpan {
  newUsers: number | null;
  eventsHeld: number | null;
  registrations: number | null;
  completed: number | null;
  joined: number | null;
}
export interface RangeNoShowPoint extends RangeSpan { noShow: number | null }

export interface TrendDaily {
  d: string;
  active7: number | null;
  active30: number | null;
  newUsers: number;
  eventsHeld: number;
  registrations: number;
  completed: number;
  counted: number;
  countedEvents: number;
}

export interface LowFillCandidate {
  docId: string;
  title: string;
  startMs: number;
  max: number;
  occupiedAtRun: number;
}

export type SummaryAttentionKind = 'stuck_event' | 'cost_high' | 'line_quota' | 'reconcile_mismatch';

export interface SummaryAttention {
  kind: SummaryAttentionKind;
  refId?: string;
  title?: string;
  dateKey?: string;
  value?: number;
  limit?: number;
}

export interface CostBlock {
  month: string;
  currency: string;
  monthToDate: number | null;
  projected: number | null;
  prevMonthTotal: number | null;
  sourceDateKey: string;
}

export interface LineQuota {
  month: string;
  used: number;
  limit: number;
}

export interface IntegrityBlock {
  lastReconcileAtMs: number | null;
  lastMismatchDays: string[];
}

export interface OpsSummaryLatest {
  schemaVersion: number | null;
  generatedAtMs: number | null;
  asOf: string;
  noshowSince: string;
  users: { totalUsers: number | null; qaUsers: number | null };
  periods: Partial<Record<OpsPeriod, PeriodBlock>>;
  trend: { daily: TrendDaily[] };
  upcomingLowFill: LowFillCandidate[];
  upcomingLowFillOverflow: number;
  attention: SummaryAttention[];
  cost: CostBlock | null;
  lineQuota: LineQuota | null;
  integrity: IntegrityBlock;
}

export interface NoShowPeriod {
  noShow: number;
  counted: number;
  countedEvents: number;
  prevNoShow: number;
  prevCounted: number;
  prevCountedEvents: number;
  trend?: RangeTrend<RangeNoShowPoint>;
}

export interface NoShowTrendDaily {
  d: string;
  noShow: number;
  counted: number;
  countedEvents: number;
}

export interface HostNoShow {
  uid: string;
  name: string;
  noShow: number;
  counted: number;
}

export interface OpsSummaryNoShow {
  schemaVersion: number | null;
  generatedAtMs: number | null;
  asOf: string;
  periods: Partial<Record<OpsPeriod, NoShowPeriod>>;
  trend: { daily: NoShowTrendDaily[] };
  attention: HostNoShow[];
}
