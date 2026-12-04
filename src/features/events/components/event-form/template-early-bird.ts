/**
 * 站長 11-30 早鳥鎖定（退修 1／2／3，Opus 審 P2、顧問 §3.1018）：套用範本完全不動早鳥，新增與編輯都一樣。
 * 規則：earlyBirdEnabled 與 earlyBirdCost 一律用目前表單值——範本不能打開早鳥；也不能關掉既有活動的早鳥
 * （取代退修 2「範本可以關掉」：進階卡預設收合看不到、關掉後又因鎖定打不開，早鳥牽涉扣積分，不該被看不見的動作永久關掉）。
 * 新增模式初始為關，結果仍是關；早鳥關閉時送出的 earlyBirdCost 固定為 0，送出形狀不變。
 * 只在畫面層處理範本帶入的 patch，不改範本資料格式（event-templates.ts）。
 */
import type { EventFormState } from '../../data/event-form-model';

export function templatePatchWithEarlyBirdLock(
  patch: Partial<EventFormState>,
  current: Pick<EventFormState, 'earlyBirdEnabled' | 'earlyBirdCost'>,
): Partial<EventFormState> {
  return {
    ...patch,
    earlyBirdEnabled: current.earlyBirdEnabled,
    earlyBirdCost: current.earlyBirdCost,
  };
}
