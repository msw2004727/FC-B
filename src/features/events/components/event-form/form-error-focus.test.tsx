/**
 * 送出失敗聚焦（站長 11-30 表單重排）：每一種驗證錯誤都要對到畫面上真的存在的欄位，
 * 錯在收折卡（進階功能、非必要欄位）內時會先展開卡片；用正式 validateEventForm 產生錯誤、正式 EventFormFields 畫出欄位。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import { EventFormFields } from './EventFormFields';
import { focusFormError, formErrorTarget, TEAM_ONLY_ERROR_TARGET } from './form-error-focus';
import { createDefaultFormState, validateEventForm, type EventFormState } from '../../data/event-form-model';

const NOW = new Date('2030-01-01T10:00:00+08:00');
const noop = (): void => undefined;

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
});

afterEach(() => {
  cleanup();
});

function validState(patch: Partial<EventFormState> = {}): EventFormState {
  return {
    ...createDefaultFormState(),
    title: '週六足球',
    location: '大安森林公園',
    dateVal: '2030-01-10',
    startTime: '14:00',
    endTime: '16:00',
    sportTag: 'football',
    region: '北部',
    ...patch,
  };
}

function renderWith(state: EventFormState, multiDates?: string[]): void {
  render(
    <EventFormFields
      mode="create"
      state={state}
      onPatch={vi.fn()}
      titleLimit={16}
      canToggleRegion
      cover={{ previewUrl: '', onPickFile: noop }}
      location={{
        statusText: '', statusState: 'empty', buttonText: '設定地圖座標', buttonDisabled: false, buttonLooksDisabled: false,
        summary: '', showClear: false, onOpenPicker: noop, onClear: noop,
      }}
      delegates={{
        chips: [], canManage: true, query: '', results: [], dropdownOpen: false, dropdownStatus: '',
        placeholder: '', inputDisabled: false, onQuery: noop, onFocus: noop, onPick: noop, onRemove: noop,
      }}
      addons={{ state, onPatch: vi.fn(), guardAddon: () => true, onReservedClick: noop, teamPicker: null, teamOnlyToggleDisabled: false }}
      multiDate={multiDates
        ? { dates: multiDates, isMultiDate: true, countText: '', onRemove: noop }
        : { dates: [], isMultiDate: false, countText: '', onRemove: noop }}
    />,
  );
}

const CASES: ReadonlyArray<{
  name: string;
  state: EventFormState;
  dates?: string[];
  error: string;
  focus: string;
  inAddon: boolean;
  inOptional?: boolean;
}> = [
  { name: '社群連結空白', state: validState({ socialLinksEnabled: true, socialLinkInputs: [''] }), error: '社群連結開啟後，請至少填入 1 個網址', focus: '.ce-social-link-input', inAddon: false },
  { name: '社群連結格式錯', state: validState({ socialLinksEnabled: true, socialLinkInputs: ['ftp://example.com'] }), error: '社群連結網址格式不正確，請確認後再送出', focus: '.ce-social-link-input', inAddon: false },
  { name: '早鳥積分超出範圍', state: validState({ earlyBirdEnabled: true, earlyBirdCost: '9' }), error: '早鳥報名積分需介於 10～500 分', focus: '#ce-early-bird-enabled', inAddon: true },
  { name: '名稱空白', state: validState({ title: '' }), error: 'events.form.error.titleRequired', focus: '#ce-title', inAddon: false },
  { name: '名稱太長', state: validState({ title: '一二三四五六七八九十一二三四五六七' }), error: 'events.form.error.titleTooLong', focus: '#ce-title', inAddon: false },
  { name: '地點空白', state: validState({ location: '' }), error: 'events.form.error.locationRequired', focus: '#ce-location', inAddon: false },
  { name: '日期空白', state: validState({ dateVal: '' }), error: 'events.form.error.dateRequired', focus: '#ce-date', inAddon: false },
  { name: '開始時間空白', state: validState({ startTime: '' }), error: 'events.form.error.timeRequired', focus: '#ce-time-start', inAddon: false },
  { name: '結束時間空白', state: validState({ endTime: '' }), error: 'events.form.error.timeRequired', focus: '#ce-time-end', inAddon: false },
  { name: '開放報名沒填日期', state: validState({ regOpenEnabled: true }), error: 'events.form.error.regOpenIncomplete', focus: '#ce-reg-open-date', inAddon: true },
  { name: '開放報名沒填時間', state: validState({ regOpenEnabled: true, regOpenDate: '2030-01-05' }), error: 'events.form.error.regOpenIncomplete', focus: '#ce-reg-open-clock', inAddon: true },
  { name: '早鳥開著但開放報名關著', state: validState({ earlyBirdEnabled: true, earlyBirdCost: '30' }), error: '早鳥報名需搭配未來的開放報名時間', focus: '#ce-reg-open-enabled', inAddon: true },
  { name: '早鳥開著但開放報名已過', state: validState({ earlyBirdEnabled: true, earlyBirdCost: '30', regOpenEnabled: true, regOpenDate: '2029-12-01', regOpenClock: '10:00' }), error: '早鳥報名需搭配未來的開放報名時間', focus: '#ce-reg-open-date', inAddon: true },
  { name: '多日期早鳥沒設提前時間', state: validState({ earlyBirdEnabled: true, earlyBirdCost: '30', regOpenEnabled: true }), dates: ['2030-01-10', '2030-01-17'], error: '早鳥報名需先設定活動開始前的開放報名時間', focus: '#ce-reg-rel-days', inAddon: true },
  { name: '費用 0', state: validState({ feeEnabled: true, fee: '0' }), error: '請輸入活動費用', focus: '#ce-fee', inAddon: false },
  { name: '開始時間已過', state: validState({ dateVal: '2029-12-01' }), error: 'events.form.error.startInPast', focus: '#ce-date', inAddon: false },
  { name: '結束早於開始', state: validState({ endTime: '13:00' }), error: 'events.form.error.endBeforeStart', focus: '#ce-time-end', inAddon: false },
  { name: '注意事項太長', state: validState({ notes: 'a'.repeat(501) }), error: 'events.form.error.notesTooLong', focus: '#ce-notes', inAddon: false, inOptional: true },
  { name: '沒選運動', state: validState({ sportTag: '' }), error: 'events.form.error.sportRequired', focus: '#ce-sport-selected', inAddon: false },
  { name: '性別限定沒選性別', state: validState({ genderRestrictionEnabled: true, allowedGender: '' }), error: '請選擇限定性別', focus: '.ce-gender-chip', inAddon: true },
  { name: '沒選地區', state: validState({ regionEnabled: true, region: '' }), error: 'events.form.error.regionRequired', focus: 'input[name="ce-region"]', inAddon: false },
];

describe('送出失敗聚焦：每種驗證錯誤都捲到並聚焦對應欄位', () => {
  it.each(CASES)('$name', ({ state, dates, error, focus, inAddon, inOptional }) => {
    const result = validateEventForm(state, NOW, dates ? { dates } : undefined);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect('message' in result ? result.message : result.messageKey).toBe(error);

    const target = formErrorTarget(result, state);
    expect(target).toEqual({ selector: focus, inAddon, inOptional });

    renderWith(state, dates);
    const details = document.getElementById('ce-value-section') as HTMLDetailsElement;
    const optional = document.getElementById('ce-optional-section') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(optional.open).toBe(false);
    const scrollIntoView = vi.fn();
    const el = document.querySelector<HTMLElement>(focus);
    expect(el, focus).not.toBeNull();
    Object.defineProperty(el!, 'scrollIntoView', { configurable: true, value: scrollIntoView });

    expect(focusFormError(document, target)).toBe(true);
    expect(details.open).toBe(inAddon);
    expect(optional.open).toBe(inOptional === true);
    expect(document.activeElement).toBe(el);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
  });

  it('人數低於已正取（編輯檢查）聚焦預計開放名額；俱樂部限定驗證失敗展開進階卡聚焦開關', () => {
    renderWith(validState());
    const maxTarget = formErrorTarget({ messageKey: 'events.form.error.maxBelowConfirmed' }, validState());
    expect(focusFormError(document, maxTarget)).toBe(true);
    expect(document.activeElement).toBe(document.getElementById('ce-max'));
    expect((document.getElementById('ce-value-section') as HTMLDetailsElement).open).toBe(false);

    expect(focusFormError(document, TEAM_ONLY_ERROR_TARGET)).toBe(true);
    expect((document.getElementById('ce-value-section') as HTMLDetailsElement).open).toBe(true);
    expect(document.activeElement).toBe(document.getElementById('ce-team-only'));
  });

  it('不認得的錯誤不動焦點、不展開；沒有 root 也不丟錯', () => {
    renderWith(validState());
    expect(formErrorTarget({ message: '別的錯誤' }, validState())).toBeNull();
    expect(formErrorTarget({ messageKey: 'events.form.error.unknown' }, validState())).toBeNull();
    expect(focusFormError(document, null)).toBe(false);
    expect(focusFormError(null, { selector: '#ce-title', inAddon: true })).toBe(false);
    expect((document.getElementById('ce-value-section') as HTMLDetailsElement).open).toBe(false);
  });
});
