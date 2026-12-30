// 使用分析入口：登記、路由、選單與 manifest 同一權限碼（四身分）。
import { describe, expect, it } from 'vitest';

import type { RouteAccessContext } from '@/core/feature-types';
import { ALL_FEATURES } from '@/features.config';
import { createPermissionChecker } from '@/features/profile/data/permissions';
import { canAccessDrawerItem, DRAWER_MENUS, drawerItemStatus } from '@/ui/drawer-menu';

import { PROMO_ENTRY_PERMISSION } from '@/features/promo-results/pages/PromoPage';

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


it('一共兩條路由，各用各的權限碼', () => {
  expect(ALL_FEATURES).toContain(manifest);
  expect(manifest.routes.map((r) => r.path)).toEqual(['/admin/usage', '/admin/ads']);
  expect(USAGE_ENTRY_PERMISSION).not.toBe(PROMO_ENTRY_PERMISSION);
});

describe.each([
  ['/admin/usage', USAGE_ENTRY_PERMISSION, PROMO_ENTRY_PERMISSION],
  ['/admin/ads', PROMO_ENTRY_PERMISSION, USAGE_ENTRY_PERMISSION],
])('%s 入口', (path, code, otherCode) => {
  const entry = DRAWER_MENUS.find((e) => e.routePath === path)!;
  const route = manifest.routes.find((r) => r.path === path)!;

  it('選單指到同一頁、同一權限碼', () => {
    expect(entry.permissionCode).toBe(code);
    expect(drawerItemStatus(entry)).toBe('done');
  });

  it.each([
    ['一般 user', access('user'), false],
    ['admin（預設權限）', access('admin'), false],
    ['super_admin', access('super_admin'), true],
    ['admin 層級持有權限碼', access('admin', { rolePermissions: { admin: [code] } }), true],
    ['個別授權', access('user', { userGrants: [code] }), true],
    ['只有另一頁的權限', access('admin', { rolePermissions: { admin: [otherCode] }, userGrants: [otherCode] }), false],
    ['只有數據儀表板權限', access('admin', { rolePermissions: { admin: ['admin.dashboard.entry'] } }), false],
  ] as Array<[string, RouteAccessContext, boolean]>)('%s', (_name, ctx, expected) => {
    expect(canAccessDrawerItem(entry, ctx)).toBe(expected);
    expect(route.drawerVisibleIf!(ctx)).toBe(expected);
  });
});
