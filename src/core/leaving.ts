// 「正在離站」標記（顧問 §3.2078）：去 LINE 登入或整頁換頁時，瀏覽器會取消還在下載的程式檔。
// 載入守門要分得出這種取消和真的載入失敗，否則會自己重整、蓋掉使用者要去的頁面。
// 主要訊號是離站前明確呼叫 markLeaving()：iPhone 的 Safari 不發 beforeunload，pagehide 又太晚。
// 這個檔不得 import 任何模組（auth、open-external、守門都引用）。

/** 頁面還在就當作沒離站成功的時間；與守門「重整後留給頁面換掉」的 RELOAD_STALL_MS 相同。 */
export const LEAVING_MS = 10_000;

let timer: ReturnType<typeof setTimeout> | undefined;
let marks = 0;
let waiters: Array<() => void> = [];

/** 離站結束（過期或從快取返回）：清掉標記，叫醒等待的人。 */
function endLeaving(): void {
  clearTimeout(timer);
  timer = undefined;
  const list = waiters;
  waiters = [];
  for (const resolve of list) resolve();
}

/** 確定要離開本頁前呼叫；重複呼叫重新計時。用計時器而不比時鐘：頁面被凍結或時鐘被改都不會永久有效。 */
export function markLeaving(): void {
  marks += 1;
  clearTimeout(timer);
  timer = setTimeout(endLeaving, LEAVING_MS);
}

export function isLeaving(): boolean {
  return timer !== undefined;
}

/** 標記過幾次。先記下、之後比對，就知道「這段期間有沒有開始離站」。 */
export function leavingMarks(): number {
  return marks;
}

/** 等離站結束；沒在離站就立刻完成。頁面真的離開則永遠不會完成（沒關係）。 */
export function leavingEnded(): Promise<void> {
  return isLeaving() ? new Promise((resolve) => { waiters.push(resolve); }) : Promise.resolve();
}

/** 補充訊號：沒經過明確標記的整頁換頁（一般連結、網址列）。重複呼叫不會重複登記。 */
export function watchLeaving(): void {
  addEventListener('beforeunload', markLeaving);
  addEventListener('pagehide', markLeaving);
  addEventListener('pageshow', onPageShow);
}

function onPageShow(event: PageTransitionEvent): void {
  if (event.persisted) endLeaving();
}

export function _resetLeavingForTest(): void {
  waiters = [];
  endLeaving();
}
