/**
 * 送出失敗時捲到並聚焦第一個出錯的欄位（站長 11-30 表單重排，顧問施工條件 ③）。
 * 驗證規則與訊息不變（event-form-model.ts `validateEventForm`）；這裡只把「哪個錯誤」對到「哪個欄位」，
 * 錯在收折卡（進階功能、非必要欄位）內時先把卡片展開再聚焦。toast 照舊由呼叫端顯示。
 */
import { PRESET_OVER_LIMIT_MESSAGE, PRESET_TOO_MANY_MESSAGE, TOTAL_OVER_LIMIT_MESSAGE, type EventFormState } from '../../data/event-form-model';

export interface FormErrorTarget {
  selector: string;
  /** 欄位在「進階功能」卡（`<details id="ce-value-section">`）內，聚焦前要先展開。 */
  inAddon: boolean;
  /** 欄位在「非必要欄位」卡（`<details id="ce-optional-section">`）內，聚焦前要先展開。 */
  inOptional?: boolean;
}

type FormFailure = { messageKey: string } | { message: string };

const BY_KEY: Readonly<Record<string, (state: EventFormState) => FormErrorTarget>> = {
  'events.form.error.titleRequired': () => ({ selector: '#ce-title', inAddon: false }),
  'events.form.error.titleTooLong': () => ({ selector: '#ce-title', inAddon: false }),
  'events.form.error.locationRequired': () => ({ selector: '#ce-location', inAddon: false }),
  'events.form.error.dateRequired': () => ({ selector: '#ce-date', inAddon: false }),
  'events.form.error.timeRequired': (state) => ({
    selector: state.startTime.trim() ? '#ce-time-end' : '#ce-time-start',
    inAddon: false,
  }),
  'events.form.error.regOpenIncomplete': (state) => ({
    selector: state.regOpenDate.trim() ? '#ce-reg-open-clock' : '#ce-reg-open-date',
    inAddon: true,
  }),
  'events.form.error.startInPast': () => ({ selector: '#ce-date', inAddon: false }),
  'events.form.error.endBeforeStart': () => ({ selector: '#ce-time-end', inAddon: false }),
  'events.form.error.notesTooLong': () => ({ selector: '#ce-notes', inAddon: false, inOptional: true }),
  'events.form.error.sportRequired': () => ({ selector: '#ce-sport-selected', inAddon: false }),
  'events.form.error.regionRequired': () => ({ selector: 'input[name="ce-region"]', inAddon: false }),
  'events.form.error.maxBelowConfirmed': () => ({ selector: '#ce-max', inAddon: false }),
};

/** 已有人數欄；送出後被伺服器擋下（低於平台已報人數）時也聚焦這裡。 */
export const PRESET_ERROR_TARGET: FormErrorTarget = { selector: '#ce-preset', inAddon: false };

// validateEventForm 直接回傳中文訊息（照 A 原文）的幾條。
const BY_MESSAGE: Readonly<Record<string, (state: EventFormState) => FormErrorTarget>> = {
  '社群連結開啟後，請至少填入 1 個網址': () => ({ selector: '.ce-social-link-input', inAddon: false }),
  '社群連結網址格式不正確，請確認後再送出': () => ({ selector: '.ce-social-link-input', inAddon: false }),
  '早鳥報名積分需介於 10～500 分': () => ({ selector: '#ce-early-bird-enabled', inAddon: true }),
  '早鳥報名需先設定活動開始前的開放報名時間': (state) => ({
    selector: state.regOpenEnabled ? '#ce-reg-rel-days' : '#ce-reg-open-enabled',
    inAddon: true,
  }),
  '早鳥報名需搭配未來的開放報名時間': (state) => ({
    selector: state.regOpenEnabled ? '#ce-reg-open-date' : '#ce-reg-open-enabled',
    inAddon: true,
  }),
  [PRESET_TOO_MANY_MESSAGE]: () => PRESET_ERROR_TARGET,
  [PRESET_OVER_LIMIT_MESSAGE]: () => PRESET_ERROR_TARGET,
  [TOTAL_OVER_LIMIT_MESSAGE]: () => ({ selector: '#ce-max', inAddon: false }),
  '請輸入活動費用': () => ({ selector: '#ce-fee', inAddon: false }),
  '請選擇限定性別': () => ({ selector: '.ce-gender-chip', inAddon: true }),
};

/** 俱樂部限定驗證（use-team-only-picker）失敗時聚焦的欄位。 */
export const TEAM_ONLY_ERROR_TARGET: FormErrorTarget = { selector: '#ce-team-only', inAddon: true };

export function formErrorTarget(failure: FormFailure, state: EventFormState): FormErrorTarget | null {
  const resolve = 'messageKey' in failure ? BY_KEY[failure.messageKey] : BY_MESSAGE[failure.message];
  return resolve ? resolve(state) : null;
}

/** 展開所在的收折卡（需要時）→ 捲到欄位中間 → 聚焦。找不到欄位回 false。 */
export function focusFormError(root: ParentNode | null, target: FormErrorTarget | null): boolean {
  if (!root || !target) return false;
  const cardId = target.inAddon ? 'ce-value-section' : target.inOptional ? 'ce-optional-section' : null;
  if (cardId) {
    const details = root.querySelector<HTMLDetailsElement>(`details#${cardId}`);
    if (details && !details.open) details.open = true;
  }
  const el = root.querySelector<HTMLElement>(target.selector);
  if (!el) return false;
  if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' });
  el.focus({ preventScroll: true });
  return true;
}
