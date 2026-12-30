import type { FeatureManifest } from '@/core/feature-types';
import { drawerByPermission } from '@/core/drawer-access';

export const manifest: FeatureManifest = {
  id: 'admin-banners',
  status: 'enabled',
  routes: [
    {
      path: '/admin/banners',
      titleKey: 'admin-banners.title',
      // 照 A DRAWER_MENUS 的權限決定選單是否顯示（頁面本身另擋，見 AdminBannersPage）。
      drawerVisibleIf: drawerByPermission('admin.banners.entry'),
      load: () => import('./pages/AdminBannersPage'),
    },
    {
      // 用戶點橫幅在 App 內開的外部網頁（features/banner-page）。併在這包：文字和後台預覽共用，不多一包字典。
      // 只帶橫幅代號；要開的網址一律從 banners 讀，不接受網址參數。
      path: '/w/:id',
      titleKey: '',
      load: () => import('@/features/banner-page/pages/BannerWebPage'),
    },
  ],
};
