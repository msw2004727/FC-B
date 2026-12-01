// 抽屜「賽事管理」入口線索（站長 11-30 第 6 項）：不為入口另讀 Firestore。
// 賽事頁讀回 cpMine 有主辦／共同主辦、或代表俱樂部有主辦的賽事，或自己剛建立賽事時記下；管理員不看這個。
// 線索只決定抽屜顯示；頁面照樣讀自己能讀的資料，沒有就空狀態（Rules 兜底）。
const PREFIX = 'fcb:cpManage:';

export function hasCpManageHint(uid: string | null | undefined): boolean {
  if (!uid) return false;
  try {
    return localStorage.getItem(PREFIX + uid) === '1';
  } catch {
    return false;
  }
}

export function setCpManageHint(uid: string | null | undefined, on: boolean): void {
  if (!uid) return;
  try {
    if (on) localStorage.setItem(PREFIX + uid, '1');
    else localStorage.removeItem(PREFIX + uid);
  } catch {
    // 無痕或滿了：抽屜就照沒有線索畫，頁面網址仍可進。
  }
}
