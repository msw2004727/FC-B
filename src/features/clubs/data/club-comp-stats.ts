/**
 * 俱樂部層級賽事數據（計畫書 v2.1 §3.2、§5.1、§5.2；第一期 functions-cp 投影 `clubCompStats/{teamId}`）。
 *
 * 契約：
 * - 純讀取，一頁一次 getDoc；頁首數字與「賽事」頁籤共用，不另讀。所有人可讀（Rules `get: if true`）。
 * - 文件不存在或是墓碑（deleted === true）→ null（＝尚無站內賽事紀錄）；讀取失敗往外拋（呼叫端當 null 處理）。
 */
import { getFirebase } from '@/data/firebase';
import { clubCompStats as clubCompStatsCollection } from '@/data/paths';
import { parseClubCompStats, type ClubCompStats } from '../comp-stats/club-comp-view';

export async function loadClubCompStats(teamDocId: string): Promise<ClubCompStats | null> {
  if (!teamDocId) return null;
  const [{ doc, getDoc }, ctx] = await Promise.all([import('firebase/firestore'), getFirebase()]);
  const snap = await getDoc(doc(ctx.db, clubCompStatsCollection, teamDocId));
  return snap.exists() ? parseClubCompStats(snap.data()) : null;
}
