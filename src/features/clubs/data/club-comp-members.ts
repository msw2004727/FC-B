/**
 * 俱樂部成員賽事數據（計畫書 v2.1 §3.1、§5.3；第一期 functions-cp 投影 `clubCompMembers/{teamId}`）。
 *
 * 契約：
 * - 純讀取，一頁一次 getDoc；放大卡用同一份資料，不另讀。
 * - 文件形狀 `{ members: { users文件id: { 代號: 數字 } }, deleted?: true }`；只有登入者可讀（Rules `get: if isAuth()`）。
 * - 鍵是 users 文件 id（R-ID-002 永久地雷，計畫書 §8 第 16 點）：查表一律用 `memberStatsKey`，不能用 row.uid 或 users.uid 欄位。
 * - 文件不存在或是墓碑（deleted）→ 回空物件（＝大家都沒有紀錄）；未登入 → null；讀取失敗往外拋（呼叫端決定不顯示）。
 */
import { getFirebase } from '@/data/firebase';
import { clubCompMembers as clubCompMembersCollection } from '@/data/paths';
import type { MemberStats } from '../comp-stats/member-hex';
import type { TeamDoc, TeamRosterRow } from './types';

export type ClubCompMembers = Readonly<Record<string, MemberStats>>;

/** 投影路徑用的俱樂部文件 id（functions-cp 以 entries.teamId＝teams 文件 id 寫入）。 */
export function clubCompTeamDocId(team: Pick<TeamDoc, 'id' | '_docId'>): string {
  const docId = typeof team?._docId === 'string' ? team._docId.trim() : '';
  if (docId) return docId;
  return typeof team?.id === 'string' ? team.id.trim() : '';
}

/** 成員列查投影用的鍵：users 文件 id（沒有 users 文件的列查不到，回空字串）。 */
export function memberStatsKey(row: Pick<TeamRosterRow, 'user'>): string {
  const docId = row.user && typeof row.user._docId === 'string' ? row.user._docId.trim() : '';
  return docId;
}

/** 只留有限數字；形狀不對的成員整筆略過。 */
export function parseClubCompMembers(data: unknown): ClubCompMembers {
  if (!data || typeof data !== 'object') return {};
  const rec = data as Record<string, unknown>;
  if (rec.deleted === true) return {};
  const members = rec.members;
  if (!members || typeof members !== 'object' || Array.isArray(members)) return {};
  const out: Record<string, MemberStats> = {};
  for (const [key, value] of Object.entries(members as Record<string, unknown>)) {
    if (!key || key === '__proto__' || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const stats: Record<string, number> = {};
    for (const [code, v] of Object.entries(value as Record<string, unknown>)) {
      if (code !== '__proto__' && typeof v === 'number' && Number.isFinite(v)) stats[code] = v;
    }
    out[key] = stats;
  }
  return out;
}

export async function loadClubCompMembers(teamDocId: string): Promise<ClubCompMembers | null> {
  if (!teamDocId) return {};
  const [{ getCurrentUser }, { doc, getDoc }, ctx] = await Promise.all([
    import('@/data/auth'),
    import('firebase/firestore'),
    getFirebase(),
  ]);
  const current = await getCurrentUser();
  if (!current?.uid) return null;
  const snap = await getDoc(doc(ctx.db, clubCompMembersCollection, teamDocId));
  return snap.exists() ? parseClubCompMembers(snap.data()) : {};
}
