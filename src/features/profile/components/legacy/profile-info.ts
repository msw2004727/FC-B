/**
 * A `profile-data.js` `_profileInfoData` 原文（個人頁各卡「?」說明），逐字照搬（T-019 M-121）。
 * body 是 A 的靜態 HTML，只能由 ProfileInfoButton 以 dangerouslySetInnerHTML 輸出這裡的常數。
 */

export type ProfileInfoKey =
  | 'myProfile'
  | 'secondaryIdentity'
  | 'lineNotify'
  | 'favorites'
  | 'companions'
  | 'records';

export const PROFILE_INFO: Readonly<Record<ProfileInfoKey, { title: string; body: string }>> = {
  myProfile: {
    title: "我的資料",
    body: "設定個人基本資訊，包含性別、生日、地區與運動類別等。<p style=\"margin:.4rem 0 .15rem;font-weight:600\">用途</p>• 讓主辦人在報名名單中快速了解參加者背景<br>• 系統依據你的資料推薦合適的活動與俱樂部<br>• 部分活動可能依性別或年齡設定報名限制<p style=\"margin:.4rem 0 0;font-size:.78rem;color:var(--text-muted)\">登入的會員看得到你的性別與地區；名片上的生日只有你和管理員看得到。</p>",
  },
  secondaryIdentity: {
    title: "第二身份",
    body: "第二身份是公開顯示用的暱稱與頭像，不會改變你的帳號、權限、報名資料或主身份紀錄。<p style=\"margin:.4rem 0 .15rem;font-weight:600\">目前可用於</p>• 右上角與我的資料頁顯示<br>• 活動留言與回覆<br>• 用戶資料卡片的公開顯示<p style=\"margin:.4rem 0 .15rem;font-weight:600\">注意</p>私訊、報名、主辦管理、權限判斷與後台稽核仍使用主身份。若要編輯第二身份暱稱或頭像，請先關閉第二身份。",
  },
  lineNotify: {
    // 2026-12-14 推播頁籤重設計：說明改成與新版面一致（通知方式＋重要／一般／可選），取代原本照舊版「活動通知含報名成功」的寫法。
    title: "推播通知",
    body: "<p style=\"margin:0 0 .15rem;font-weight:600\">通知方式</p>• <b>這台裝置</b> — 按「開啟」後，手機或電腦會直接跳出通知。iPhone 要先把 ToosterX 加入主畫面，從主畫面開啟後才能打開；LINE 裡收不到，請改用 Chrome 或 Safari 開啟。<br>• <b>LINE</b> — 綁定並加入官方帳號好友後，透過 LINE 通知。<p style=\"margin:.4rem 0 .15rem;font-weight:600\">重要</p>• 報名結果、候補遞補 — 開啟這台裝置的通知就會收到<br>• 活動異動、取消、留言 — LINE<p style=\"margin:.4rem 0 .15rem;font-weight:600\">一般</p>• 俱樂部審核、站內信 — LINE<p style=\"margin:.4rem 0 .15rem;font-weight:600\">可選</p>• 每日新活動 — 這台裝置<p style=\"margin:.4rem 0 0;font-size:.78rem;color:var(--text-muted)\">共用裝置請先關閉通知再登出。</p>",
  },
  favorites: {
    title: "我的收藏",
    body: "將感興趣的活動加入收藏，方便日後快速查看。<p style=\"margin:.4rem 0 .15rem;font-weight:600\">使用方式</p>• 在活動詳情頁點擊愛心即可收藏<br>• 收藏不代表報名，僅作為個人書籤<br>• 活動結束後收藏會自動歸檔",
  },
  companions: {
    title: "我的運動夥伴",
    body: "預先設定常一起參加活動的夥伴，報名時可一鍵帶入。<p style=\"margin:.4rem 0 .15rem;font-weight:600\">使用方式</p>• 點擊「新增運動夥伴」輸入名稱即可建立<br>• 報名活動時勾選夥伴，系統自動一起報名<br>• 夥伴佔用活動名額，取消報名時一併取消<p style=\"margin:.4rem 0 0;font-size:.78rem;color:var(--text-muted)\">適合家人、固定球友等經常同行的夥伴。</p>",
  },
  records: {
    title: "報名紀錄",
    body: "查看所有活動的參與紀錄，追蹤自己的運動歷程。<p style=\"margin:.4rem 0 .15rem;font-weight:600\">紀錄分類</p>• <b>已報名</b> — 尚未開始的活動<br>• <b>已完成</b> — 已簽到完成的活動<br>• <b>已取消</b> — 自行取消或被移除的報名",
  },
};
