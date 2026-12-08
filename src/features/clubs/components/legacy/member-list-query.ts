// 俱樂部成員頁的搜尋與排序（站長 12-08）：全部在前端算，名單已整份載入，不多讀 Firestore。
// 搜尋比對暱稱、位置（部分相符，不分大小寫與全形半形），輸入純數字時另比背號（完全相符，"07" 等於 "7"）。
// 排序只在各職位段內進行（自己仍置頂，站長 12-08）；沒有背號的一律排在該段最後，同號時維持原本順序（穩定排序）。
// 加入時間排序（club-joined-at，站長 12-08）：讀後端寫的 users.teamJoinedAtByTeam.{teamId}（getMemberJoinMs）；
// 舊成員沒有日期（不回填），不論方向一律排在該段最後，同時間維持原本順序。
import type { TeamDoc, TeamRosterRow } from '../../data/types';
import { normalizeClubJerseyKey } from './club-jersey-check';
import { getMemberDisplayName, getMemberJoinMs, getMemberMatchData } from './legacy-team-member-model';

export type MemberSortKey = 'default' | 'jerseyAsc' | 'jerseyDesc' | 'joinedDesc' | 'joinedAsc';
export const MEMBER_SORT_KEYS: readonly MemberSortKey[] = ['default', 'jerseyAsc', 'jerseyDesc', 'joinedDesc', 'joinedAsc'];

/** 比對用的正規化：全形轉半形（NFKC）、轉小寫、去掉所有空白。 */
export function normalizeMemberQuery(raw: string): string {
  return String(raw ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/** 搜尋字是否為背號：去掉開頭 # 後是 1～3 位數字，回正規化背號鍵；否則 null。 */
function jerseyQueryKey(q: string): string | null {
  const text = q.replace(/^#+/, '');
  return /^[0-9]{1,3}$/.test(text) ? normalizeClubJerseyKey(text) : null;
}

export function matchMemberQuery(team: TeamDoc, row: TeamRosterRow, query: string): boolean {
  const q = normalizeMemberQuery(query);
  if (!q) return true;
  const match = getMemberMatchData(team, row);
  const jerseyKey = jerseyQueryKey(q);
  if (jerseyKey !== null && normalizeClubJerseyKey(match.jerseyNumber) === jerseyKey) return true;
  const name = row.isMissingName ? '' : normalizeMemberQuery(getMemberDisplayName(row));
  if (name.includes(q)) return true;
  const position = match.position === '-' ? '' : normalizeMemberQuery(match.position);
  return position !== '' && position.includes(q);
}

/** 背號排序值：數字背號回數字；非數字背號回 null 但 text 有值（排在數字之後）；沒有背號 text 為空。 */
function jerseySortValue(team: TeamDoc, row: TeamRosterRow): { num: number | null; text: string } {
  const key = normalizeClubJerseyKey(getMemberMatchData(team, row).jerseyNumber);
  if (!key) return { num: null, text: '' };
  return /^[0-9]+$/.test(key) ? { num: Number(key), text: key } : { num: null, text: key };
}

export function sortMemberRows(team: TeamDoc, rows: readonly TeamRosterRow[], sort: MemberSortKey): TeamRosterRow[] {
  if (sort === 'default') return [...rows];
  if (sort === 'joinedDesc' || sort === 'joinedAsc') return sortByJoined(team, rows, sort === 'joinedAsc' ? 1 : -1);
  const indexed = rows.map((row, index) => ({ row, index }));
  const dir = sort === 'jerseyAsc' ? 1 : -1;
  const vals = new Map(indexed.map((it) => [it.index, jerseySortValue(team, it.row)]));
  indexed.sort((a, b) => {
    const va = vals.get(a.index)!;
    const vb = vals.get(b.index)!;
    // 分級：數字背號 0、非數字背號（幹部舊資料可能有）1、沒有背號 2；沒有背號永遠最後，不隨方向反轉。
    const ra = va.num !== null ? 0 : va.text ? 1 : 2;
    const rb = vb.num !== null ? 0 : vb.text ? 1 : 2;
    if (ra !== rb) return ra - rb;
    if (ra === 0 && va.num !== vb.num) return (va.num! - vb.num!) * dir;
    if (ra === 1 && va.text !== vb.text) return va.text.localeCompare(vb.text, 'zh-Hant') * dir;
    return a.index - b.index;
  });
  return indexed.map((it) => it.row);
}

/** 加入時間排序：dir 1＝最早加入在前、-1＝最近加入在前；沒有日期的排最後（不隨方向反轉），其餘同值維持原順序。 */
function sortByJoined(team: TeamDoc, rows: readonly TeamRosterRow[], dir: 1 | -1): TeamRosterRow[] {
  const indexed = rows.map((row, index) => ({ row, index, ms: getMemberJoinMs(team, row) }));
  indexed.sort((a, b) => {
    if (a.ms === null || b.ms === null) {
      if (a.ms !== b.ms) return a.ms === null ? 1 : -1;
      return a.index - b.index;
    }
    if (a.ms !== b.ms) return (a.ms - b.ms) * dir;
    return a.index - b.index;
  });
  return indexed.map((it) => it.row);
}
