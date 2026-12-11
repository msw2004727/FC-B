import type { UserAttendanceSummary } from '../data/attendance-summary';

/**
 * 好友列表「一起參與」次數（站長 12-09 做法 C＋定義甲）：兩人 `userAttendanceStats.coEvents` 的交集。
 * - 每 CO_EVENT_HASH_LENGTH 字元一場，必須和 FC `functions/user-attendance-stats-core.js` 的 CO_EVENT_HASH_LENGTH 一致。
 * - 任一方沒有欄位（還沒重算、計算失敗、讀不到）回 null：畫面顯示「--」並排最後，不可當成 0。
 * - 任一方被截斷（只存最近 500 場）時 capped=true，畫面顯示「n+」。
 */
export const CO_EVENT_HASH_LENGTH = 6;

export interface CoEventCount {
  n: number;
  capped: boolean;
}

const setCache = new WeakMap<UserAttendanceSummary, Set<string>>();

function hashSet(summary: UserAttendanceSummary): Set<string> {
  const hit = setCache.get(summary);
  if (hit) return hit;
  const raw = summary.coEvents ?? '';
  const set = new Set<string>();
  for (let i = 0; i + CO_EVENT_HASH_LENGTH <= raw.length; i += CO_EVENT_HASH_LENGTH) set.add(raw.slice(i, i + CO_EVENT_HASH_LENGTH));
  setCache.set(summary, set);
  return set;
}

export function coEventCount(
  mine: UserAttendanceSummary | null | undefined,
  peer: UserAttendanceSummary | null | undefined,
): CoEventCount | null {
  if (!mine || !peer || !mine.exists || !peer.exists) return null;
  if (typeof mine.coEvents !== 'string' || typeof peer.coEvents !== 'string') return null;
  const a = hashSet(mine);
  const b = hashSet(peer);
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let n = 0;
  small.forEach((h) => {
    if (big.has(h)) n += 1;
  });
  return { n, capped: mine.coEventsCapped === true || peer.coEventsCapped === true };
}

export function coEventText(count: CoEventCount | null): string {
  if (!count) return '--';
  return count.capped ? `${count.n}+` : String(count.n);
}
