import type { FeatureManifest } from '@/core/feature-types';
import { drawerByPermission } from '@/core/drawer-access';

export const manifest: FeatureManifest = {
  id: 'admin-announcements',
  status: 'enabled',
  routes: [
    {
      path: '/admin/announcements',
      titleKey: 'admin-announcements.title',
      // 照 A DRAWER_MENUS「系統公告管理」：admin.announcements.entry（頁面本身另擋，同一權限碼）。
      // 站長 12-09：這頁先只放「聖誕風格」手動開關，公告增刪改仍不做。
      // 寫字面值、不 import data 層：manifest 會被主程式靜態載入，頁面與資料層留在路由 chunk。
      drawerVisibleIf: drawerByPermission('admin.announcements.entry'),
      load: () => import('./pages/AdminAnnouncementsPage'),
    },
  ],
};
