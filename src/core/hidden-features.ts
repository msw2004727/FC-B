// 站長 2026-10-30 決定隱藏收藏；要恢復顯示時改 true。
export const SHOW_FAVORITES = false;
// 站長 2026-10-30 決定隱藏公告；要恢復顯示時改 true。
export const SHOW_ANNOUNCEMENTS = false;
// 好友／關注（2026-12-08，build-spec C.1）：建置期字面常數，false 時打包器把好友頁籤、名片兩顆鈕、收件匣好友 handler 整段刪掉。
// 後端總開關是 siteConfig/social（不需重新部署）；這個要關得重建前端。上線順序 Rules → Functions → 前端，Functions 上線前不得以 true 上線。
export const FRIENDS_ENABLED = true;
// 私訊群組與表情回應前端開關（2026-12-11）：後端 pmGroupAction／reactPrivateMessage 部署並開 siteConfig/privateMessage.allowPmGroups 後才改 true；false 時群組頁籤與表情選單不出現。
// 12-11 站長在測試站選「現在就打開」，改 true（後端已部署；allowPmGroups 由 PM 送顧問裁定後寫入，未開前群組建立／傳訊回 PM_GROUPS_DISABLED）。
export const PM_CHAT_ENABLED = true;
