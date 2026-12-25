// 兩頁共用的期間與新卡片的資料形狀。數字由後端彙總好、遮罩好才到前端：-1 代表「少於 5」，null 代表還沒有資料。

export type FixedRange = 'd7' | 'd30' | 'd60' | 'd90' | 'all';
export type RangeKey = FixedRange | 'custom';
export const FIXED_RANGES: readonly FixedRange[] = ['d7', 'd30', 'd60', 'd90', 'all'];

/** 起訖都含在內，`YYYY-MM-DD`（台北）。 */
export interface DateRange { start: string; end: string }

/** 滿 30 天的新會員、30 天內報名過、報名過兩場以上（second 包含在 first 裡）。 */
export interface NewcomerStats { matured: number; first: number; second: number }
/** 第一場辦完滿 30 天的主辦人、30 天內又辦了一場的。 */
export interface HostReturnStats { matured: number; again: number }

export type SlotKey = 'wd.am' | 'wd.pm' | 'wd.night' | 'we.am' | 'we.pm' | 'we.night';
/** 一種運動、一個地區、一個時段。場次少於 5 的後端不給。region 空字串＝不限地區。 */
interface SupplyCell { sport: string; region: string; slot: SlotKey; events: number }
export interface ShortCell extends SupplyCell { waiting: number }
export interface LooseCell extends SupplyCell { fillPct: number }
/** cells＝達 5 場、可以下結論的格數；0 代表場次還太少，和「有達標但沒有符合的活動」不同。 */
export interface SupplyStats { cells: number; short: ShortCell[]; loose: LooseCell[] }

/** capped＝有設名額的場次；waited＝排過候補的人次。 */
export interface CapacityStats { capped: number; full: number; waited: number; promoted: number }
/** 3 天前、1～3 天、2～24 小時、2 小時內；refilledPct＝取消後仍額滿，樣本不夠為 null。 */
export interface CancelStats { buckets: [number, number, number, number]; refilledPct: number | null }

/** 自訂與「全部」的趨勢用：當天有簽到的不重複人數；null＝那天沒有彙總，線會斷開。 */
export interface JoinedDay { d: string; users: number | null }

export interface OpsInsights {
  newcomer: NewcomerStats | null;
  hosts: HostReturnStats | null;
  supply: SupplyStats | null;
  capacity: CapacityStats | null;
  cancel: CancelStats | null;
}
