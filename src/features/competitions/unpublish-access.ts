// 退回籌備（cpHost unpublish）的顯示條件。只對齊後端 host.ts unpublishCompetition 會放行的人，寧可少給；擋不住的仍由伺服器拒絕。
// 後端守衛順序：權限（主辦或管理員；協辦回 NOT_PRIMARY_HOST）→ deletingAt → withdrawJob → published／postponed → endedAt
// → hidden（只擋非管理員）→ rostersLockedAt → 首場時間 → 已開打場次（後三項管理員也擋）。
// 已開打場次要讀 matches 才知道，前端不讀（名單未鎖定就不會有開打場次）；萬一有，伺服器回 COMPETITION_STARTED。

import { isCpAdmin } from './access';
import { isPrimaryHostView, type DeleteAccessInput } from './delete-access';
import type { CompetitionStatus } from './data/types';

export interface UnpublishAccessInput extends Pick<DeleteAccessInput, 'uid' | 'role' | 'hostType' | 'hostTeamId' | 'staffRoles' | 'repClubIds'> {
  status: CompetitionStatus;
  hidden: boolean;
  deletingAt: number | null;
  endedAt: number | null;
  rostersLockedAt: number | null;
  firstMatchAt: number;
  /** 有任何批次退件工作在跑（含其他原因）。 */
  withdrawJob: boolean;
  now: number;
}

/**
 * ok：顯示入口，確認框可送出。
 * locked：顯示入口，但確認框只說「請先解鎖名單」並帶去報隊管理（後端 ROSTERS_LOCKED，管理員也擋）。
 * null：不顯示。
 */
export type UnpublishAccess = 'ok' | 'locked' | null;

export function unpublishAccess(input: UnpublishAccessInput): UnpublishAccess {
  if (!input.uid) return null;
  const admin = isCpAdmin(input.role);
  if (!admin && !isPrimaryHostView(input)) return null;
  if (input.deletingAt != null) return null;
  if (input.withdrawJob) return null;
  if (input.status !== 'published' && input.status !== 'postponed') return null;
  if (input.endedAt != null) return null;
  if (input.hidden && !admin) return null;
  if (input.now >= input.firstMatchAt) return null;
  if (input.rostersLockedAt != null) return 'locked';
  return 'ok';
}

/**
 * 入口位置（站長看預覽決定，R-GOV-007）：menu＝右上「⋮」危險項、刪除之前（甲）；status＝延期或取消框裡多一個選項（乙）。
 * 站長選定後刪掉另一種寫法與這個常數。
 */
export type UnpublishEntry = 'menu' | 'status';
export const UNPUBLISH_ENTRY: UnpublishEntry = 'menu';
