/**
 * 站長 11-30 早鳥鎖定（退修 1／2，Opus 審 P2）：套用範本不能把早鳥打開，新增與編輯都一樣。
 * 規則：早鳥 ＝ 目前表單值 && 範本值（範本沒給就用目前值）——範本只能把早鳥關掉，不能打開。
 * 積分一律保留目前表單值（積分欄已鎖定，不帶入範本積分）；早鳥關閉時送出的 earlyBirdCost 固定為 0，送出形狀不變。
 * 只在畫面層處理範本帶入的 patch，不改範本資料格式（event-templates.ts）。
 */
import type { EventFormState } from '../../data/event-form-model';

export function templatePatchWithEarlyBirdLock(
  patch: Partial<EventFormState>,
  current: Pick<EventFormState, 'earlyBirdEnabled' | 'earlyBirdCost'>,
): Partial<EventFormState> {
  return {
    ...patch,
    earlyBirdEnabled: current.earlyBirdEnabled && (patch.earlyBirdEnabled ?? current.earlyBirdEnabled),
    earlyBirdCost: current.earlyBirdCost,
  };
}
