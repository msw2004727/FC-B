// 找人時好友優先（2026-12-08 plan-v2 §11，站長 Q13「好友→關注→其他」）。
// 排序資料在 friends-cache（動態載入）；它載入後登錄排序函式，找人元件只查這裡。沒有登錄（還沒讀到 graph、
// 讀不到、功能關閉）一律回 2＝照原排序，不擋找人。

let rankFn: ((uid: string) => number) | null = null;

/** friends-cache 登錄；傳 null 取消。 */
export function setFriendRankProvider(fn: ((uid: string) => number) | null): void {
  rankFn = fn;
}

/** 好友 0、關注 1、其他 2。 */
export function friendRankOf(uid: string): number {
  if (!rankFn) return 2;
  try {
    const r = rankFn(uid);
    return r === 0 || r === 1 ? r : 2;
  } catch {
    return 2;
  }
}

/** 依好友→關注→其他排序（同組維持原順序），回新陣列。 */
export function sortByFriendRank<T extends { uid: string }>(list: readonly T[]): T[] {
  if (!rankFn) return [...list];
  return list
    .map((item, i) => ({ item, i, r: friendRankOf(item.uid) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.item);
}
