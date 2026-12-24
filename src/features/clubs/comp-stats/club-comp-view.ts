// 俱樂部賽事頁籤＋頁首數字（俱樂部接賽事數據第二期，計畫書 v2.1 §5.1、§5.2）。
// 公開投影 `clubCompStats/{teamId}`（functions-cp buildProjection 的 pub）：{ schema, club, comps, active, incomplete, deleted? }。
// - deleted === true 視同文件不存在（第一期報告）。
// - 勝率＝club.w ÷ club.mp，只有競技類顯示；mp = 0 不出勝率格。
// - 頁首「活動」＝未來俱樂部活動＋active.length（TeamDetailPage 算）。

import { getSportKeySafe } from '@/features/events/data/sports';

export interface ClubCompCard {
  cid: string;
  name: string;
  st: 'active' | 'ended';
  rank: number | null;
  champ: 0 | 1;
  mp: number; w: number; d: number; l: number; gf: number; ga: number;
  endedMs: number | null;
  /** 只有運動和俱樂部不同、不計數據的賽事才有（後端投影）；這時數字全是 0，只顯示運動名稱。 */
  sportTag?: string;
}

export interface ClubCompStats {
  club: Readonly<Record<string, number>>;
  comps: readonly ClubCompCard[];
  active: ReadonlyArray<{ cid: string; name: string }>;
  incomplete: boolean;
}

// 計數類一律非負有限數；壞值當 0（審查 F4：負數不得流到畫面）。
const fin = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** 文件不存在、墓碑或形狀不對 → null（＝尚無站內賽事紀錄）。 */
export function parseClubCompStats(data: unknown): ClubCompStats | null {
  if (!isObj(data) || data.deleted === true) return null;
  const club: Record<string, number> = {};
  if (isObj(data.club)) {
    for (const [k, v] of Object.entries(data.club)) if (k !== '__proto__' && typeof v === 'number' && Number.isFinite(v) && v >= 0) club[k] = v;
  }
  const comps: ClubCompCard[] = Array.isArray(data.comps)
    ? data.comps.filter(isObj).filter((c) => typeof c.cid === 'string' && c.cid).map((c) => ({
      cid: String(c.cid),
      name: typeof c.name === 'string' ? c.name : '',
      st: c.st === 'active' ? 'active' : 'ended',
      rank: typeof c.rank === 'number' && Number.isFinite(c.rank) && c.rank >= 1 ? c.rank : null,
      champ: c.champ === 1 ? 1 : 0,
      mp: fin(c.mp), w: fin(c.w), d: fin(c.d), l: fin(c.l), gf: fin(c.gf), ga: fin(c.ga),
      endedMs: typeof c.endedMs === 'number' && Number.isFinite(c.endedMs) ? c.endedMs : null,
      ...(typeof c.sportTag === 'string' && c.sportTag ? { sportTag: getSportKeySafe(c.sportTag) || 'other' } : {}),
    }))
    : [];
  const active = Array.isArray(data.active)
    ? data.active.filter(isObj).filter((a) => typeof a.cid === 'string' && a.cid).map((a) => ({ cid: String(a.cid), name: typeof a.name === 'string' ? a.name : '' }))
    : [];
  return { club, comps, active, incomplete: data.incomplete === 1 };
}

/** 有沒有任何可顯示的紀錄（沒有就整頁只出空狀態）。 */
export function hasCompRecord(s: ClubCompStats | null): s is ClubCompStats {
  return !!s && (s.comps.length > 0 || fin(s.club.comps) > 0 || fin(s.club.mp) > 0);
}

/** 勝率（整數 %）；mp = 0 回 null。 */
export function clubWinRate(s: ClubCompStats | null): number | null {
  const mp = fin(s?.club.mp);
  return mp > 0 ? Math.min(100, Math.round((fin(s?.club.w) / mp) * 100)) : null;
}

export interface LeaderRow { name: string; value: number }

/** 個人榜：只列目前成員、數值 > 0，前 n 名；同分依名字。成員數據只給登入者（顧問 §3.1365 第 3 點）。 */
export function buildLeaders(
  rows: ReadonlyArray<{ name: string; stats: Readonly<Record<string, number | undefined>> }>,
  code: string,
  n = 3,
): LeaderRow[] {
  return rows
    .map((r) => ({ name: r.name, value: fin(r.stats[code]) }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'zh-Hant'))
    .slice(0, n);
}
