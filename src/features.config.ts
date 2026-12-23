// 功能清單（ALL_FEATURES）。
// 建置期功能開關 FEATURE_OVERRIDES 改在 ./feature-overrides.ts 設定（本檔照舊轉出同名常數），
// 用法與預設規則見該檔。

import type { FeatureManifest } from './core/feature-types';
import { manifest as home } from './features/home/index';
import { manifest as events } from './features/events/index';
import { manifest as checkin } from './features/checkin/index';
import { manifest as clubs } from './features/clubs/index';
import { manifest as education } from './features/education/index';
import { manifest as inbox } from './features/inbox/index';
import { manifest as profile } from './features/profile/index';
import { manifest as personalDashboard } from './features/personal-dashboard/index';
import { manifest as notifications } from './features/notifications/index';
import { manifest as roles } from './features/roles/index';
import { manifest as adminUsers } from './features/admin-users/index';
import { manifest as opsDashboard } from './features/ops-dashboard/index';
import { manifest as usageDashboard } from './features/usage-dashboard/index';
import { manifest as logs } from './features/logs/index';
import { manifest as dataRepair } from './features/data-repair/index';
import { manifest as adminBanners } from './features/admin-banners/index';
import { manifest as seoAdmin } from './features/seo-admin/index';
import { manifest as siteTheme } from './features/site-theme/index';
import { manifest as leaderboard } from './features/leaderboard/index';
import { manifest as miniGames } from './features/mini-games/index';
import { manifest as tournaments } from './features/tournaments/index';
import { manifest as competitions } from './features/competitions/index';
import { manifest as qaLogin } from './features/qa-login/index';
import { manifest as reviewLogin } from './features/review-login/index';
import { manifest as adminInactive } from './features/admin-inactive/index';
import { manifest as adminNotif } from './features/admin-notif/index';
import { manifest as adminAnnouncements } from './features/admin-announcements/index';
import { manifest as accountDeletion } from './features/account-deletion/index';
import { manifest as adminReports } from './features/admin-reports/index';

export { FEATURE_OVERRIDES } from './feature-overrides';

export const ALL_FEATURES: FeatureManifest[] = [
  home,
  events,
  checkin,
  clubs,
  education,
  inbox,
  profile,
  personalDashboard,
  notifications,
  roles,
  adminUsers,
  opsDashboard,
  usageDashboard,
  logs,
  dataRepair,
  adminBanners,
  seoAdmin,
  siteTheme,
  leaderboard,
  miniGames,
  tournaments,
  competitions,
  qaLogin,
  reviewLogin,
  adminInactive,
  adminNotif,
  adminAnnouncements,
  accountDeletion,
  adminReports,
];
