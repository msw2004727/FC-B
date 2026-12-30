// 首頁瘦身 A-1（顧問 §3.980）：這些功能的 zh-TW 字典不打包進首頁，進該路由才載入（i18n.ts 的 ensureFeatureLocale）。
// 只放「路由以外沒有人讀它的 key」的功能；條件與逐一查核見 PM 筆記 home-slim/a1-external-refs.md。
// qa-login 不放：App 殼層的 QaBanner 不經路由就讀 qa-login key。
// 改這份清單時，i18n.ts 兩個 zh-TW glob 的字面路徑要一起改（i18n.deferred.test.ts 會比對）。
export const DEFERRED_LOCALE_FEATURES = [
  'roles',
  'logs',
  'admin-banners',
  'admin-users',
  'admin-notif',
  'data-repair',
  'ops-dashboard',
  'checkin',
  'admin-announcements',
  // 刪除帳號申請頁（3a）：入口文字放 profile 字典（profile.dataTab.deleteAccount），本包只有路由內讀。
  'account-deletion',
  'usage-dashboard',
  // 信箱：功能外只有動作按鈕註冊時提到鍵名（register-actions.ts），顯示都在 /inbox 與 /admin/messages 路由內。
  'inbox',
  // 賽事列表（/tournaments 外部賽事卡片）：功能外沒有人讀；底部選單「賽事」兩字在共用字典。
  'tournaments',
  'banner-page',
] as const;

export type DeferredLocaleFeature = (typeof DEFERRED_LOCALE_FEATURES)[number];

const DEFERRED = new Set<string>(DEFERRED_LOCALE_FEATURES);

export function isDeferredLocaleFeature(id: string): id is DeferredLocaleFeature {
  return DEFERRED.has(id);
}
