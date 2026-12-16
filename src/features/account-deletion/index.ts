import type { FeatureManifest } from '@/core/feature-types';

// 本人刪除帳號申請（3a）。不進選單；入口在「我的 → 資料」最下方（entry.tsx）。
// 對外的公開說明頁是靜態 public/account-deletion.html（/account-deletion，未登入也能開），不經這裡。
export const manifest: FeatureManifest = {
  id: 'account-deletion',
  status: 'enabled',
  routes: [
    {
      path: '/account/delete',
      titleKey: 'account-deletion.title',
      load: () => import('./pages/AccountDeletionPage'),
    },
  ],
};
