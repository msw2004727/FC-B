// 使用次數統計的入口部分：只把事件排進記憶體，計數與送出都在延後載入的 tally-rt.ts。
// - 只存次數，不含會員代號、名稱、活動或俱樂部代號、網址。開關在 runtime-config.json 的 usage。
// - 這裡會包住全站的伺服器動作（報名、取消都經過）：自己的任何錯誤都要吞掉，不得改變原本的結果或錯誤。
// - 不引用任何資料層模組（callables 會引用本檔，引用 auth／viewer 會形成循環引用）。
// - 檔名刻意不用 usage／analytics／track，避免被廣告阻擋工具擋掉。

import { isIosApp } from './android-app';
import { isRouteLoadPending } from './route-load-pending';

/** k＝一般事件（鍵名）；p＝換頁（路由樣板）；r＝伺服器動作有回應；e＝伺服器動作丟錯。 */
export type TallyItem = readonly [kind: 'k' | 'p' | 'r' | 'e', at: number, name: string, sub?: unknown[], info?: unknown[]];

/** 延後檔接手前最多排這麼多筆，滿了就丟新的。 */
const QUEUE_MAX = 200;

/** 事件的去處：先是陣列（排隊），延後檔接手後換成它的收件者；沒有 length，不受筆數限制。 */
export interface TallySink {
  readonly length?: number;
  push(item: TallyItem): unknown;
}
const queue: TallyItem[] = [];
/** null＝已關閉（開關關著、不符合條件或載入失敗），之後不再收。 */
let sink: TallySink | null = queue;
let loading = false;

/** 延後檔正在下載：給 chunk-reload 判斷這次載入失敗是不是統計造成的。 */
export function isTallyLoading(): boolean {
  return loading;
}

function push(...item: TallyItem): void {
  try {
    if (sink && !(sink.length! >= QUEUE_MAX)) sink.push(item);
  } catch {
    /* 統計失敗不影響主流程 */
  }
}

/** 只取列出的欄位；物件與函式只留「有值」，不留內容。讀取丟錯就當沒有。 */
function pick(read: () => unknown, keys: string): unknown[] {
  try {
    const from = sink && read() as Record<string, unknown> | null | undefined;
    return keys.split(' ').map((key) => {
      const value = from?.[key];
      return Object(value) === value || value;
    });
  } catch {
    return [];
  }
}

export function tally(key: string): void {
  push('k', Date.now(), key);
}

/** 換頁。find 回傳符合的路由樣板；丟錯（網址編碼壞掉）就不計。 */
export function tallyPage(find: () => string): void {
  try {
    push('p', Date.now(), find());
  } catch {
    /* 同上 */
  }
}

/**
 * 三個伺服器動作出口共用。run 剛好執行一次；回傳值與丟出的錯誤就是 run 給的那一個。
 * 欄位順序要和 tally-rt.ts 的讀法一致。不保留請求與回應物件（可能含登入權杖或密碼）。
 */
export async function tallyCall<T>(name: string, req: unknown, run: () => Promise<T>): Promise<T> {
  const sub = pick(() => req, 'action op roleChange restrictionUpdate profileUpdates');
  let res: T;
  try {
    res = await run();
  } catch (err) {
    push('e', Date.now(), name, sub, [
      pick(() => err, 'code reason details message'),
      pick(() => (err as { details?: unknown }).details, 'code reason'),
    ]);
    throw err;
  }
  push('r', Date.now(), name, sub, pick(() => res, 'reviewerDemo deduplicated deduped ok success cancelled resumed status waitlisted'));
  return res;
}

/** 直接寫入資料庫的使用者動作：run 剛好執行一次，結果與錯誤原樣；只包真正寫入的那一段。 */
export async function tallyWrite<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    const res = await run();
    tally(`wr_${name}_ok`);
    return res;
  } catch (err) {
    tally(`wr_${name}_err`);
    throw err;
  }
}

let hurry = (): void => undefined;

/** 可能馬上離站（登入會跳去 LINE）：提早下載延後檔，不等待、不延後登入。 */
export function hurryTally(): void {
  try {
    hurry();
  } catch {
    /* 統計失敗不影響登入 */
  }
}

/** 延後檔要用、但放在首頁主程式裡的東西由 main.tsx 傳入；直接引用會把主程式的樣式依賴表也寫進首頁。 */
export interface TallyDeps {
  roleOf: (uid: string) => string | null;
  firstRun: () => boolean;
}

/**
 * 開機只由 main.tsx 呼叫一次（換站遷移之後、頁面 load 之前）。非正式建置或其他網域直接關閉。
 * iPhone App 內完全不計（補充說明沒有寫這一項）：不排隊、不下載延後檔，之前留在手機上的紀錄清掉。
 */
export function startTally(deps: TallyDeps): void {
  const hand = (next: TallySink | null): void => {
    sink = next;
    // boot 已取走排隊的部分；這裡補交「boot 結束到換手之間」進來的。
    if (next) queue.forEach((item) => next.push(item));
    queue.length = 0;
  };
  let started = false;
  const load = (): void => {
    if (started) return;
    // 等路由載完才下載：縮短和換頁載入重疊的時間（chunk-reload 的例外只在沒有路由載入時成立）。
    if (isRouteLoadPending()) {
      setTimeout(load, 500);
      return;
    }
    started = loading = true;
    import('./tally-rt')
      .finally(() => {
        loading = false;
      })
      // 載入守門攔下時會拿到空值：取不到 boot 會丟錯，走下面的關閉。
      .then((rt) => rt.boot(deps, queue))
      .then(hand, () => hand(null));
  };
  const ios = isIosApp();
  if (ios) {
    try {
      localStorage.removeItem('fcb:usage');
      sessionStorage.removeItem('fcb:flow');
    } catch {
      /* 沒有儲存空間 */
    }
  }
  if (ios || !import.meta.env.PROD || !/^(next\.)?toosterx\.com$/.test(location.hostname)) hand(null);
  // load 之後再等一下，不和首屏搶網路（Safari 沒有 requestIdleCallback，統一用固定時間）。
  else {
    hurry = load;
    addEventListener('load', () => setTimeout(load, 1_500));
  }
}
