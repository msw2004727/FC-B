// 登錄頁「將帶入俱樂部背號 N」提示用：讀主站 teams/{teamId}.memberMatchData 的本人背號（規則同後端 clubJerseyOf）。
// 只是提示；實際帶入由伺服器 joinRoster 決定（同隊重號時伺服器寫 null）。
// 讀取順序（先重用已讀資料、最後才多讀一份）：
//   1. viewer 已查過的隊伍文件（代表／經理／教練身分的俱樂部，peekViewerTeamScan）
//   2. 俱樂部頁已讀的 teams 全集合快取（peekCachedTeam）
//   3. 都沒有才讀一次 teams/{teamId}（1 讀；同一 session 同一隊只讀一次）
// 鍵用登入 uid（＝users 文件 id，R-ID-002）；users.uid 欄位與文件 id 不同的舊帳號讀不到時只是不提示。
// 讀取失敗一律回 null（不提示），不擋登錄。

import { on } from '@/core/events';
import { peekViewerTeamScan } from '@/features/profile/data/viewer-team-scan';
import { clubJerseyOf } from './jersey';

type TeamData = Record<string, unknown> | null;

const teamCache = new Map<string, Promise<TeamData>>();

on('auth:changed', () => teamCache.clear());
on('viewer:refresh', () => teamCache.clear());

/** 測試用。 */
export function resetClubJerseyCacheForTest(): void {
  teamCache.clear();
}

async function readTeamDoc(teamId: string): Promise<TeamData> {
  const { peekCachedTeam } = await import('@/features/clubs/data/teams-repo');
  const cached = peekCachedTeam(teamId);
  if (cached && String(cached._docId ?? '') === teamId) return cached as unknown as Record<string, unknown>;
  const [{ getFirebase }, fs] = await Promise.all([import('@/data/firebase'), import('firebase/firestore')]);
  const { db } = await getFirebase();
  const snap = await fs.getDoc(fs.doc(db, 'teams', teamId));
  return snap.exists() ? (snap.data() as Record<string, unknown>) : null;
}

/** 正式頁的俱樂部背號（CpInjectedEnv.clubJersey）。 */
export async function loadClubJersey(uid: string, teamId: string): Promise<number | null> {
  if (!uid || !teamId) return null;
  try {
    const scanned = peekViewerTeamScan(uid)?.docs.find((doc) => doc.docId === teamId);
    if (scanned) return clubJerseyOf(scanned.data, null, uid);
    let request = teamCache.get(teamId);
    if (!request) {
      request = readTeamDoc(teamId);
      teamCache.set(teamId, request);
      request.catch(() => { if (teamCache.get(teamId) === request) teamCache.delete(teamId); });
    }
    return clubJerseyOf(await request, null, uid);
  } catch {
    return null;
  }
}
