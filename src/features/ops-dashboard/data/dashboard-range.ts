// 自訂期間：呼叫後端並檢查外層。內容由各頁自己的解析器讀；期間、權限與遮罩都以後端為準。
import { callFn } from '@/data/callables';
import type { GetDashboardRangeResponse } from '@/data/contract/callables';

import type { DateRange } from '../board/board-types';

export type RangeResponse<P extends 'ops' | 'usage'> = Extract<GetDashboardRangeResponse, { page: P }>;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 回傳不是這一頁、這一版的格式就當讀取失敗，不拿半套資料去畫。 */
export async function fetchDashboardRange<P extends 'ops' | 'usage'>(page: P, range: DateRange): Promise<RangeResponse<P>> {
  const res = await callFn('getDashboardRange', { page, start: range.start, end: range.end });
  const body = isRecord(res) ? (res.page === 'ops' ? res.block : res.page === 'usage' ? res.window : null) : null;
  if (!isRecord(body) || res.v !== 1 || res.page !== page) throw new Error('RANGE_RESPONSE_INVALID');
  return res as RangeResponse<P>;
}
