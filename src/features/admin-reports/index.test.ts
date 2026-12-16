import { describe, expect, it } from 'vitest';
import type { RouteAccessContext } from '@/core/feature-types';
import { ALL_FEATURES } from '@/features.config';
import { DRAWER_MENUS, canAccessDrawerItem, drawerItemStatus } from '@/ui/drawer-menu';
import { manifest } from './index';

function access(role: string, codes: string[]): RouteAccessContext {
  return { uid: 'u1', role, roleLevel: role === 'super_admin' ? 5 : 4, capabilities: [], hasPermission: (c) => codes.includes(c) };
}

describe('admin-reports manifest', () => {
  it('登記在 ALL_FEATURES，路由 /admin/reports/:id?，頁面由 load 動態載入', async () => {
    expect(ALL_FEATURES).toContain(manifest);
    expect(manifest.id).toBe('admin-reports');
    expect(manifest.status).toBe('enabled');
    expect(manifest.routes.map((r) => r.path)).toEqual(['/admin/reports/:id?']);
    expect(typeof (await manifest.routes[0]!.load()).default).toBe('function');
  });

  it('選單顯示與抽屜、Functions listReports 同一判斷', () => {
    const visible = manifest.routes[0]!.drawerVisibleIf!;
    const entry = DRAWER_MENUS.find((e) => e.page === 'page-admin-reports')!;
    const cases: [RouteAccessContext, boolean][] = [
      [access('super_admin', []), true],
      [access('admin', ['admin.reports.entry']), true],
      [access('admin', ['admin.reports.resolve']), false],
      [access('admin', []), false],
      [access('reviewer', []), false],
    ];
    for (const [ctx, expected] of cases) {
      expect(visible(ctx)).toBe(expected);
      expect(canAccessDrawerItem(entry, ctx)).toBe(expected);
    }
    expect(drawerItemStatus(entry)).toBe('done');
  });
});
