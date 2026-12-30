// 測試用：用 jsdom 真的 history（pushState／back／popstate）驗返回鍵行為。
import { act } from '@testing-library/preact';

let seq = 0;
let pendingBacks = 0;

// jsdom 的退回是非同步的、快慢隨機器負載而定：數「叫了 back 還沒收到 popstate」，等它歸零，不靠固定睡眠。
// 本模組要在第一個彈窗登記前載入，這個監聽才排在 overlay-back 之前（它會 stopImmediatePropagation）。
const realBack = history.back.bind(history);
history.back = () => {
  pendingBacks += 1;
  realBack();
};
window.addEventListener('popstate', () => { pendingBacks = Math.max(0, pendingBacks - 1); }, true);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 等到待退的紀錄（含 overlay-back 延後一拍的那次）全部走完。 */
async function settle(): Promise<void> {
  await sleep(10);
  for (let i = 0; pendingBacks > 0; i += 1) {
    if (i > 600) throw new Error('history.back() 沒有收到 popstate');
    await sleep(5);
  }
  await sleep(10);
}

/** 疊出「上一頁 → 目前頁」兩筆紀錄，回傳兩個路徑。 */
export function enterPage(): { prev: string; page: string } {
  seq += 1;
  const prev = `/ob-prev-${seq}`;
  const page = `/ob-page-${seq}`;
  history.pushState({ at: 'prev' }, '', prev);
  history.pushState({ at: 'page' }, '', page);
  return { prev, page };
}

/** 使用者按一次返回鍵。 */
export async function pressBack(): Promise<void> {
  await act(async () => {
    history.back();
    await settle();
  });
  await act(settle);
}

/** 做一件事，再等畫面更新與待退的紀錄跑完。 */
export async function step(run: () => void = () => undefined): Promise<void> {
  // 分兩段：act 結束時畫面才重繪（彈窗此時才登記／解除）。
  await act(async () => {
    run();
  });
  await act(settle);
}
