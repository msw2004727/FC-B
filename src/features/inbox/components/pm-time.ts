// 私訊畫面的時間顯示（2026-12-11 私訊改版）：一律用裝置當地時間。
// 取代：對話框原本用 formatPmTime（ISO 字串切片＝UTC，台灣會差 8 小時），改成「分隔線顯示日期、氣泡只顯示時:分」。
import { formatDate, lt } from '@/i18n/i18n';

const DAY_MS = 86_400_000;

/** Firestore Timestamp／{seconds}／毫秒數／ISO 字串 → 毫秒；讀不到回 null。 */
export function pmMillis(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'object') {
    const v = value as { toMillis?: () => number; toDate?: () => Date; seconds?: unknown };
    try {
      if (typeof v.toMillis === 'function') return v.toMillis();
      if (typeof v.toDate === 'function') return v.toDate().getTime();
    } catch {
      return null;
    }
    if (typeof v.seconds === 'number') return v.seconds * 1000;
  }
  return null;
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 當地日期鍵（同一天同一個值），給分隔線分組用。 */
export function pmDayKey(ms: number): number {
  return startOfDay(ms);
}

/** 時:分（24 小時制，補零）。 */
export function pmClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 分隔線：今天／昨天／12/8 週一（跨年加年份），日期格式跟語系走。 */
export function pmDayLabel(ms: number, now = Date.now()): string {
  const diff = Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS);
  if (diff === 0) return lt('今天', '今天');
  if (diff === 1) return lt('昨天', '昨天');
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return formatDate(ms, sameYear
    ? { month: 'numeric', day: 'numeric', weekday: 'short' }
    : { year: 'numeric', month: 'numeric', day: 'numeric' });
}

/** 名單右上角的短時間：今天顯示時:分，昨天顯示「昨天」，更早顯示 12/8。 */
export function pmShortStamp(ms: number, now = Date.now()): string {
  const diff = Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS);
  if (diff <= 0) return pmClock(ms);
  if (diff === 1) return lt('昨天', '昨天');
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return formatDate(ms, sameYear
    ? { month: 'numeric', day: 'numeric' }
    : { year: '2-digit', month: 'numeric', day: 'numeric' });
}
