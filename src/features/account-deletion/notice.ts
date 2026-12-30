// 刪除申請的告知版本：畫面文字與送出的 noticeVersion 都由這裡決定。
// 台灣時間 2027-01-15 00:00 起開始處理的案件會清空留言與回覆內容（FC 後端另以伺服器設定判定），
// 這裡只決定會員看到哪一版說明、送出哪一版代號。兩個代號對 FC account-deletion-self.js 的接受清單。
export const COMMENT_CLEAR_FROM_MS = Date.UTC(2027, 0, 14, 16, 0, 0);

export type NoticeVersion = 'v1-20261215' | 'v2-20270115';

export function noticeVersionAt(nowMs: number): NoticeVersion {
  return nowMs >= COMMENT_CLEAR_FROM_MS ? 'v2-20270115' : 'v1-20261215';
}

/** 這一版說明寫的是「留言內容會清空」（不是切換前的預告）。 */
export function noticeSaysCleared(version: NoticeVersion): boolean {
  return version === 'v2-20270115';
}
