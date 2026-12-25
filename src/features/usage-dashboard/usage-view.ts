// 使用分析頁的計算（純函式）：吃 usageWindows 或自訂期間的一份，算出各頁籤要畫的列。
// 遮罩在後端做好：-1 代表「少於 5」。分母小於 20 不給百分比。
import type { NotifyStats } from './NotifyCards';
import { usageT } from './usage-strings';

export type Counts = Record<string, number>;
export interface UsageTotals { p: Record<string, Counts>; all: Counts; t: Counts }
export interface UsageWindow {
  days: number;
  asOf: string;
  curDays: number;
  prevDays: number;
  cur: UsageTotals;
  prev: UsageTotals;
  series: { d: string; m: Counts | null }[];
  staff?: Counts;
  /** 這份實際涵蓋的起訖。 */
  start?: string;
  end?: string;
  /** 自訂不到 7 天：只有總量，不分平台。 */
  totalsOnly?: boolean;
  /** 推播送出與送達；undefined＝後端還沒提供。 */
  push?: NotifyStats['delivery'];
}
export interface CatalogEvent { n: string; c: string }
export type CatalogEvents = Record<string, CatalogEvent>;

export const MIN_BASE = 20;
export const PLATFORMS = ['line', 'web', 'web_ios', 'pwa', 'android', 'ios'] as const;
export type Platform = 'all' | (typeof PLATFORMS)[number];

export const get = (c: Counts | undefined, k: string): number => c?.[k] ?? 0;
/** 加總用：遮罩過的值不知道實際數字，當 0。 */
const known = (v: number): number => Math.max(0, v);
export const show = (v: number): string => (v < 0 ? usageT('few') : v.toLocaleString('en-US'));
export const pct = (part: number, base: number): number | null => (part < 0 || base < MIN_BASE ? null : Math.round((part / base) * 100));

/** 使用次數從這天開始記（和後端 USAGE_START_DATE 相同）。 */
export const USAGE_FIRST_DAY = '2026-12-24';

/** 沒有上一期（「全部」、上一期早於第一天資料）：整個不顯示變化，不是「—」。沒帶起日的舊文件只看上一期天數。 */
export const hasPrev = (w: UsageWindow): boolean => w.prevDays > 0
  && (!w.start || Date.parse(w.start) - w.days * 86_400_000 >= Date.parse(USAGE_FIRST_DAY));

/** 和前一個同長區間比；前期天數不足或太少就不比。 */
export function delta(w: UsageWindow, cur: number, prev: number): number | null {
  return w.prevDays < w.days || cur < 0 || prev < MIN_BASE ? null : Math.round(((cur - prev) / prev) * 100);
}

export function scoped(totals: UsageTotals, platform: Platform): Counts {
  return platform === 'all' ? totals.all : (totals.p[platform] ?? {});
}

/** 「活動詳情：瀏覽」→「活動詳情」；流程「活動報名流程 2：按報名」→「按報名」。 */
export const headOf = (name: string): string => (name.split('：')[0] ?? name).replace(/^［系統自動］/, '');
export const tailOf = (name: string): string => name.split('：').slice(1).join('：') || name;

export interface Row { key: string; name: string; value: number; delta: number | null; stay?: [number, number, number] | null }

export function pageRows(w: UsageWindow, ev: CatalogEvents, platform: Platform): Row[] {
  const cur = scoped(w.cur, platform);
  const prev = scoped(w.prev, platform);
  return Object.keys(ev).filter((k) => k.startsWith('pv_') && get(cur, k) !== 0).map((key) => {
    // 停留只有總量、不分平台，所以只在「全部平台」顯示。
    const s = platform === 'all' ? (['a', 'b', 'c'].map((x) => get(w.cur.t, `st_${key.slice(3)}_${x}`)) as [number, number, number]) : null;
    return { key, name: headOf(ev[key]!.n), value: get(cur, key), delta: delta(w, get(cur, key), get(prev, key)), stay: s && Math.min(...s) >= 0 && s[0] + s[1] + s[2] >= MIN_BASE ? s : null };
  }).sort((a, b) => b.value - a.value);
}

/** 部落格、條款等靜態頁：只有總量。 */
export function staticRows(w: UsageWindow, ev: CatalogEvents): Row[] {
  return Object.keys(ev).filter((k) => k.startsWith('sp_') && get(w.cur.t, k) > 0)
    .map((key) => ({ key, name: headOf(ev[key]!.n), value: get(w.cur.t, key), delta: delta(w, get(w.cur.t, key), get(w.prev.t, key)) }))
    .sort((a, b) => b.value - a.value);
}

export interface Step { key: string; name: string; value: number; ofFirst: number | null; drop: number | null; worst: boolean }
export interface Flow { id: string; name: string; steps: Step[]; rate: number | null; extras: { key: string; name: string; value: number }[] }
export const FLOWS = ['signup', 'cancel', 'login', 'autologin', 'create_event', 'join_club', 'cp_entry', 'cp_create', 'checkin'] as const;

export function flows(w: UsageWindow, ev: CatalogEvents, platform: Platform): Flow[] {
  const cur = scoped(w.cur, platform);
  return FLOWS.map((id) => {
    const keys = Object.keys(ev).filter((k) => new RegExp(`^fl_${id}_\\d$`).test(k)).sort();
    const vals = keys.map((k) => get(cur, k));
    const first = vals[0] ?? 0;
    const steps: Step[] = keys.map((key, i) => {
      // 登入第 3 步（看到資料視窗）只有新會員才有，不和第 2 步比。
      const fresh = i === 0 || (id === 'login' && i === 2);
      const kept = fresh ? null : pct(vals[i]!, vals[i - 1]!);
      return { key, name: tailOf(ev[key]!.n), value: vals[i]!, ofFirst: first > 0 ? Math.min(1, known(vals[i]!) / first) : null, drop: kept === null ? null : Math.max(0, 100 - kept), worst: false };
    });
    const top = steps.reduce<Step | null>((m, s) => (s.drop !== null && s.drop > (m?.drop ?? 9) ? s : m), null);
    if (top) top.worst = true;
    const extras = Object.keys(ev).filter((k) => k.startsWith(`fx_${id}_`) && get(cur, k) !== 0).map((key) => ({ key, name: tailOf(ev[key]!.n), value: get(cur, key) }));
    const last = id === 'login' ? vals[1]! : vals[vals.length - 1]!;
    return { id, name: headOf(ev[keys[0]!]!.n).replace(/流程 \d$/, '').replace('與首次資料', ''), steps, rate: pct(last, first), extras };
  });
}

/** 讀清單、查狀態、系統自動送出的都不是使用者操作，不列入功能排行。 */
const READS = /系統自動|讀清單|讀取|查詢|狀態/;
const okKeys = (ev: CatalogEvents): string[] => Object.keys(ev).filter((k) => /^(ac|wr)_.*_ok$/.test(k) && !READS.test(ev[k]!.n));

export function featureRows(w: UsageWindow, ev: CatalogEvents, mode: 'top' | 'none' | 'staff'): Row[] {
  const src = mode === 'staff' ? w.staff : w.cur.t;
  const rows = okKeys(ev).map((key) => ({ key, name: headOf(ev[key]!.n), value: get(src, key), delta: mode === 'staff' ? null : delta(w, get(src, key), get(w.prev.t, key)) }));
  if (mode === 'none') return rows.filter((r) => r.value === 0 && !/後台/.test(r.name));
  return rows.filter((r) => r.value !== 0).sort((a, b) => b.value - a.value);
}

/** 失敗不到 3 次的比例不可靠：不標紅，排在後面。 */
const FEW = 3;
export interface FailRow { key: string; name: string; errors: number; total: number; rate: number; high: boolean }
export function failRows(w: UsageWindow, ev: CatalogEvents): FailRow[] {
  return Object.keys(ev).filter((k) => /^(ac|wr)_.*_err$/.test(k)).map((key) => {
    const base = key.slice(0, -4);
    const errors = get(w.cur.t, key);
    // 分母有遮罩（少於 5）時當 0：寧可略高，也不能把幾乎全失敗的功能藏起來。
    const total = errors + known(get(w.cur.t, `${base}_ok`)) + known(get(w.cur.t, `${base}_rej`));
    return { key, name: headOf(ev[key]!.n), errors, total, rate: total >= MIN_BASE ? (errors / total) * 100 : -1, high: errors >= FEW && errors / total >= 0.05 };
  }).filter((r) => r.errors > 0 && r.rate >= 0).sort((a, b) => Number(b.errors >= FEW) - Number(a.errors >= FEW) || b.rate - a.rate);
}

export function reasonRows(w: UsageWindow, ev: CatalogEvents): Row[] {
  return Object.keys(ev).filter((k) => k.startsWith('rs_') && get(w.cur.t, k) > 0)
    .map((key) => ({ key, name: `${headOf(ev[key]!.n).replace(/被拒$/, '')}：${tailOf(ev[key]!.n)}`, value: get(w.cur.t, key), delta: delta(w, get(w.cur.t, key), get(w.prev.t, key)) }))
    .sort((a, b) => b.value - a.value);
}

export function platformRows(w: UsageWindow): { key: (typeof PLATFORMS)[number]; value: number; share: number | null }[] {
  const total = get(w.cur.all, 'visit');
  return PLATFORMS.map((p) => ({ key: p, value: get(w.cur.p[p], 'visit'), share: pct(get(w.cur.p[p], 'visit'), total) }))
    .filter((r) => r.value !== 0).sort((a, b) => b.value - a.value);
}

/** 開始統計未滿 30 天，或看的這段不到 30 天，回訪率不可信，不顯示。 */
const RETURN_MIN_DAYS = 30;
/** 回訪率不含 iPhone 瀏覽器：Safari 7 天沒互動會清掉紀錄，算出來不準。 */
export function returnRate(w: UsageWindow, key: 'ret_1' | 'ret_7'): number | null {
  if (w.days < RETURN_MIN_DAYS || w.curDays + w.prevDays < RETURN_MIN_DAYS) return null;
  let back = 0;
  let base = 0;
  let hidden = 0;
  for (const p of PLATFORMS) {
    if (p === 'web_ios') continue;
    const v = get(w.cur.p[p], key);
    back += known(v);
    if (v < 0) hidden += 4;
    base += known(get(w.cur.p[p], 'dev_new'));
  }
  // 被遮罩的平台最多各少算 4；可能差超過 2 個百分點就不給數字。
  return hidden > base * 0.02 ? null : pct(back, base);
}

/** 超過這麼多天，趨勢改按月。 */
const DAILY_MAX = 92;
export interface TrendSpot { axis: string; tip: string; m: Record<'visit' | 'dev_day', number> | null }

/** 趨勢的點：每天一點；太長按月，造訪加總、裝置取有資料那幾天的平均，整月沒資料就斷線。 */
export function trendSpots(all: UsageWindow['series']): TrendSpot[] {
  // 開頭還沒有資料的日子不畫，固定期間才會和自訂選同一段時一樣；中間缺的照樣斷線。
  const series = all.slice(Math.max(0, all.findIndex(({ m }) => m !== null)));
  const read = (m: Counts): TrendSpot['m'] => ({ visit: get(m, 'visit'), dev_day: get(m, 'dev_day') });
  if (series.length <= DAILY_MAX) {
    return series.map(({ d, m }) => {
      const day = d.slice(5).replace('-', '/');
      return { axis: day, tip: day, m: m && read(m) };
    });
  }
  const months = new Map<string, Counts[]>();
  for (const { d, m } of series) {
    const list = months.get(d.slice(0, 7)) ?? [];
    if (m) list.push(m);
    months.set(d.slice(0, 7), list);
  }
  return [...months].map(([key, list]) => {
    // 遮罩過的那天不知道實際數字，當 0 加；加起來還是 0 但有遮罩，就維持「少於 5」。
    const sum = (k: string): number => {
      const total = list.reduce((n, m) => n + known(get(m, k)), 0);
      return total === 0 && list.some((m) => get(m, k) < 0) ? -1 : total;
    };
    const devices = sum('dev_day');
    return {
      axis: key.slice(2).replace('-', '/'),
      tip: key.replace('-', '/'),
      m: list.length ? { visit: sum('visit'), dev_day: devices < 0 ? -1 : Math.round(devices / list.length) } : null,
    };
  });
}
