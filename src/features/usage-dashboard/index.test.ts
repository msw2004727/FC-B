// 使用分析入口：登記、路由、選單與 manifest 同一權限碼（四身分）。
import { describe, expect, it } from 'vitest';

import type { RouteAccessContext } from '@/core/feature-types';
import { ALL_FEATURES } from '@/features.config';
import { createPermissionChecker } from '@/features/profile/data/permissions';
import { canAccessDrawerItem, DRAWER_MENUS, drawerItemStatus } from '@/ui/drawer-menu';

import { manifest } from './index';
import { USAGE_ENTRY_PERMISSION } from './pages/UsagePage';

const LEVEL: Record<string, number> = { user: 0, coach: 1, captain: 2, venue_owner: 3, admin: 4, super_admin: 5 };

function access(role: string, opts: { rolePermissions?: Record<string, readonly string[]>; userGrants?: string[] } = {}): RouteAccessContext {
  return {
    uid: `U-${role}`,
    role,
    roleLevel: LEVEL[role] ?? 0,
    capabilities: [],
    hasPermission: createPermissionChecker({ role, rolePermissions: opts.rolePermissions ?? null, userGrants: opts.userGrants ?? null }),
  };
}

const entry = DRAWER_MENUS.find((e) => e.routePath === '/admin/usage')!;

describe('usage-dashboard 入口', () => {
  it('登記一條路由，選單指到同一頁、同一權限碼', () => {
    expect(ALL_FEATURES).toContain(manifest);
    expect(manifest.routes.map((r) => r.path)).toEqual(['/admin/usage']);
    expect(entry.permissionCode).toBe(USAGE_ENTRY_PERMISSION);
    expect(drawerItemStatus(entry)).toBe('done');
  });

  it.each([
    ['一般 user', access('user'), false],
    ['admin（預設權限）', access('admin'), false],
    ['super_admin', access('super_admin'), true],
    ['admin 層級持有權限碼', access('admin', { rolePermissions: { admin: [USAGE_ENTRY_PERMISSION] } }), true],
    ['個別授權', access('user', { userGrants: [USAGE_ENTRY_PERMISSION] }), true],
    ['只有數據儀表板權限', access('admin', { rolePermissions: { admin: ['admin.dashboard.entry'] } }), false],
  ] as Array<[string, RouteAccessContext, boolean]>)('%s', (_name, ctx, expected) => {
    expect(canAccessDrawerItem(entry, ctx)).toBe(expected);
    expect(manifest.routes[0]!.drawerVisibleIf!(ctx)).toBe(expected);
  });
});
