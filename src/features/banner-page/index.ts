import type { FeatureManifest } from '@/core/feature-types';

export const manifest: FeatureManifest = {
  id: 'banner-page',
  status: 'enabled',
  // 只帶橫幅代號；要開的網址一律從 banners 讀，不接受網址參數。
  routes: [{ path: '/w/:id', titleKey: 'banner-page.title', drawerVisibleIf: () => false, load: () => import('./pages/BannerWebPage') }],
};
