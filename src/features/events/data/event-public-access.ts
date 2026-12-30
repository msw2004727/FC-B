/**
 * 「活動公開」開關：只改 events/{id} 的 isPublic＋updatedAt 時，Rules 會不會放行（顧問 2026-12-28 裁定採甲：照權限條件判斷，不管 Rules 的運算上限）。
 * canManageTeamOnlyVisibility 有教練以上的層級後備，權限碼全關時按鈕看得到、存檔卻被拒；顯示與送出都要再過這一關。
 *
 * 等於 Rules events update 所有會放行這次寫入的路徑合起來（規則改了要一起改；逐格對照見 event-public-access.rules.test.ts）：
 * 1. isPublicOnlyVisibilityUpdate：teamOnly 活動的主辦人／委託人，看權限碼（不看層級）。
 * 2. 一般活動：canBroadManageEventUpdate（總管或 event.edit_all）、主辦人＋event.edit_self；活動有 courseLinkId 欄位就都不行。
 * 3. 課程連結活動：isCourseLinkedVisibilityUpdate（主辦人／委託人＋活動管理入口，這裡 Rules 有層級後備；或總管／event.edit_all）。
 * 其餘分支（isScopedRoleBasicUpdate、isUserOwnerBasicUpdate、報名投影、黑名單）的欄位白名單都不含 isPublic。
 */
import { hasRulesEffectivePerm, isDelegate, isOwner, type OperateContext, type OperateEvent } from './operate-permissions';

const COACH_PLUS = ['coach', 'captain', 'venue_owner', 'admin', 'super_admin'];

export function canSaveEventPublic(
  context: OperateContext,
  event: (OperateEvent & { teamOnly?: unknown; courseLinkId?: unknown }) | null | undefined,
): boolean {
  const role = context.role;
  if (!context.uid || !role || !event) return false;
  const perm = (code: string): boolean => hasRulesEffectivePerm(context, code);
  const owner = isOwner(context, event);
  const scoped = owner || isDelegate(context, event);
  const courseLinked = event.courseLinked === true;
  const plain = !courseLinked && event.courseLinkId === undefined;

  if (event.teamOnly === true && scoped) {
    if (perm('activity.manage.entry') || perm('team.toggle_event_visibility')) return true;
    if (owner && (perm('team.create_event')
      || (role === 'user' && context.capabilities.includes('user.activity.addons_use')))) return true;
  }
  const broad = (role === 'super_admin' || perm('event.edit_all'))
    && (event.privateEvent !== true || scoped || role === 'admin' || role === 'super_admin');
  if (courseLinked) {
    return broad || (scoped && (COACH_PLUS.includes(role) || perm('activity.manage.entry') || perm('event.edit_all')));
  }
  return plain && (broad || (owner && perm('event.edit_self')));
}
