// 純函式（不碰 Firestore），讓 user-roles 與個人頁共用，測試 mock user-roles 時也不受影響。
import type { UserRole } from '@/ui/Avatar';

/**
 * 以最高身分顯示（站長 12-11 選乙、12-13 確認排序）：全站身分與俱樂部最高職位放同一個排序，只顯示最高的一個。
 * 總管 > 管理員 > 場主 > 主席 > 經理 > 教練 > 一般用戶。
 * users.clubRoleTop 由 Functions onTeamStaffMirror 從 teams 職位鏡像（captain／leader／coach）；只影響顯示，權限一律不看。
 */
const DISPLAY_RANK: Readonly<Record<UserRole, number>> = {
  user: 0, coach: 1, team_leader: 2, captain: 3, venue_owner: 4, admin: 5, super_admin: 6,
};
const CLUB_ROLE_AS_USER_ROLE: Readonly<Record<string, UserRole>> = { captain: 'captain', leader: 'team_leader', coach: 'coach' };

/** 站上身分（已處理隱身）與 clubRoleTop 取高者。 */
export function highestDisplayRole(siteRole: UserRole, clubRoleTop: unknown): UserRole {
  const club = typeof clubRoleTop === 'string' && Object.prototype.hasOwnProperty.call(CLUB_ROLE_AS_USER_ROLE, clubRoleTop)
    ? CLUB_ROLE_AS_USER_ROLE[clubRoleTop]
    : undefined;
  return club && DISPLAY_RANK[club] > DISPLAY_RANK[siteRole] ? club : siteRole;
}
