/**
 * 聖誕風格開關的資料契約（站長 12-09：抽屜「系統公告管理」手動開關，不做日期自動）。
 * 文件 `siteThemes/xmasSeason`，欄位 `enabled`（boolean，未設定＝關）、`updatedAt`、`updatedBy`。
 * Rules（FC firestore.rules `match /siteThemes/{themeId}`）：公開可讀；isAdmin() 或 admin.themes.entry 可建立／更新；不可刪除。
 */
export const SEASONAL_COLLECTION = 'siteThemes';
export const SEASONAL_DOC_ID = 'xmasSeason';
export const SEASONAL_FIELD = 'enabled';
/** 同一分頁只讀一次文件（sessionStorage；'1'／'0'）。 */
export const SEASONAL_CACHE_KEY = 'toosterx_xmas_v1';
