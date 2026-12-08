import type { FeatureManifest } from '@/core/feature-types';
import { FRIENDS_ENABLED } from '@/core/hidden-features';

export const manifest: FeatureManifest = {
  id: 'profile',
  status: 'enabled',
  routes: [
    {
      path: '/profile',
      titleKey: 'profile.title',
      load: () => import('./pages/ProfilePage'),
    },
    {
      path: '/profile/qr',
      titleKey: 'profile.qr',
      load: () => import('./pages/QrPage'),
    },
    {
      path: '/profile/:uid',
      titleKey: 'profile.publicTitle',
      load: () => import('./pages/PublicProfilePage'),
    },
  ],
  nav: [{ path: '/profile', labelKey: 'nav.profile', icon: 'user', order: 4 }],
  // 好友申請的收件匣同意／拒絕（2026-12-08）：第一次打開這類訊息才載入。
  ...(FRIENDS_ENABLED ? { messageActions: { friend_request: () => import('./friends/register-actions') } } : {}),
};
