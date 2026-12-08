// 加入申請審核的純函式（頁籤／按鈕紅點與審核清單共用；不帶 UI 相依，俱樂部頁頭可直接引用）。
import { formatTaipei, taipeiParts } from '@/core/taipei-time';

/** 紅點數字：0 不顯示（回空字串），超過 99 顯示 99+（§10.8 五）。 */
export function formatReviewBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 99 ? '99+' : String(Math.floor(count));
}

/** 申請時間（台北牆鐘，與收件匣時間同一基準）：今年 MM/DD HH:mm；跨年 YYYY/MM/DD（舊申請最久 225 天，§10.14）。無效時間回空字串。 */
export function formatRequestedAt(ms: number, nowMs: number = Date.now()): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (taipeiParts(ms).year !== taipeiParts(nowMs).year) return formatTaipei(ms, 'YYYY/MM/DD');
  return formatTaipei(ms).slice(5);
}
