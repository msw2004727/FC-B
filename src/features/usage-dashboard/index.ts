import type { FeatureManifest } from '@/core/feature-types';
import { drawerByPermission } from '@/core/drawer-access';

export const manifest: FeatureManifest = {
  id: 'usage-dashboard',
  status: 'enabled',
  routes: [
    {
      path: '/admin/usage',
      titleKey: 'usage-dashboard.title',
      // 選單與頁面同一權限碼；資料另由 firestore.rules 的 canViewUsage 擋。
      drawerVisibleIf: drawerByPermission('admin.usage.entry'),
      load: () => import('./pages/UsagePage'),
    },
    {
      // 另一項權限：看得到使用分析的人不一定看得到這頁，反過來也是。資料由 getDashboardRange 擋。
      path: '/admin/ads',
      titleKey: 'usage-dashboard.adsTitle',
      drawerVisibleIf: drawerByPermission('admin.ads.entry'),
      load: () => import('../promo-results/pages/PromoPage'),
    },
  ],
};
