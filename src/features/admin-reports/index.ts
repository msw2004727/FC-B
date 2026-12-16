import type { FeatureManifest } from '@/core/feature-types';
import { drawerSuperOrPermission } from '@/core/drawer-access';

export const manifest: FeatureManifest = {
  id: 'admin-reports',
  status: 'enabled',
  routes: [
    {
      // 列表 /admin/reports，某一對象 /admin/reports/<reportTargetId>（站內信 rpt_* 直接開這裡）；同一個延遲載入 chunk。
      path: '/admin/reports/:id?',
      titleKey: 'admin-reports.title',
      // 與 Functions listReports 同一判斷（頁面本身另擋，同一條件）。
      drawerVisibleIf: drawerSuperOrPermission('admin.reports.entry'),
      load: () => import('./pages/AdminReportsPage'),
    },
  ],
};
