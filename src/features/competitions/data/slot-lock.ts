// 籤位模型 S2（設計書 sched-slot §2.3、§6，顧問 §3.1111、§3.1132）：鎖定前提與「繼續抽籤」判斷。
// 全部用頁面已讀到的組別文件（approvedCount／entryCount／maxTeams／schedule），不另讀。

import type { DivisionDoc } from './types';

/** 排賽程支援的籤位數上限（後端 SCHEDULE_LIMITS.teamsMax，§3.1111 第 3 點）。 */
export const SLOT_MAX = 16;

type LockDivision = Pick<DivisionDoc, 'dvId' | 'name' | 'maxTeams' | 'approvedCount' | 'entryCount' | 'scheduledMatches'>;

/** 這組已鎖定但還沒抽籤補位（slot 模式、沒有 draw）。舊賽程（沒有 schedule.mode）視為已補位。 */
export function slotPending(division: Pick<DivisionDoc, 'slotMode' | 'slotDrawn'>): boolean {
  return division.slotMode === true && division.slotDrawn !== true;
}

/** 已鎖定、而且至少一組待抽籤的組數（0＝不用顯示「繼續抽籤」）。 */
export function pendingDrawCount(locked: boolean, divisions: readonly Pick<DivisionDoc, 'slotMode' | 'slotDrawn'>[]): number {
  return locked ? divisions.filter(slotPending).length : 0;
}

/** 有舊模式賽程的組（有場次但不是 slot 模式）：解鎖要沿用 1L 的清空確認並帶 clearSchedule。 */
export function hasLegacySchedule(divisions: readonly Pick<DivisionDoc, 'slotMode' | 'scheduledMatches'>[]): boolean {
  return divisions.some((division) => (division.scheduledMatches ?? 0) > 0 && division.slotMode !== true);
}

export interface LockReadiness {
  /** 待審隊數（組別 entryCount − approvedCount 合計；報隊清單算到的比較多時用清單）。>0 就不能鎖。 */
  pending: number;
  /** 核准數不等於報隊上限的組（擋鎖定，後端 SLOTS_UNFILLED）。核准 0 而且沒有賽程的組不在這裡（後端放行，§3.1132）。 */
  short: { dvId: string; name: string; approved: number; slots: number }[];
  /** 沒有核准隊伍、也沒有賽程的組：可以鎖，但鎖定後這組不會排賽程（只提示）。 */
  empty: { dvId: string; name: string }[];
  /** 報隊上限超過 16 的組：可以鎖，但排不了賽程（只提示）。 */
  over: { dvId: string; name: string; slots: number }[];
}

export function lockReadiness(divisions: readonly LockDivision[], listedPending: number): LockReadiness {
  const fromDocs = divisions.reduce((sum, d) => sum + Math.max(0, d.entryCount - d.approvedCount), 0);
  const short: LockReadiness['short'] = [];
  const empty: LockReadiness['empty'] = [];
  const over: LockReadiness['over'] = [];
  for (const d of divisions) {
    const scheduled = (d.scheduledMatches ?? 0) > 0;
    if (d.approvedCount === 0 && !scheduled) empty.push({ dvId: d.dvId, name: d.name });
    else if (d.approvedCount !== d.maxTeams) short.push({ dvId: d.dvId, name: d.name, approved: d.approvedCount, slots: d.maxTeams });
    if (d.maxTeams > SLOT_MAX) over.push({ dvId: d.dvId, name: d.name, slots: d.maxTeams });
  }
  return { pending: Math.max(fromDocs, listedPending), short, empty, over };
}

/** 鎖定鈕要不要停用：有待審或有核准數不足的組。 */
export function lockBlocked(ready: LockReadiness): boolean {
  return ready.pending > 0 || ready.short.length > 0;
}

/** SLOTS_UNFILLED 只帶 dvId：補上組別名稱給文案用（找不到就用空字串）。 */
export function withDivisionName(
  params: Record<string, unknown> | undefined,
  divisions: readonly Pick<DivisionDoc, 'dvId' | 'name'>[],
): Record<string, unknown> | undefined {
  if (!params || typeof params.dvId !== 'string') return params;
  const name = divisions.find((d) => d.dvId === params.dvId)?.name ?? '';
  return { ...params, name };
}
