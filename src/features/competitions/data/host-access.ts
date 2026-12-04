// 人員、指派、邀請、記分頁的主辦判斷（這幾頁原本不讀賽事主文件）。
// 管理員或 staff 含 host：直接放行（+0 讀）。staff 只有 coHost（沒有 host）時：沒有代表俱樂部就當純協辦放行
// （+0 讀）；有代表俱樂部就要多讀一次賽事、算出 clubRep——因為個人主辦改成俱樂部後，原主辦變成「協辦＋現任
// 代表」，仍應被視為 primary，不能被誤判成純協辦。其餘（沒有 host／coHost）：只有我有代表俱樂部時才讀賽事，
// 判斷是不是這場俱樂部賽事的目前代表。代表清單沿用 LiveBoundary 的 repClubs（session 快取），不另查。

import { canHostOrCo, isCurrentClubRep } from '../access';
import type { CompetitionDoc } from './types';

export interface HostAccessResult {
  allowed: boolean;
  /** 靠「俱樂部目前代表」通過（後端 hostAccess 的 primary）。 */
  clubRep: boolean;
  /** 為了判斷代表而讀到的賽事；沒讀就是 null，呼叫端可沿用、不必再讀。 */
  competition: CompetitionDoc | null;
}

export async function resolveHostAccess(input: {
  repo: { getCompetition(cid: string): Promise<CompetitionDoc | null> };
  cid: string;
  staffRoles: Parameters<typeof canHostOrCo>[0]['staffRoles'];
  repClubIds: readonly string[];
  isAdmin: boolean;
}): Promise<HostAccessResult> {
  const hasHost = input.staffRoles.includes('host');
  const hasCoHost = input.staffRoles.includes('coHost');
  // 管理員、或 staff 含 host：直接放行，不讀賽事。
  if (input.isAdmin || hasHost) return { allowed: true, clubRep: false, competition: null };
  // staff 只有 coHost（沒有 host）：沒有代表俱樂部就是純協辦，直接放行；
  // 否則要讀賽事、用 isCurrentClubRep 算出 clubRep——可能同時是協辦＋現任代表。
  if (hasCoHost) {
    if (input.repClubIds.length === 0) return { allowed: true, clubRep: false, competition: null };
    // 這次多讀失敗就退回改版前行為（純協辦放行），不丟錯、不擋人。
    let competition: CompetitionDoc | null;
    try {
      competition = await input.repo.getCompetition(input.cid);
    } catch {
      return { allowed: true, clubRep: false, competition: null };
    }
    const clubRep = !!competition && isCurrentClubRep({
      hostType: competition.hostType,
      hostTeamId: competition.hostTeamId,
      repClubIds: input.repClubIds,
    });
    return { allowed: true, clubRep, competition };
  }
  // 其餘（沒有 host／coHost、也不是管理員）：維持現行邏輯。
  if (input.repClubIds.length === 0) return { allowed: false, clubRep: false, competition: null };
  const competition = await input.repo.getCompetition(input.cid);
  const clubRep = !!competition && isCurrentClubRep({
    hostType: competition.hostType,
    hostTeamId: competition.hostTeamId,
    repClubIds: input.repClubIds,
  });
  return { allowed: clubRep, clubRep, competition };
}
