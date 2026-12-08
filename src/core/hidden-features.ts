// 站長 2026-10-30 決定隱藏收藏；要恢復顯示時改 true。
export const SHOW_FAVORITES = false;
// 站長 2026-10-30 決定隱藏公告；要恢復顯示時改 true。
export const SHOW_ANNOUNCEMENTS = false;
// 好友／關注（2026-12-08，build-spec C.1）：建置期字面常數，false 時打包器把好友頁籤、名片兩顆鈕、收件匣好友 handler 整段刪掉。
// 後端總開關是 siteConfig/social（不需重新部署）；這個要關得重建前端。上線順序 Rules → Functions → 前端，Functions 上線前不得以 true 上線。
export const FRIENDS_ENABLED = true;
