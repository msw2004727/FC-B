/**
 * 站長 11-30 早鳥鎖定（退修 1，Opus 審 P2）：新增活動套用範本時，不能透過範本把早鳥打開。
 * 只在畫面層處理範本帶入的 patch，不改範本資料格式（event-templates.ts）。
 * 範本積分也不帶入，保留表單目前值；早鳥關閉時送出的 earlyBirdCost 固定為 0，送出形狀不變。
 * 編輯模式照舊（舊活動已開著的只能關閉）。
 */
import type { EventFormState } from '../../data/event-form-model';

export function templatePatchForMode(
  patch: Partial<EventFormState>,
  mode: 'create' | 'edit',
): Partial<EventFormState> {
  if (mode !== 'create') return patch;
  const { earlyBirdCost: _templateCost, ...rest } = patch;
  return { ...rest, earlyBirdEnabled: false };
}
