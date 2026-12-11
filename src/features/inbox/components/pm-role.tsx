// 私訊名單的身分標示（站長 12-11 第三版）：一般用戶以上的人，卡片加身分專屬淡色調，名字旁加身分小標籤。
// 標籤沿用 UserTag 的膠囊配色（user-capsule.css 的 uc-*），但只是文字、不可點（卡片本身已有點擊行為）。
import type { JSX } from 'preact';
import type { UserRole } from '@/ui/Avatar';
import { userCapsuleRoleClass, userRoleLabel } from '@/ui/UserTag';
import '@/ui/user-capsule.css';
import './pm-role.css';

const TINT_ROLES: ReadonlySet<string> = new Set([
  'coach', 'captain', 'team_leader', 'venue_owner', 'admin', 'super_admin',
]);

/** 一般用戶以上才回身分；未知、空值、一般用戶回 null。 */
export function pmSpecialRole(role: string | null | undefined): UserRole | null {
  return role && TINT_ROLES.has(role) ? (role as UserRole) : null;
}

/** 卡片 class：有身分時加上淡色調。 */
export function pmRoleCardClass(role: UserRole | null): string {
  return role ? ` is-role is-role-${role}` : '';
}

export function PmRoleTag({ role }: { role: UserRole | null }): JSX.Element | null {
  if (!role) return null;
  return <span class={`user-capsule ${userCapsuleRoleClass(role)} pm-role-tag`}>{userRoleLabel(role)}</span>;
}
