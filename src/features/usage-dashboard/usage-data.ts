// 使用分析頁讀取：選定區間一份＋健康狀態一份，只讀、不開監聽；自訂期間另外問後端。
// 文件不存在＝還沒有彙總（null）；其他錯誤往外丟，畫面顯示讀取失敗，不能當成沒有資料。
import { doc, getDoc } from 'firebase/firestore';

import { getFirebase } from '@/data/firebase';

import type { DateRange, FixedRange } from '../ops-dashboard/board/board-types';
import { fetchDashboardRange } from '../ops-dashboard/data/dashboard-range';
import { WEB_KINDS, type Delivery, type NotifyStats, type WebDevices } from './NotifyCards';
import type { UsageWindow } from './usage-view';

/** 期間 → usageWindows 的文件名稱。 */
export const WINDOW_DOC: Record<FixedRange, string> = { d7: '7d', d30: '30d', d60: '60d', d90: '90d', all: 'all' };

export interface UsageHealthDoc {
  /** 最後成功彙總的日期 YYYY-MM-DD（台北）。 */
  lastDate: string;
  /** 最後一次執行時間；缺漏為 null。 */
  ranAt: number | null;
  batches: number;
  /** 後端這次寫出的區間文件；沒有這個欄位＝後端還沒有新的期間。 */
  windows?: string[];
  /** 目前登記中的推播裝置；沒有這個欄位＝後端還沒提供。 */
  devices?: Pick<NotifyStats, 'web' | 'iosApp'>;
}
export interface UsageCustom { requested: DateRange; clamped: boolean; window: UsageWindow }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const totals = (v: unknown): UsageWindow['cur'] => {
  const o = obj(v);
  return { p: obj(o.p) as UsageWindow['cur']['p'], all: obj(o.all) as UsageWindow['cur']['all'], t: obj(o.t) as UsageWindow['cur']['t'] };
};
/** 非負整數；masked 時 -1（少於 5）也收。 */
const whole = (v: unknown, masked = false): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= (masked ? -1 : 0) ? v : null);

function delivery(v: unknown): Delivery | null {
  const sent = whole(obj(v).sent, true);
  const accepted = whole(obj(v).accepted, true);
  return sent === null || accepted === null ? null : { sent, accepted };
}

function push(v: unknown): NotifyStats['delivery'] {
  const web = delivery(obj(v).web);
  const iosApp = delivery(obj(v).iosApp);
  return web || iosApp ? { web, iosApp } : null;
}

export function parseUsageWindow(d: Record<string, unknown>): UsageWindow {
  return {
    days: Number(d.days) || 0,
    asOf: String(d.asOf ?? ''),
    curDays: Number(d.curDays) || 0,
    prevDays: Number(d.prevDays) || 0,
    cur: totals(d.cur),
    prev: totals(d.prev),
    series: Array.isArray(d.series) ? (d.series as UsageWindow['series']) : [],
    ...(d.staff ? { staff: obj(d.staff) as Record<string, number> } : {}),
    ...(typeof d.start === 'string' ? { start: d.start } : {}),
    ...(typeof d.end === 'string' ? { end: d.end } : {}),
    ...(d.totalsOnly === true ? { totalsOnly: true } : {}),
    // 有這個鍵、值是 null，和沒有這個鍵不同：前者是還沒有資料，後者是後端還沒提供。
    ...('push' in d ? { push: push(d.push) } : {}),
  };
}

export async function loadUsageWindow(range: FixedRange): Promise<UsageWindow | null> {
  const { db } = await getFirebase();
  const snap = await getDoc(doc(db, 'usageWindows', WINDOW_DOC[range]));
  return snap.exists() ? parseUsageWindow(snap.data()) : null;
}

export async function loadUsageCustom(range: DateRange): Promise<UsageCustom> {
  const res = await fetchDashboardRange('usage', range);
  return { requested: range, clamped: res.clamped === true, window: parseUsageWindow(res.window) };
}

function devices(v: unknown): Pick<NotifyStats, 'web' | 'iosApp'> {
  const web = WEB_KINDS.map((key) => [key, whole(obj(obj(v).web)[key])] as const);
  return {
    web: web.some(([, n]) => n === null) ? null : (Object.fromEntries(web) as WebDevices),
    iosApp: whole(obj(v).iosApp),
  };
}

export function parseUsageHealth(d: Record<string, unknown>): UsageHealthDoc {
  const at = d.lastRunAt as { toMillis?: () => number } | undefined;
  return {
    lastDate: String(d.lastDate ?? ''),
    ranAt: at?.toMillis?.() ?? null,
    batches: Number(obj(d.yesterday).batches) || 0,
    ...(Array.isArray(d.windows) ? { windows: d.windows.filter((name): name is string => typeof name === 'string') } : {}),
    ...(d.devices === undefined ? {} : { devices: devices(d.devices) }),
  };
}

export async function loadUsageHealth(): Promise<UsageHealthDoc | null> {
  const { db } = await getFirebase();
  const snap = await getDoc(doc(db, 'usageHealth', 'latest'));
  return snap.exists() ? parseUsageHealth(snap.data()) : null;
}
