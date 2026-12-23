// 使用分析頁讀取：選定區間一份＋健康狀態一份，只讀、不開監聽。
// 文件不存在＝還沒有彙總（null）；其他錯誤往外丟，畫面顯示讀取失敗，不能當成沒有資料。
import { doc, getDoc } from 'firebase/firestore';

import { getFirebase } from '@/data/firebase';

import type { UsageWindow } from './usage-view';

export interface UsageHealthDoc {
  /** 最後成功彙總的日期 YYYY-MM-DD（台北）。 */
  lastDate: string;
  /** 最後一次執行時間；缺漏為 null。 */
  ranAt: number | null;
  batches: number;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const totals = (v: unknown): UsageWindow['cur'] => {
  const o = obj(v);
  return { p: obj(o.p) as UsageWindow['cur']['p'], all: obj(o.all) as UsageWindow['cur']['all'], t: obj(o.t) as UsageWindow['cur']['t'] };
};

export async function loadUsageWindow(days: number): Promise<UsageWindow | null> {
  const { db } = await getFirebase();
  const snap = await getDoc(doc(db, 'usageWindows', `${days}d`));
  if (!snap.exists()) return null;
  const d = snap.data();
  return {
    days,
    asOf: String(d.asOf ?? ''),
    curDays: Number(d.curDays) || 0,
    prevDays: Number(d.prevDays) || 0,
    cur: totals(d.cur),
    prev: totals(d.prev),
    series: Array.isArray(d.series) ? (d.series as UsageWindow['series']) : [],
    ...(d.staff ? { staff: obj(d.staff) as Record<string, number> } : {}),
  };
}

export async function loadUsageHealth(): Promise<UsageHealthDoc | null> {
  const { db } = await getFirebase();
  const snap = await getDoc(doc(db, 'usageHealth', 'latest'));
  if (!snap.exists()) return null;
  const d = snap.data();
  const at = d.lastRunAt as { toMillis?: () => number } | undefined;
  return { lastDate: String(d.lastDate ?? ''), ranAt: at?.toMillis?.() ?? null, batches: Number(obj(d.yesterday).batches) || 0 };
}
