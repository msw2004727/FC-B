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

/** 登入流程最多擋這麼久。登入有幾步沒有逾時（下載 LIFF、讀個人資料），到期就讓更新繼續，不能永久擋住。 */
export const SIGN_IN_HOLD_MS = 30_000;
let signIn: ReturnType<typeof setTimeout> | undefined;

/**
 * 登入進行中：從按下登入到導向 LINE 之間約有一秒，也不能被自動更新的重整打斷（顧問 §3.2080 第七點）。
 * 回傳的函式結束這次；同一時間只有一次登入，重新開始時舊的失效。
 * 自動更新會延後。載入守門照常處理登入途中的程式檔載入失敗，只是檔案都回來後等登入結束才重載（isSigningIn）。
 */
export function holdForSignIn(): () => void {
  clearTimeout(signIn);
  const mine = setTimeout(() => { signIn = undefined; }, SIGN_IN_HOLD_MS);
  signIn = mine;
  return () => {
    if (signIn !== mine) return;
    clearTimeout(mine);
    signIn = undefined;
  };
}

/** 登入正在進行（最長 SIGN_IN_HOLD_MS）。 */
export function isSigningIn(): boolean {
  return signIn !== undefined;
}

/** iOS App 登入最多擋這麼久，與登入票的效期相同。 */
export const APP_SIGN_IN_HOLD_MS = 6 * 60 * 1000;
let appSignIn: { startedAt: number } | undefined;

/**
 * iOS App 登入進行中（去 LINE 再回來）。和 signIn 分開記，任一方放開不影響另一方；回傳的函式只放開這一次。
 * 只有這一項比時刻：去 LINE 時網頁會暫停，計時器不準。現在早於開始（時鐘被往回調）也算到期，不會永久擋住。
 */
export function holdForAppSignIn(): () => void {
  const mine = { startedAt: Date.now() };
  appSignIn = mine;
  return () => {
    if (appSignIn === mine) appSignIn = undefined;
  };
}

function appSignInHeld(): boolean {
  if (!appSignIn) return false;
  const age = Date.now() - appSignIn.startedAt;
  if (age >= 0 && age < APP_SIGN_IN_HOLD_MS) return true;
  appSignIn = undefined;
  return false;
}

/** 自動更新的重整要不要先等等：正在離站或登入進行中。只能延後，都會自己到期。 */
export function mustDeferReload(): boolean {
  return isLeaving() || signIn !== undefined || appSignInHeld();
}

export function _resetLeavingForTest(): void {
  clearTimeout(signIn);
  signIn = undefined;
  appSignIn = undefined;
  waiters = [];
  endLeaving();
}
