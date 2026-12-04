// 危險確認框：框、訊息、「取消」照全站的 appConfirm；只在框開著的那段時間在 <html> 掛 class，
// 讓 competitions.css 把「確定」畫成紅框。不改確認流程、不替呼叫端改預設焦點；
// 開著期間 Tab 只在確認框按鈕間循環、關掉後焦點還給打開前的元素（審查 P3 R2-3）。
// 計數記在 <html> 的屬性上，不用模組變數：清單頁不能匯入這支檔，要在自己檔內抄同樣幾行，
// 兩份共用同一個計數才不會互相提早拿掉 class。class 名稱與屬性名稱兩邊要一致。
// ASSUMPTION: appConfirm 的每一條關閉路徑（確定、取消、Esc、返回鍵、測試重設）都會 resolve，
// 所以 finally 一定會跑；try…finally 是防未來多出 reject 的路徑。

import { appConfirm, type AppConfirmOptions } from '@/ui/AppConfirm';

export const DANGER_CONFIRM_CLASS = 'cp-danger-confirm';
/** 現在有幾個危險確認還沒關。 */
export const DANGER_CONFIRM_COUNT_ATTR = 'data-cp-danger-confirm';

function openCount(root: HTMLElement): number {
  const n = Number.parseInt(root.getAttribute(DANGER_CONFIRM_COUNT_ATTR) ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export async function dangerConfirm(message: string, options?: AppConfirmOptions): Promise<boolean> {
  const root = document.documentElement;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // 開著期間 Tab／Shift+Tab 只在確認框按鈕間循環；沒有這層會跳到後面的預覽彈窗而回不來（審查 P3 R2-3）。
  function onKeyDown(event: KeyboardEvent): void {
    // 同時排隊兩個危險確認時，兩份監聽都在：先處理的那份已移過焦點，後面的不要再移一次。
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const modal = document.getElementById('app-confirm-modal');
    if (!modal) return;
    const buttons = Array.from(modal.querySelectorAll<HTMLButtonElement>('button')).filter((btn) => !btn.disabled);
    if (buttons.length === 0) return;
    event.preventDefault();
    const current = document.activeElement;
    const idx = current instanceof HTMLButtonElement ? buttons.indexOf(current) : -1;
    let next: HTMLButtonElement;
    if (idx < 0) {
      next = event.shiftKey ? buttons[buttons.length - 1]! : buttons[0]!;
    } else if (event.shiftKey) {
      next = buttons[(idx - 1 + buttons.length) % buttons.length]!;
    } else {
      next = buttons[(idx + 1) % buttons.length]!;
    }
    next.focus({ preventScroll: true });
  }
  // 呼叫 appConfirm 之前就掛上，框第一次畫出來就是危險長相。
  root.setAttribute(DANGER_CONFIRM_COUNT_ATTR, String(openCount(root) + 1));
  root.classList.add(DANGER_CONFIRM_CLASS);
  document.addEventListener('keydown', onKeyDown, true);
  try {
    return await appConfirm(message, options);
  } finally {
    document.removeEventListener('keydown', onKeyDown, true);
    // 關掉後焦點還給打開前的元素（若還在 DOM 裡）。排隊中的下一個確認框已經畫出來時不還，
    // 免得把焦點從新框搶回後面（Opus 終審 P3-2）。
    if (opener && opener.isConnected && !document.getElementById('app-confirm-modal')) {
      opener.focus({ preventScroll: true });
    }
    const left = openCount(root) - 1;
    if (left > 0) {
      root.setAttribute(DANGER_CONFIRM_COUNT_ATTR, String(left));
    } else {
      root.removeAttribute(DANGER_CONFIRM_COUNT_ATTR);
      root.classList.remove(DANGER_CONFIRM_CLASS);
    }
  }
}
