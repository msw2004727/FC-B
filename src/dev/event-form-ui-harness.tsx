// 建立活動表單重排（站長 11-30 定案案 B）截圖 harness：正式表單元件＋假資料，不連 Firebase、不登入。
// 外殼照 EventFormModal 的 DOM（同 id／class）；EventFormModal 本身的 hook 會查 Firestore，所以不直接掛。
// 「送出」鈕用正式的 validateEventForm＋form-error-focus，驗證失敗時捲到並聚焦錯誤欄位（錯在進階卡會自動展開）。
// ?theme=light|dark；?mode=create|edit；?tpl=1 有範本（「週三夜踢」是早鳥開 50 分的範本，點了用正式 templateToFormPatch＋templatePatchWithEarlyBirdLock 套用）；?preset=reqErr|addonErr|ebOff|friendly（編輯舊「友誼」類型）；畫完設 window.__CPS_READY。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.event-form-ui.config.ts --port <空埠> → /dev-harness/event-form-ui.html
import { render } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { initLocale } from '@/i18n/i18n';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-body-state.css';
import '../styles/legacy-input-zoom.css';
import '../styles/legacy-line-height.css';
import '@/features/events/legacy/activity.css';
import '@/styles/legacy/edu-info-btn.css';
import { EventFormFields } from '@/features/events/components/event-form/EventFormFields';
import { useMultiDate } from '@/features/events/components/event-form/use-multi-date';
import { focusFormError, formErrorTarget } from '@/features/events/components/event-form/form-error-focus';
import { templatePatchWithEarlyBirdLock } from '@/features/events/components/event-form/template-early-bird';
import { createDefaultFormState, validateEventForm, type EventFormState } from '@/features/events/data/event-form-model';
import { templateToFormPatch, type EventTemplateDoc } from '@/features/events/data/event-templates';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const mode = params.get('mode') === 'edit' ? 'edit' : 'create';
const preset = params.get('preset') ?? '';
const withTemplates = params.get('tpl') === '1';
const noop = (): void => undefined;
const EARLY_BIRD_TEMPLATE = {
  id: 't1', _docId: 't1', name: '週三夜踢', title: '週三夜踢', type: 'play', location: '台中市三村公園', fee: 0, max: 18,
  minAge: 0, notes: '', sportTag: 'football', genderRestrictionEnabled: false, allowedGender: '', privateEvent: false,
  socialLinksEnabled: false, socialLinks: [], earlyBirdEnabled: true, earlyBirdCost: 50, regionEnabled: true,
  region: '中部', cities: ['台中市'], ownerUid: 'u', ownerName: 'u', createdAt: null, updatedAt: null,
} as unknown as EventTemplateDoc;

function initialState(): EventFormState {
  const base = createDefaultFormState();
  if (preset === 'reqErr') {
    // 名稱、運動已填，地點空白 → 送出時聚焦地點。
    return { ...base, title: '週三晚上踢球', sportTag: 'football' };
  }
  if (preset === 'addonErr') {
    // 必填都填好，開放報名時間開著但沒填日期 → 送出時自動展開進階卡並聚焦開放日期。
    return {
      ...base, title: '週三晚上踢球', sportTag: 'football', location: '台中市三村公園',
      dateVal: '2030-12-11', startTime: '19:00', endTime: '21:00', regOpenEnabled: true,
    };
  }
  if (mode !== 'edit') return base;
  return {
    ...base,
    eventId: 'e1',
    title: '週三晚7-9三村公園踢球團',
    location: '台中市三村公園',
    dateVal: '2026-12-09',
    startTime: '19:00',
    endTime: '21:00',
    sportTag: 'football',
    regOpenEnabled: true,
    regOpenDate: '2026-12-02',
    regOpenClock: '20:00',
    ageLimitEnabled: true,
    minAge: '12',
    type: preset === 'friendly' ? 'friendly' : base.type,
    earlyBirdEnabled: preset !== 'ebOff',
    earlyBirdCost: '30',
    feeEnabled: true,
    fee: '150',
  };
}

function Page(): preact.JSX.Element {
  const [state, setState] = useState<EventFormState>(initialState);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [toastText, setToastText] = useState('');
  const onPatch = (value: Partial<EventFormState>): void => setState(prev => ({ ...prev, ...value }));
  const multiDate = useMultiDate({ mode, dateVal: state.dateVal, onDateValChange: value => onPatch({ dateVal: value }) });
  const onSubmit = (): void => {
    const result = validateEventForm(state, new Date('2030-12-01T10:00:00+08:00'),
      multiDate.view.isMultiDate ? { dates: multiDate.dates } : {});
    if (result.ok) {
      setToastText('OK');
      return;
    }
    setToastText('message' in result ? result.message : result.messageKey);
    focusFormError(panelRef.current, formErrorTarget(result, state));
  };
  return (
    <div class="legacy-ui create-event-modal-open">
      <div id="modal-overlay" class="modal-overlay open" />
      <div
        class="modal create-event-modal-v2-shell ce-v2-enabled open"
        id="create-event-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ce-modal-title"
        ref={panelRef}
      >
        <div class="modal-header">
          <h3 id="ce-modal-title">{mode === 'edit' ? '編輯活動' : '新增活動'}</h3>
          <button type="button" class="modal-close">✕</button>
        </div>
        <div class="modal-body ce-modal-body-v2">
          <EventFormFields
            mode={mode}
            state={state}
            onPatch={onPatch}
            titleLimit={16}
            canToggleRegion={false}
            cover={{ previewUrl: '', onPickFile: noop }}
            delegates={{
              chips: [], canManage: true, query: '', results: [], dropdownOpen: false, dropdownStatus: '',
              placeholder: '搜尋用戶...', inputDisabled: false,
              onQuery: noop, onFocus: noop, onPick: noop, onRemove: noop,
            }}
            addons={{
              state,
              onPatch,
              guardAddon: () => true,
              onReservedClick: noop,
              teamPicker: null,
              teamOnlyToggleDisabled: false,
            }}
            location={{
              statusText: 'GPS功能未開啟', statusState: 'disabled', buttonText: '設定地圖座標',
              buttonDisabled: true, buttonLooksDisabled: true, summary: '', showClear: false,
              onOpenPicker: noop, onClear: noop,
            }}
            multiDate={multiDate.view}
            onApplyDates={multiDate.apply}
            templates={{
              templates: withTemplates ? [{ id: 't1', name: '週三夜踢' }, { id: 't2', name: '假日友誼賽' }] : [],
              loading: false,
              onLoad: (id) => {
                if (id !== 't1') return;
                const result = templateToFormPatch(EARLY_BIRD_TEMPLATE, true);
                onPatch(templatePatchWithEarlyBirdLock(result.patch, state));
              },
              onDelete: noop, saveName: '', onSaveNameChange: noop, onSave: noop,
            }}
          />
        </div>
        <div class="modal-actions">
          <button type="button" class="outline-btn">取消</button>
          <button type="button" class="primary-btn" id="ce-submit-btn" onClick={onSubmit}>
            {mode === 'edit' ? '儲存修改' : '建立活動'}
          </button>
        </div>
      </div>
      <div id="harness-toast" data-text={toastText} hidden />
    </div>
  );
}

void (async () => {
  await initLocale();
  render(<Page />, document.getElementById('app') as HTMLElement);
  await new Promise((r) => setTimeout(r, 300));
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
})();
