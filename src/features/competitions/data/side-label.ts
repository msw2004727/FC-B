// 籤位模型 S1：場次一邊「待定」＝有籤位、還沒有隊伍（設計書 sched-slot §4）。
// 場次文件（teamId／name／slot）與摘要（id／n／sl）兩種形狀都收。舊場次沒有籤位，一律當作已有隊伍。

import type { CompetitionsT } from '../i18n';

export interface SideLike {
  teamId?: string | null;
  id?: string | null;
  name?: string | null;
  n?: string | null;
  slot?: number;
  sl?: number;
}

/** 這一邊還沒有隊伍（場次 teamId null，或摘要 id 空字串）。 */
export function isSidePending(side: SideLike): boolean {
  return !(side.teamId ?? side.id);
}

/** 任一邊待定：不能記分、不能記結果、不讀名單。 */
export function isMatchPending(match: { home: SideLike; away: SideLike }): boolean {
  return isSidePending(match.home) || isSidePending(match.away);
}

/** 摘要那一筆（h／a）任一邊待定。 */
export function isEntryPending(entry: { h: SideLike; a: SideLike }): boolean {
  return isSidePending(entry.h) || isSidePending(entry.a);
}

/**
 * 顯示名稱。有隊伍用隊名；待定時主辦頁（withSlot）寫「籤位 N」，公開頁寫「待定」。
 * 主辦頁遇到沒有籤位的待定（理論上不會有）也寫「待定」。
 */
export function sideLabel(side: SideLike, ct: CompetitionsT, withSlot = false): string {
  if (!isSidePending(side)) return side.name ?? side.n ?? '';
  const slot = side.slot ?? side.sl;
  return withSlot && slot != null ? ct('sideSlot', { n: slot }) : ct('sidePending');
}

/** 主辦頁用的隊名函式（待定寫「籤位 N」），給 matchPickLabel／swapPreview／clashSentence／matchDigest。 */
export function slotNamer(ct: CompetitionsT): (side: SideLike) => string {
  return (side) => sideLabel(side, ct, true);
}
