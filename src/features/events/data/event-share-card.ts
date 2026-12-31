// 活動分享縮圖的圖片編號。每個編號對應 public/assets/og/share/<編號>.jpg，換圖由 public/_worker.js 處理。
// 換新圖一律加新編號：LINE 會記住舊網址的縮圖，舊訊息也還在用舊圖，所以舊檔不可覆蓋、不可刪。
// 由小到大排，就是輪流的順序。
export const SHARE_CARDS: readonly string[] = ['07', '10'];

const LAST_CARD_KEY = 'toosterx:share-card';

/** 從編號最小的開始依序輪流，到最後一張再回第一張（每支手機各自記）。同步完成，讀寫失敗也照樣給編號。 */
export function nextShareCard(): string {
  let last = '';
  try {
    last = localStorage.getItem(LAST_CARD_KEY) || '';
  } catch { /* 無痕模式等讀不到時當第一次 */ }
  // 沒有紀錄或不認得時 indexOf 是 -1，加 1 剛好是第一張。
  const card = SHARE_CARDS[(SHARE_CARDS.indexOf(last) + 1) % SHARE_CARDS.length] || '';
  try {
    localStorage.setItem(LAST_CARD_KEY, card);
  } catch { /* 寫不進去只影響下次輪替 */ }
  return card;
}
