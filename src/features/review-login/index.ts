import type { FeatureManifest } from '@/core/feature-types';

// 審查專用登入（3b）：給 Google Play 審查人員用。路由在正式與內測都存在（不受內測模式影響），
// 不進選單；入口只在 Android App 內的登入提示框（MobileLineLoginHintModal）。
export const manifest: FeatureManifest = {
  id: 'review-login',
  status: 'enabled',
  routes: [
    {
      path: '/review-login',
      titleKey: 'review-login.title',
      load: () => import('./pages/ReviewLoginPage'),
    },
  ],
};
