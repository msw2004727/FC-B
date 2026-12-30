/**
 * 建立／編輯活動表單的各列（T-013 UI 第 5 批）。
 * 行為與 DOM 照 A `pages/activity.html#282-673` 與各 JS；純顯示元件：
 * 所有值與變更從 props 進出，只有 UI 狀態（說明視窗、地區晃動、運動下拉、搜尋字串）在內部。
 */
import type { JSX } from 'preact';
import { SportTagPicker } from './SportTagPicker';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isIosApp } from '@/core/android-app';
import { useLegacyT } from '@/i18n/i18n';
import { heldFieldAttrs, warmTextCheck, type HeldField } from '@/features/text-check/gate';
import { UserTag } from '@/ui/UserTag';
import type { UserRole } from '@/ui/Avatar';
import type { EventType } from '../../data/event-create';
import {
  REGION_KEYS,
  REGION_MAP,
  LEGACY_FRIENDLY_TYPE_OPTION,
  defaultReleaseHours,
  formCapacity,
  formStartMs,
  getReleaseHoursNote,
  parseMinAge,
  resolveTeamReservationReleaseHours,
  roleLabelOf,
  type EventFormState,
} from '../../data/event-form-model';
import { PRESET_COUNT_LIMIT } from '../../data/visibility';
import { TEAM_RESERVATION_RELEASE_HOURS } from '../../data/team-reservation-release';
import { DEFAULT_LATE_CANCEL_HOURS, normalizeLateCancelHours } from '../../data/late-cancel';
import type { CoverUploadView, DelegatePickerView, LocationControlView } from './form-types';
import type { CeInfoKey } from './ce-info';
import { CeInfoDialog } from './CeInfoDialog';
import { IntensityIcon } from './IntensityIcon';
import { EventTypeIcon } from './EventTypeIcon';
import { PAY_ICON_MAIN, PAY_METHODS } from './pay-teaser-icons';
import { useEventFormT } from './form-i18n';
import { VISIBLE_ACTIVITY_CATEGORIES, type IntensityChoice } from '../../data/activity-categories';
import './intensity-field.css';
import './event-form-layout.css';
import { EventFormAddons, type EventFormAddonsProps } from './EventFormAddons';
import { EventFormOpenCards } from './EventFormOpenCards';
import { shortenLocation } from '../../data/event-form-autofill';
import type { EventTemplatesView } from './use-event-templates';
import type { MultiDateView } from './use-multi-date';
import { EventDatePickerSheet, localTodayIso } from './EventDatePickerSheet';
import { FRIENDS_ENABLED } from '@/core/hidden-features';
import { FriendMark } from '@/ui/FriendMark';

/** 預覽 ① 的選項順序：預設 2 小時排第一，「不設定」第二。 */
const LATE_CANCEL_OPTION_ORDER = [2, 0, 3, 6, 12, 24, 48] as const;

export interface EventFormFieldsProps {
  mode: 'create' | 'edit';
  state: EventFormState;
  onPatch(patch: Partial<EventFormState>): void;
  /** 公開文字送出前檢查擋下的欄位。 */
  heldText?: HeldField | null;
  titleLimit: number;
  canToggleRegion: boolean;
  /** 課程連動活動的名額由課程管理，不顯示已有人數。 */
  hidePreset?: boolean;
  /** 編輯時：這場活動的團隊預留釋出時數「沒改過」會是多少（只用來算非必要欄位設了幾項）。 */
  releaseHoursBaseline?: number;
  cover: CoverUploadView;
  location: LocationControlView;
  delegates: DelegatePickerView;
  /** 站長 11-30：開放報名時間、年齡限制改放進階功能卡，所以進階功能區一定要有。 */
  addons: Omit<EventFormAddonsProps, 'onInfo' | 'regOpenRow' | 'ageRow' | 'setCount'>;
  multiDate?: MultiDateView;
  templates?: EventTemplatesView;
  /** 新建且本機有上次開團紀錄時才給（站長 12-30「沿用上次」）。 */
  lastEvent?: { location: string; onApply(): void };
  /** 日期面板按 ✓ 套用（建立模式：整組日期，1 天＝單日、2 天以上＝多日期）。未給時（編輯）直接寫 dateVal。 */
  onApplyDates?(dates: readonly string[]): void;
}

/** YYYY-MM-DD → M/D（多日期膠囊與日期欄共用）。 */
function shortDateLabel(date: string): string {
  const parts = date.split('-');
  return parts.length === 3
    ? `${Number.parseInt(parts[1] ?? '', 10)}/${Number.parseInt(parts[2] ?? '', 10)}`
    : date;
}

/** A `_userTag(name, role)` 的 role class 只認內建角色；未知值退回 user（避免渲染錯誤角色樣式）。 */
function toUserRole(raw: string): UserRole {
  switch (raw) {
    case 'coach':
    case 'captain':
    case 'team_leader':
    case 'venue_owner':
    case 'admin':
    case 'super_admin':
      return raw;
    default:
      return 'user';
  }
}

const CITY_CHECKED_STYLE: JSX.CSSProperties = {
  display: 'inline-flex',
  flexDirection: 'row',
  alignItems: 'center',
  gap: '.25rem',
  fontSize: '.78rem',
  cursor: 'pointer',
  padding: '.25rem .5rem',
  borderRadius: '6px',
  border: '1px solid rgba(139,92,246,.4)',
  background: 'rgba(139,92,246,.1)',
  whiteSpace: 'nowrap',
};

const CITY_UNCHECKED_STYLE: JSX.CSSProperties = {
  display: 'inline-flex',
  flexDirection: 'row',
  alignItems: 'center',
  gap: '.25rem',
  fontSize: '.78rem',
  cursor: 'pointer',
  padding: '.25rem .5rem',
  borderRadius: '6px',
  border: '1px solid var(--border)',
  background: 'transparent',
  whiteSpace: 'nowrap',
};

const INTENSITY_OPTIONS: readonly { key: IntensityChoice; label: string }[] = [{ key: '', label: '一般' }, ...VISIBLE_ACTIVITY_CATEGORIES];

const SMALL_CHECK_STYLE: JSX.CSSProperties = {
  margin: 0,
  flexShrink: 0,
  width: '14px',
  height: '14px',
};

export function EventFormFields(props: EventFormFieldsProps): JSX.Element {
  const { state, onPatch, titleLimit, canToggleRegion, cover, location, delegates } = props;
  const lt = useLegacyT();
  const ft = useEventFormT();

  const [presetInfoOpen, setPresetInfoOpen] = useState(false);
  const [activeInfoKey, setActiveInfoKey] = useState<CeInfoKey | null>(null);
  const [cityShakeCount, setCityShakeCount] = useState(0);
  // 站長 11-30 案 B：縣市收成一列「已選 N 個縣市」，點了才展開。
  const [citiesOpen, setCitiesOpen] = useState(false);
  // 站長 12-30：活動分類收成一行，點「更改」才展開選項，選完收回。
  const [intensityOpen, setIntensityOpen] = useState(false);
  const intensityToggleRef = useRef<HTMLButtonElement | null>(null);
  const [locationFocused, setLocationFocused] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [payInfoOpen, setPayInfoOpen] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  // 站長 11-30：案 B 但每個必填欄位旁的紅色「*必填」小字保留。
  const reqMark = (text: string): JSX.Element => <>{' '}<span class="required">{text}</span></>;

  const citiesRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleCloseInfo = useCallback(() => {
    setActiveInfoKey(null);
  }, []);
  const handleClosePayInfo = useCallback(() => {
    setPayInfoOpen(false);
  }, []);

  // 照 A bindRegionToggle：非管理員不顯示 toggle，地區一律視為開啟。
  const effectiveRegionEnabled = canToggleRegion ? state.regionEnabled : true;

  // 照 A _updateCityCheckboxes：取消最後一個縣市時對容器晃動（reset animation 再重播）。
  useEffect(() => {
    if (cityShakeCount === 0) return;
    const el = citiesRef.current;
    if (!el) return;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = 'region-shake .4s ease';
  }, [cityShakeCount]);

  // 照 A image-upload.js `_initImageUpload`：用原生 change 事件讀取檔案（compat 下 onChange 綁 input）。
  useEffect(() => {
    const input = fileInputRef.current;
    if (!input) return;
    const handler = (): void => {
      const file = input.files?.[0];
      if (file) cover.onPickFile(file);
      // 清空 value 讓同一檔可再選（照 A）。
      input.value = '';
    };
    input.addEventListener('change', handler);
    return () => {
      input.removeEventListener('change', handler);
    };
  }, [cover]);

  function handleRegionSelect(nextRegion: string): void {
    const defaultCities = REGION_MAP[nextRegion] ? [...REGION_MAP[nextRegion]!] : [];
    onPatch({ region: nextRegion, cities: defaultCities });
  }

  function handleCityToggle(city: string, checked: boolean): void {
    if (checked) {
      if (state.cities.includes(city)) return;
      onPatch({ cities: [...state.cities, city] });
      return;
    }
    // 照 A：至少保留一個勾選（取消最後一個時晃動提示）。
    if (state.cities.length <= 1) {
      setCityShakeCount((n) => n + 1);
      return;
    }
    onPatch({ cities: state.cities.filter((c) => c !== city) });
  }

  const selectedRegionCities = useMemo(() => {
    if (!effectiveRegionEnabled || !state.region) return [];
    return REGION_MAP[state.region] ? [...REGION_MAP[state.region]!] : [];
  }, [effectiveRegionEnabled, state.region]);

  // 照 A _updateCreateTimeSummary（單日期模式）。
  const dateLabel = state.dateVal ? state.dateVal.replace(/-/g, '/') : '';
  const datePrefix = dateLabel ? `${dateLabel} ` : '';
  // 站長 12-01：日期、開始、結束都選好才顯示「已選時間」條（多日期模式 dateVal 為空，改看已加入的日期）。
  const timeComplete = Boolean(state.startTime && state.endTime
    && (state.dateVal || (props.mode === 'create' && props.multiDate?.isMultiDate === true)));
  const timeSummaryText = lt(
    '已選時間：{prefix}{start} ～ {end}',
    '已選時間：{prefix}{start} ～ {end}',
    { prefix: datePrefix, start: state.startTime, end: state.endTime },
  );

  let regOpenSummaryText: string;
  if (!state.regOpenEnabled) {
    regOpenSummaryText = lt('報名開放：建立後立即開放報名');
  } else if (props.mode === 'create' && props.multiDate?.isMultiDate === true) {
    // 照 A _updateCreateTimeSummary 多日期分支：「每場活動開始前 N 日 M 小時 開放」（PM 補：原交件少這一支）。
    const days = Number(state.regRelDays || 0);
    const hours = Number(state.regRelHours || 0);
    if (days || hours) {
      const parts: string[] = [];
      if (days) parts.push(`${days} 日`);
      if (hours) parts.push(`${hours} 小時`);
      regOpenSummaryText = lt('報名開放：每場活動開始前 {parts} 開放', '報名開放：每場活動開始前 {parts} 開放', { parts: parts.join(' ') });
    } else {
      regOpenSummaryText = lt('報名開放：未指定提前時間，建立後立即開放報名');
    }
  } else if (state.regOpenDate && state.regOpenClock) {
    regOpenSummaryText = lt(
      '報名開放：{date} {time} 後可報名',
      '報名開放：{date} {time} 後可報名',
      { date: state.regOpenDate.replace(/-/g, '/'), time: state.regOpenClock },
    );
  } else {
    regOpenSummaryText = lt('報名開放：請選擇完整的開放日期與時間');
  }

  const isMultiDate = props.mode === 'create' && props.multiDate?.isMultiDate === true;
  // 日期欄顯示：單日 2026/12/05；多日期 12/5、12/12、12/19（下方膠囊仍可逐一移除）。
  const multiDates = props.mode === 'create' ? props.multiDate?.dates ?? [] : [];
  const dateTriggerText = isMultiDate
    ? multiDates.map(shortDateLabel).join('、')
    : dateLabel;
  const pickerInitial: readonly string[] = multiDates.length > 0
    ? multiDates
    : (state.dateVal ? [state.dateVal] : []);
  // 照 A _updateEventAgeLimitUI。
  const minAgeNum = parseMinAge(state.minAge);
  let ageLabelText: string;
  let ageLabelColor: string;
  if (!state.ageLimitEnabled) {
    ageLabelText = lt('關閉 — 不限制年齡');
    ageLabelColor = 'var(--text-muted)';
  } else if (minAgeNum > 0) {
    ageLabelText = lt('已開啟 — {age} 歲以上', '已開啟 — {age} 歲以上', { age: minAgeNum });
    ageLabelColor = 'var(--accent)';
  } else {
    ageLabelText = lt('已開啟 — 請填最低年齡');
    ageLabelColor = 'var(--warning)';
  }

  // 團隊預留自動釋出：新建且未手動選過時顯示階梯值（隨日期／開始時間重算）；編輯顯示目前值。
  const renderNowMs = Date.now();
  const releaseHours = resolveTeamReservationReleaseHours(state, state.dateVal, renderNowMs);
  const releaseNote = getReleaseHoursNote(state, renderNowMs);
  let releaseNoteText = '';
  let releaseNoteWarn = false;
  if (releaseNote?.kind === 'released') {
    releaseNoteText = lt('已釋出（每場只執行一次；之後手動預留不會再自動釋出）');
  } else if (releaseNote?.kind === 'downgraded') {
    releaseNoteText = lt(
      '距開始剩 {N} 小時，已改為開始前 {M} 小時',
      '距開始剩 {N} 小時，已改為開始前 {M} 小時',
      { N: releaseNote.remainingHours, M: releaseNote.hours },
    );
  } else if (releaseNote?.kind === 'off') {
    releaseNoteText = lt('距開始不足 3 小時，預設不自動釋出');
  } else if (releaseNote?.kind === 'immediate') {
    releaseNoteText = lt(
      '距開始已不足 {N} 小時，儲存後會立即釋出',
      '距開始已不足 {N} 小時，儲存後會立即釋出',
      { N: releaseNote.hours },
    );
    releaseNoteWarn = true;
  }
  // 「儲存後會立即釋出」有實際後果：出現時把收折卡打開，不讓它藏在裡面；之後使用者仍可自行收合。
  useEffect(() => {
    const card = document.getElementById('ce-optional-section') as HTMLDetailsElement | null;
    if (releaseNoteWarn && card) card.open = true;
  }, [releaseNoteWarn]);

  const renderInfoBtn = (key: CeInfoKey): JSX.Element => (
    <button
      type="button"
      class="edu-info-btn"
      title={lt('說明')}
      onClick={() => setActiveInfoKey(key)}
    >
      ?
    </button>
  );

  const tplBlock = (
    <>
      <div class="ce-row" id="ce-template-area">
        <div class="ce-label-row">
          <button
            type="button"
            class="edu-info-btn"
            title={lt('說明', '說明')}
            onClick={() => setActiveInfoKey('template')}
          >?</button>
          <label>{lt('從範本建立', '從範本建立')}</label>
        </div>
        <div
          id="ce-template-selector"
          style="display:flex;gap:.3rem;flex-wrap:wrap;align-items:center"
          aria-busy={props.templates?.loading ?? false}
        >
          {props.templates?.templates.map((template) => (
            <span
              key={template.id}
              style="display:inline-flex;align-items:center;gap:.2rem;padding:.2rem .5rem;border-radius:var(--radius-full);background:var(--accent-bg);border:1px solid var(--accent);font-size:.72rem;cursor:pointer;color:var(--accent);font-weight:600"
              onClick={() => props.templates?.onLoad(template.id)}
            >
              {template.name}
              <span
                style="cursor:pointer;color:var(--text-muted);font-weight:400;margin-left:.1rem"
                title={lt('刪除範本', '刪除範本')}
                onClick={(event) => {
                  event.stopPropagation();
                  props.templates?.onDelete(template.id);
                }}
              >✕</span>
            </span>
          ))}
        </div>
      </div>
    </>
  );

  const coverBlock = (
    <>
      {/* 封面圖片（A #ce-upload-area） */}
      {/* 站長 11-30 案 B：封面縮成一列高（裁圖器會處理尺寸，不再顯示建議尺寸）。 */}
      <div class="ce-row ce-cover-compact">
        <label>{lt('活動封面圖片')}</label>
        <div class="ce-upload" id="ce-upload-area">
          <input
            type="file"
            id="ce-image"
            accept="image/*"
            hidden
            ref={fileInputRef}
          />
          <div
            class={`ce-upload-placeholder${cover.previewUrl ? ' has-image' : ''}`}
            id="ce-upload-preview"
            onClick={() => {
              fileInputRef.current?.click();
            }}
          >
            {cover.previewUrl ? (
              <>
              <img
                src={cover.previewUrl}
                alt=""
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  borderRadius: 'var(--radius-sm)',
                }}
              />
              {props.mode === 'create' && <span class="ce-cover-change">{ft('form.cover.change')}</span>}
              </>
            ) : (
              <>
                <span class="ce-upload-icon">+</span>
                <span class="ce-upload-text">{lt('點擊上傳圖片')}</span>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );

  const titleBlock = (
    <>
      {/* 活動名稱 */}
      <div class="ce-row ce-req-title-row">
        <div class="ce-label-row">
          {renderInfoBtn('title')}
          <label for="ce-title">{lt('活動名稱')}</label>{reqMark(lt('*必填'))}
        </div>
        <input
          type="text"
          id="ce-title"
          placeholder={lt('例：週六足球友誼賽')}
          maxLength={titleLimit}
          value={state.title}
          onInput={(e) => onPatch({ title: e.currentTarget.value })}
          // 清空後離開欄位：補回自動名稱。
          onBlur={() => { if (state.auto?.title && !state.title.trim()) onPatch({}); }}
          onFocus={warmTextCheck}
          {...heldFieldAttrs(props.heldText, 'title', 'ce-title')}
        />
        {isMultiDate && state.auto?.title && <div class="ce-field-note">{ft('form.title.multi')}</div>}
        {props.heldText?.field === 'title' && <props.heldText.hold.Note id="ce-title-held" code={props.heldText.hold.code} />}
      </div>
    </>
  );

  const typeBlock = (
    <>
      {/* 活動類型（站長 11-30 第 4 項：改成與活動分類同款按鈕＋圖示；選項與送出值同原下拉，友誼只在舊資料出現） */}
      <div class="ce-row" id="ce-type-row">
        <div class="ce-label-row">
          {renderInfoBtn('type')}
          <label id="ce-type-label">{lt('活動類型')}</label>
        </div>
        <div
          class={`ce-type-seg${state.type === 'friendly' ? ' ce-type-seg--4' : ''}`}
          role="radiogroup"
          aria-labelledby="ce-type-label"
        >
          {([
            { value: 'play', label: 'PLAY' },
            { value: 'camp', label: '教學' },
            { value: 'watch', label: '觀賽' },
            ...(state.type === 'friendly' ? [{ value: LEGACY_FRIENDLY_TYPE_OPTION.value, label: '友誼' }] : []),
          ] as Array<{ value: EventType; label: string }>).map((opt) => {
            const checked = state.type === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={checked}
                data-type={opt.value}
                class={`ce-type-opt ce-type-${opt.value}${checked ? ' active' : ''}`}
                onClick={() => onPatch({ type: opt.value })}
              >
                <EventTypeIcon type={opt.value} />
                <span>{lt(opt.label)}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );

  const currentIntensity = INTENSITY_OPTIONS.find((opt) => opt.key === state.intensityLevel) ?? INTENSITY_OPTIONS[0]!;
  const intensityBlock = (
    <>
      {/* 活動分類：建立與編輯都可選（站長 12-01 方案 B；取代 11-16 顧問 §3.183「只在建立時可選、編輯不顯示」，主辦選錯或被範本蓋掉時要能自己改回） */}
      <div class="ce-row" id="ce-intensity-row">
        <div class="ce-label-row">
          <label id="ce-intensity-label">{lt('活動分類', '活動分類')}</label>
          <span class={`ce-intensity-now ce-intensity-now-${currentIntensity.key || 'normal'}`}>
            <IntensityIcon level={currentIntensity.key} />
            {lt(currentIntensity.label, currentIntensity.label)}
          </span>
          <button
            type="button"
            ref={intensityToggleRef}
            class="ce-intensity-change"
            aria-expanded={intensityOpen}
            aria-controls="ce-intensity-options"
            aria-describedby="ce-intensity-label"
            onClick={() => setIntensityOpen((v) => !v)}
          >
            {ft('form.change')}
            <span class={`ce-cities-chev${intensityOpen ? ' open' : ''}`} aria-hidden="true"></span>
          </button>
        </div>
        <div class="ce-intensity-seg" id="ce-intensity-options" hidden={!intensityOpen} role="radiogroup" aria-labelledby="ce-intensity-label">
          {INTENSITY_OPTIONS.map((opt) => {
            const checked = state.intensityLevel === opt.key;
            return (
              <button
                key={opt.key || 'normal'}
                type="button"
                role="radio"
                aria-checked={checked}
                class={`ce-intensity-opt ce-intensity-${opt.key || 'normal'}${checked ? ' active' : ''}`}
                onClick={() => {
                  onPatch({ intensityLevel: opt.key });
                  setIntensityOpen(false);
                  intensityToggleRef.current?.focus({ preventScroll: true });
                }}
              >
                <IntensityIcon level={opt.key} />
                <span>{lt(opt.label, opt.label)}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );

  // 地點填好（離開欄位）還判斷不出地區：直說並請使用者選，不默默落在某一區。
  const regionUnknown = state.auto?.region === true && state.region === '' && state.location.trim() !== '' && !locationFocused;
  const regionBlock = (
    <>
      {/* 活動地區（A #ce-region-row） */}
      <div class="ce-row ce-req-wide" id="ce-region-row">
        <div class="ce-label-row">
          {renderInfoBtn('region')}
          <label>{lt('活動地區')}</label>{reqMark(lt('*必填'))}
        </div>
        {canToggleRegion && (
          <div
            id="ce-region-toggle-row"
            style={{ display: 'flex', alignItems: 'center', gap: '.5rem', flexWrap: 'wrap' }}
          >
            <label class="toggle-switch" style={{ margin: 0 }}>
              <input
                type="checkbox"
                id="ce-region-enabled"
                checked={state.regionEnabled}
                onChange={(e) => onPatch({ regionEnabled: e.currentTarget.checked })}
              />
              <span class="toggle-slider"></span>
            </label>
            <span
              id="ce-region-enabled-label"
              style={{ fontSize: '.78rem', color: 'var(--text-muted)' }}
            >
              {state.regionEnabled
                ? lt('開啟 — 指定活動地區')
                : lt('關閉 — 所有地區頁籤都顯示')}
            </span>
          </div>
        )}
        <div
          id="ce-region-options"
          style={{ marginTop: '.6rem', display: effectiveRegionEnabled ? undefined : 'none' }}
        >
          {/* 站長 12-30：地區與縣市同一行；放不下時縣市先換行 */}
          <div class="ce-region-line">
            <div id="ce-region-radios">
              {REGION_KEYS.map((key) => {
                const checked = state.region === key;
                return (
                  <label key={key} class={`ce-region-opt${checked ? ' is-checked' : ''}`}>
                    <input
                      type="radio"
                      name="ce-region"
                      value={key}
                      checked={checked}
                      onChange={() => handleRegionSelect(key)}
                    />
                    <span>{lt(key, key)}</span>
                  </label>
                );
              })}
            </div>
            {selectedRegionCities.length > 0 && (
              <button
                type="button"
                class="ce-cities-toggle"
                aria-expanded={citiesOpen}
                aria-controls="ce-region-cities"
                onClick={() => setCitiesOpen((v) => !v)}
              >
                {/* 只有一個縣市就直接寫名字，看得出帶入了哪裡 */}
                {state.cities.length === 1 && state.cities[0]
                  ? lt(state.cities[0], state.cities[0])
                  : ft('form.cities.selected', { n: state.cities.length })}
                <span class={`ce-cities-chev${citiesOpen ? ' open' : ''}`} aria-hidden="true"></span>
              </button>
            )}
          </div>
          {regionUnknown && (
            <div id="ce-region-unknown" class="ce-field-note ce-region-unknown" role="status">{ft('form.region.unknown')}</div>
          )}
          {selectedRegionCities.length > 0 && citiesOpen ? (
            <div
              id="ce-region-cities"
              ref={citiesRef}
              style={{
                marginTop: '.5rem',
                border: '1px solid var(--border)',
                borderRadius: '8px',
                padding: '.5rem .6rem',
                background: 'var(--bg-card)',
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.35rem' }}>
                {selectedRegionCities.map((city) => {
                  const checked = state.cities.includes(city);
                  return (
                    <label key={city} style={checked ? CITY_CHECKED_STYLE : CITY_UNCHECKED_STYLE}>
                      <input
                        type="checkbox"
                        style={SMALL_CHECK_STYLE}
                        name="ce-region-city"
                        value={city}
                        checked={checked}
                        onChange={(e) => handleCityToggle(city, e.currentTarget.checked)}
                      />
                      <span>{lt(city, city)}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : (
            <div id="ce-region-cities" ref={citiesRef}></div>
          )}
        </div>
      </div>
    </>
  );

  const locationBlock = (
    <>
      {/* 地點 */}
      <div class="ce-row">
        <div class="ce-label-row">
          {renderInfoBtn('location')}
          <label for="ce-location">{ft('form.locationLabel')}</label>{reqMark(lt('*必填'))}
        </div>
        <input
          type="text"
          id="ce-location"
          placeholder={lt('例：台北市大安運動中心')}
          value={state.location}
          onInput={(e) => onPatch({ location: e.currentTarget.value })}
          onFocus={() => { setLocationFocused(true); warmTextCheck(); }}
          onBlur={() => setLocationFocused(false)}
          {...heldFieldAttrs(props.heldText, 'location', 'ce-location')}
        />
        {props.heldText?.field === 'location' && <props.heldText.hold.Note id="ce-location-held" code={props.heldText.hold.code} />}
        {/* 站長 11-30 案 B：GPS 未開時座標列整列不顯示（開關在進階功能；只影響畫面，送出照舊）。 */}
        {!(location.statusState === 'disabled' && !location.showClear) && <div class="event-location-control" data-prefix="ce">
          <div class="event-location-state-row">
            <span
              id="ce-location-status"
              class="event-location-status"
              data-state={location.statusState}
            >
              {location.statusText}
            </span>
            <button
              type="button"
              id="ce-location-btn"
              class={`outline-btn small${location.buttonLooksDisabled ? ' event-location-btn-disabled' : ''}`}
              aria-disabled={location.buttonLooksDisabled ? 'true' : undefined}
              disabled={location.buttonDisabled}
              onClick={location.onOpenPicker}
            >
              {location.buttonText}
            </button>
          </div>
          <div id="ce-location-summary" class="event-location-summary">{location.summary}</div>
          <button
            type="button"
            id="ce-location-clear"
            class="event-location-clear"
            style={location.showClear ? {} : { display: 'none' }}
            onClick={location.onClear}
          >
            {lt('清除定位')}
          </button>
        </div>}
      </div>
    </>
  );

  const timeBlock = (
    <>
      {/* 活動時間 */}
      <div class="ce-row ce-req-wide">
        <div class="ce-label-row">
          {renderInfoBtn('time')}
          <label>{lt('活動時間')}</label>{reqMark(lt('*必填'))}
          {props.mode === 'create' && <span class="ce-date-multi-hint">{ft('form.time.multiHint')}</span>}
        </div>
        <div class="ce-time-row">
          <label class="ce-time-field ce-time-field-date">
            <span class="ce-time-field-label">{lt('活動日期')}</span>
            <span class="ce-time-box" data-empty={dateTriggerText ? undefined : 'true'}>
              {/* 站長 12-01：原生日期欄一次只能選一天，改開自製面板（可複選，按 ✓ 才套用） */}
              <button
                type="button"
                id="ce-date"
                class="ce-time-date ce-date-trigger"
                aria-haspopup="dialog"
                aria-expanded={datePickerOpen}
                aria-label={`${lt('活動日期')}：${dateTriggerText || ft('form.time.hint.date')}`}
                onClick={() => setDatePickerOpen(true)}
              >
                <span class="ce-date-trigger-text">{dateTriggerText || ft('form.time.hint.date')}</span>
                <svg class="ce-date-trigger-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" />
                </svg>
              </button>
            </span>
          </label>
          <label class="ce-time-field ce-time-field-start">
            <span class="ce-time-field-label">{lt('開始時間')}</span>
            <span class="ce-time-box" data-empty={state.startTime ? undefined : 'true'}>
              <input
                type="time"
                id="ce-time-start"
                class="ce-time-clock ce-time-start"
                step={1800}
                placeholder={lt('開始')}
                value={state.startTime}
                onInput={(e) => onPatch({ startTime: e.currentTarget.value })}
                onChange={(e) => onPatch({ startTime: e.currentTarget.value })}
              />
              <span class="ce-time-hint" aria-hidden="true">{ft('form.time.hint.start')}</span>
            </span>
          </label>
          <span class="ce-time-separator">~</span>
          <label class="ce-time-field ce-time-field-end">
            <span class="ce-time-field-label">{lt('結束時間')}</span>
            <span class="ce-time-box" data-empty={state.endTime ? undefined : 'true'}>
              <input
                type="time"
                id="ce-time-end"
                class="ce-time-clock ce-time-end"
                step={1800}
                placeholder={lt('結束')}
                value={state.endTime}
                onInput={(e) => onPatch({ endTime: e.currentTarget.value })}
                onChange={(e) => onPatch({ endTime: e.currentTarget.value })}
                // 清空後離開欄位：補回開始＋2 小時。
                onBlur={() => { if (state.auto?.endTime && !state.endTime) onPatch({}); }}
              />
              <span class="ce-time-hint" aria-hidden="true">{ft('form.time.hint.end')}</span>
            </span>
          </label>
        </div>
        <div id="ce-time-summary" class="ce-time-summary" aria-live="polite" style={timeComplete ? {} : { display: 'none' }}>
          {timeComplete ? timeSummaryText : ''}
        </div>
        <EventDatePickerSheet
          open={datePickerOpen}
          multiple={props.mode === 'create' && Boolean(props.onApplyDates)}
          initial={pickerInitial}
          today={localTodayIso()}
          ft={ft}
          onCancel={() => setDatePickerOpen(false)}
          onApply={(dates) => {
            setDatePickerOpen(false);
            if (props.mode === 'create' && props.onApplyDates) props.onApplyDates(dates);
            else onPatch({ dateVal: dates[0] ?? '' });
          }}
        />
        <div id="ce-multi-date-area" style={{ display: isMultiDate ? '' : 'none' }}>
          <div id="ce-multi-date-tags" class="ce-multi-date-tags">
            {isMultiDate && props.multiDate?.dates.map(date => {
              return (
                <span class="ce-date-tag" key={date}>
                  {shortDateLabel(date)}
                  <span
                    class="ce-date-tag-x"
                    data-date={date}
                    onClick={() => props.multiDate?.onRemove(date)}
                  >✕</span>
                </span>
              );
            })}
          </div>
          <div id="ce-multi-date-count" class="ce-multi-date-count">
            {isMultiDate ? props.multiDate?.countText : ''}
          </div>
        </div>
      </div>
    </>
  );

  const regOpenBlock = (
    <>
      {/* 開放報名時間 */}
      <div class="ce-row ce-value-item ce-regopen-item">
        <div class="ce-label-row">
          {renderInfoBtn('regOpen')}
          <label for="ce-reg-open-enabled">{lt('開放報名時間')}</label>
        </div>
        <div class="ce-toggle-control ce-reg-open-toggle-control">
          <label class="toggle-switch" style={{ margin: 0 }}>
            <input
              type="checkbox"
              id="ce-reg-open-enabled"
              checked={state.regOpenEnabled}
              onChange={(e) => {
                const enabled = e.currentTarget.checked;
                if (enabled) {
                  onPatch({ regOpenEnabled: true });
                } else {
                  // 照 A _handleEventRegOpenToggle：關閉時清空開放日期與時間。
                  onPatch({ regOpenEnabled: false, regOpenDate: '', regOpenClock: '', regRelDays: '0', regRelHours: '0' });
                }
              }}
            />
            <span class="toggle-slider"></span>
          </label>
          <span
            id="ce-reg-open-enabled-label"
            class="ce-toggle-status"
            style={{ color: state.regOpenEnabled ? 'var(--accent)' : 'var(--text-muted)' }}
          >
            {state.regOpenEnabled ? lt('指定開放時間') : lt('立即開放報名')}
          </span>
        </div>
        <div id="ce-reg-open-fields" class="ce-reg-open-fields" hidden={!state.regOpenEnabled}>
          <div
            id="ce-reg-open-absolute"
            class="ce-reg-open-row"
            style={{ display: state.regOpenEnabled && !isMultiDate ? undefined : 'none' }}
          >
            <label class="ce-time-field ce-reg-open-field">
              <span class="ce-time-field-label">{lt('開放日期')}</span>
              <input
                type="date"
                id="ce-reg-open-date"
                class="ce-reg-open-date"
                placeholder={lt('報名開放日期')}
                disabled={!state.regOpenEnabled || isMultiDate}
                value={state.regOpenDate}
                onInput={(e) => onPatch({ regOpenDate: e.currentTarget.value })}
                onChange={(e) => onPatch({ regOpenDate: e.currentTarget.value })}
              />
            </label>
            <label class="ce-time-field ce-reg-open-field">
              <span class="ce-time-field-label">{lt('開放時間')}</span>
              <input
                type="time"
                id="ce-reg-open-clock"
                class="ce-reg-open-clock"
                step={1800}
                placeholder={lt('報名開放時間')}
                disabled={!state.regOpenEnabled || isMultiDate}
                value={state.regOpenClock}
                onInput={(e) => onPatch({ regOpenClock: e.currentTarget.value })}
                onChange={(e) => onPatch({ regOpenClock: e.currentTarget.value })}
              />
            </label>
          </div>
          <div
            id="ce-reg-open-relative"
            class="ce-reg-open-relative"
            style={{ display: state.regOpenEnabled && isMultiDate ? '' : 'none' }}
          >
            <span class="ce-reg-rel-label">{lt('活動開始前', '活動開始前')}</span>
            <select
              id="ce-reg-rel-days"
              class="ce-reg-rel-select"
              value={state.regRelDays}
              onChange={e => onPatch({ regRelDays: e.currentTarget.value })}
            >
              {Array.from({ length: 31 }, (_, value) => (
                <option key={value} value={String(value)}>{value}</option>
              ))}
            </select>
            <span>{lt('日', '日')}</span>
            <select
              id="ce-reg-rel-hours"
              class="ce-reg-rel-select"
              value={state.regRelHours}
              onChange={e => onPatch({ regRelHours: e.currentTarget.value })}
            >
              {Array.from({ length: 24 }, (_, value) => (
                <option key={value} value={String(value)}>{value}</option>
              ))}
            </select>
            <span>{lt('時', '時')}</span>
          </div>
        </div>
        {/* 站長 11-30：原本三種提示＋早鳥提示改成一句話；摘要只在開啟時顯示（關閉時跟開關旁「立即開放報名」重複）。 */}
        <div class="ce-addon-desc">{ft('form.desc.regOpen')}</div>
        {state.regOpenEnabled && (
          <div id="ce-reg-open-summary" class="ce-time-summary ce-time-summary-muted" aria-live="polite">
            {regOpenSummaryText}
          </div>
        )}
      </div>
    </>
  );

  const maxBlock = (
    <>
      {/* 總人數上限（站長 12-30 附圖，取代「預計開放名額」）：含下方已有人數 */}
      <div class="ce-row">
        <div class="ce-label-row">
          {renderInfoBtn('max')}
          <label for="ce-max">{ft('form.max.label')}</label>{reqMark(lt('*必填'))}
        </div>
        <span class="ce-unit-box">
          <input
            type="number"
            inputMode="numeric"
            id="ce-max"
            placeholder="20"
            value={state.max}
            onInput={(e) => onPatch({ max: e.currentTarget.value })}
          />
          <span class="ce-unit" aria-hidden="true">{ft('form.preset.unit')}</span>
        </span>
      </div>
      <input type="hidden" id="ce-waitlist" value="0" />
    </>
  );

  // 已有人數（站長 12-30 附圖）：只填平台外已約好的人，不影響報名邏輯；右側即時算還開放幾人。
  const capacity = formCapacity(state);
  const presetOver = capacity.preset > PRESET_COUNT_LIMIT;
  const presetError = presetOver || capacity.tooMany;
  const presetBlock = (
    <div class={`ce-row ce-preset-row${presetError ? ' is-error' : ''}`}>
      <div class="ce-preset-text">
        <div class="ce-label-row">
          <button type="button" class="edu-info-btn" title={lt('說明')} onClick={() => setPresetInfoOpen(true)}>?</button>
          <label for="ce-preset">{ft('form.preset.label')}</label>
          <span class="ce-preset-optional">{ft('form.preset.optional')}</span>
        </div>
        <div class="ce-preset-hint" id="ce-preset-hint">
          <span>{ft('form.preset.hint1')}</span>
          <span>{ft('form.preset.hint2')}</span>
        </div>
      </div>
      <span class="ce-unit-box">
        <input
          type="number"
          inputMode="numeric"
          min="0"
          max={PRESET_COUNT_LIMIT}
          id="ce-preset"
          value={state.presetCount}
          aria-describedby={presetError ? 'ce-preset-error' : 'ce-preset-hint'}
          aria-invalid={presetError ? 'true' : undefined}
          onFocus={(e) => e.currentTarget.select()}
          onInput={(e) => onPatch({ presetCount: e.currentTarget.value })}
          onBlur={() => { if (!state.presetCount.trim()) onPatch({ presetCount: '0' }); }}
        />
        <span class="ce-unit" aria-hidden="true">{ft('form.preset.unit')}</span>
      </span>
      <div class="ce-preset-open" role="status">
        {/* 總人數 0 以下＝不限，沒有「開放幾人」可寫 */}
        {capacity.open + capacity.preset > 0 && <>
          <span>{ft('form.preset.open')}</span>
          <strong>{ft('form.preset.openCount', { n: Math.max(0, capacity.open) })}</strong>
        </>}
      </div>
      {presetError && (
        <div class="ce-preset-error" id="ce-preset-error" role="alert">
          {presetOver
            ? <span>{ft('form.preset.over')}</span>
            : <><span>{ft('form.preset.tooMany1')}</span><span>{ft('form.preset.tooMany2')}</span></>}
        </div>
      )}
    </div>
  );

  const releaseBlock = (
    <>
      {/* 團隊預留自動釋出（B 新增；FC 計畫書 §3.3，畫面照 docs/previews/team-release-ui-2026-11-09.html） */}
      <div class={`ce-row ce-value-item${releaseNoteText ? '' : ' ce-optional-half'}`} id="ce-team-release-row">
        <div class="ce-label-row">
          {renderInfoBtn('teamReservationRelease')}
          <label for="ce-team-release-hours">{lt('團隊預留自動釋出')}</label>
        </div>
        <select
          id="ce-team-release-hours"
          value={String(releaseHours)}
          disabled={state.teamReservationReleased}
          onChange={(e) => onPatch({
            teamReservationReleaseHours: Number(e.currentTarget.value),
            teamReservationReleaseAuto: false,
          })}
        >
          {TEAM_RESERVATION_RELEASE_HOURS.map((hours) => (
            <option key={hours} value={String(hours)}>
              {hours === 0
                ? lt('不自動釋出')
                : lt('開始前 {N} 小時', '開始前 {N} 小時', { N: hours })}
            </option>
          ))}
        </select>
        {releaseNoteText && (
          <div
            class="ce-field-note"
            id="ce-team-release-note"
            style={releaseNoteWarn ? { color: 'var(--warning)' } : undefined}
          >
            {releaseNoteText}
          </div>
        )}
      </div>
    </>
  );

  const lateCancelBlock = (
    <>
      {/* 臨時取消時限（B 新增；FC 計畫書 late-cancel-warning-plan §3，畫面照預覽 ①） */}
      <div class="ce-row ce-value-item ce-optional-half" id="ce-late-cancel-row">
        <div class="ce-label-row">
          {renderInfoBtn('lateCancel')}
          <label for="ce-late-cancel-hours">{lt('臨時取消時限')}</label>
        </div>
        <select
          id="ce-late-cancel-hours"
          value={String(normalizeLateCancelHours(state))}
          onChange={(e) => onPatch({ lateCancelHours: Number(e.currentTarget.value) })}
        >
          {LATE_CANCEL_OPTION_ORDER.map((hours) => (
            <option key={hours} value={String(hours)}>
              {hours === 0
                ? lt('不設定')
                : lt('開始前 {N} 小時', '開始前 {N} 小時', { N: hours })}
            </option>
          ))}
        </select>
      </div>
    </>
  );

  const ageBlock = (
    <>
      {/* 年齡限制 */}
      <div class="ce-row ce-value-item ce-age-row">
        <div class="ce-label-row">
          {renderInfoBtn('age')}
          <label for="ce-age-limit-enabled">{lt('年齡限制')}</label>
          {lt('（歲以上，0 為不限）')}
        </div>
        <div class="ce-age-limit-wrap">
          <div class="ce-age-limit-header">
            <label class="toggle-switch" style={{ margin: 0 }}>
              <input
                type="checkbox"
                id="ce-age-limit-enabled"
                aria-controls="ce-min-age-wrap"
                checked={state.ageLimitEnabled}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  onPatch({
                    ageLimitEnabled: checked,
                    minAge: checked ? state.minAge : '0',
                  });
                }}
              />
              <span class="toggle-slider"></span>
            </label>
            <span id="ce-age-limit-label" class="ce-toggle-status" style={{ color: ageLabelColor }}>
              {ageLabelText}
            </span>
          </div>
          <div
            id="ce-min-age-wrap"
            class="ce-age-limit-input-wrap"
            style={{ display: state.ageLimitEnabled ? undefined : 'none' }}
          >
            <input
              type="number"
              id="ce-min-age"
              placeholder="0"
              min={0}
              inputMode="numeric"
              disabled={!state.ageLimitEnabled}
              value={state.ageLimitEnabled ? state.minAge : '0'}
              onInput={(e) => onPatch({ minAge: e.currentTarget.value })}
            />
          </div>
          <div class="ce-field-note">{lt('開啟後填寫最低年齡；關閉送出 0 表示不限。')}</div>
        </div>
      </div>
    </>
  );

  const delegateBlock = (
    <>
      {/* 委託人 */}
      <div class="ce-row ce-value-item">
        <div class="ce-label-row">
          {renderInfoBtn('delegate')}
          <label for="ce-delegate-search">{lt('委託人')}</label>
          <span class="ce-label-hint">{lt('（最多 3 人）')}</span>
        </div>
        <div class="ce-delegate-wrap">
          <div class="ce-delegate-tags" id="ce-delegate-tags">
            {delegates.chips.map((chip) => (
              <span class="ce-delegate-tag" key={chip.uid}>
                <UserTag
                  uid={chip.uid}
                  name={chip.name}
                  role={toUserRole(chip.role)}
                  // 名片功能由 EventFormModal/頁面承接；純顯示元件給 noop。
                  onOpenProfile={() => undefined}
                />
                {delegates.canManage && (
                  <span
                    class="ce-delegate-remove"
                    role="button"
                    tabIndex={0}
                    aria-label={lt('移除委託人')}
                    onClick={() => delegates.onRemove(chip.uid)}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        delegates.onRemove(chip.uid);
                      }
                    }}
                  >
                    ✕
                  </span>
                )}
              </span>
            ))}
          </div>
          <input
            type="text"
            id="ce-delegate-search"
            placeholder={delegates.placeholder}
            autocomplete="off"
            disabled={delegates.inputDisabled}
            value={delegates.query}
            onInput={(e) => delegates.onQuery(e.currentTarget.value)}
            onFocus={delegates.onFocus}
          />
          <div
            class={`ce-delegate-dropdown${delegates.dropdownOpen ? ' open' : ''}`}
            id="ce-delegate-dropdown"
          >
            {delegates.dropdownOpen && delegates.dropdownStatus && (
              <div style={{ padding: '.4rem .6rem', fontSize: '.78rem', color: 'var(--text-muted)' }}>
                {lt(delegates.dropdownStatus, delegates.dropdownStatus)}
              </div>
            )}
            {delegates.dropdownOpen && delegates.results.map((chip) => {
              const roleLabel = roleLabelOf(chip.role) ?? chip.role;
              return (
                <div
                  class="ce-delegate-item"
                  key={chip.uid}
                  data-uid={chip.uid}
                  data-name={chip.name}
                  onMouseDown={(ev) => {
                    ev.preventDefault();
                    delegates.onPick(chip.uid);
                  }}
                >
                  <span class="ce-delegate-item-name">{FRIENDS_ENABLED && <FriendMark uid={chip.uid} />}{chip.name}</span>
                  <span class="ce-delegate-item-meta">
                    {[chip.uid, roleLabel].filter(Boolean).join(' · ')}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );

  const notesBlock = (
    <>
      {/* 注意事項 */}
      <div class="ce-row ce-value-item">
        <div class="ce-label-row">
          {renderInfoBtn('notes')}
          <label for="ce-notes">{lt('注意事項')}</label>
          <span class="ce-label-hint">{lt('（上限 500 字）')}</span>
        </div>
        <textarea
          id="ce-notes"
          rows={3}
          maxLength={500}
          placeholder={ft('form.notes.placeholder')}
          value={state.notes}
          onInput={(e) => onPatch({ notes: e.currentTarget.value })}
          onFocus={warmTextCheck}
          {...heldFieldAttrs(props.heldText, 'notes', 'ce-notes')}
        />
        {props.heldText?.field === 'notes' && <props.heldText.hold.Note id="ce-notes-held" code={props.heldText.hold.code} />}
      </div>
    </>
  );

  const sportBlock = (
    <>
      {/* 運動 / 場景標籤 */}
      <div class="ce-row ce-req-sport-row">
        <div class="ce-label-row">
          {renderInfoBtn('sport')}
          <label for="ce-sport-selected">{lt('運動 / 場景標籤')}</label>{reqMark(lt('*必選'))}
        </div>
        <SportTagPicker prefix="ce" value={state.sportTag} onChange={(sportTag) => onPatch({ sportTag })} />
      </div>
    </>
  );

  const saveTplBlock = (
    <>
      <div class="ce-row" style="border-top:1px solid var(--border);padding-top:.6rem;margin-top:.3rem">
        <div class="ce-label-row">
          <button
            type="button"
            class="edu-info-btn"
            title={lt('說明', '說明')}
            onClick={() => setActiveInfoKey('saveTemplate')}
          >?</button>
          <label>{lt('儲存為範本', '儲存為範本')}</label>
        </div>
        <div style="display:flex;gap:.3rem;align-items:center">
          <input
            type="text"
            id="ce-template-name"
            placeholder={lt('範本名稱（例：週六友誼賽）', '範本名稱（例：週六友誼賽）')}
            maxLength={20}
            style="flex:1;min-width:0;padding:.3rem .5rem;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg-card);color:var(--text-primary)"
            value={props.templates?.saveName ?? ''}
            onInput={(event) => props.templates?.onSaveNameChange(event.currentTarget.value)}
          />
          <button
            type="button"
            class="outline-btn"
            style="font-size:.72rem;padding:.28rem .5rem;flex-shrink:0"
            onClick={() => props.templates?.onSave()}
          >{lt('儲存', '儲存')}</button>
        </div>
      </div>
    </>
  );

  // 站長 11-30 案 B：必填集中在最上面（淺琥珀底）。DOM 順序＝畫面順序（不用 CSS order），Tab 與讀屏跟著走；
  // 電腦版兩欄：名稱｜運動、時間整列、地點｜總人數、已有人數整列、地區整列。
  const requiredZone = (
    <section class="ce-req-zone" aria-labelledby="ce-req-title">
      <h4 id="ce-req-title" class="ce-req-title">{ft('form.required')}</h4>
      <div class="ce-req-grid">
        {titleBlock}
        {sportBlock}
        {timeBlock}
        {/* 地點｜總人數並排；開了地圖座標時地點那一格內容多，改上下 */}
        <div class={`ce-req-pair${location.statusState === 'disabled' && !location.showClear ? '' : ' is-stacked'}`}>
          {locationBlock}
          {maxBlock}
        </div>
        {!props.hidePreset && presetBlock}
        {regionBlock}
      </div>
    </section>
  );

  // 進階功能已開啟幾項（編輯舊活動時收合也看得到）。
  const addonSetCount = [
    state.regOpenEnabled, state.ageLimitEnabled, state.earlyBirdEnabled, state.teamOnly,
    state.genderRestrictionEnabled, state.teamSplitEnabled, state.gpsEnabled,
  ].filter(Boolean).length;

  // 站長 11-30「線上支付」預告卡：純畫面，總開關與五個子開關一律 disabled、不綁 state、不寫任何欄位。
  const payTeaser = (
    <div class={`ce-pay-teaser${payOpen ? ' open' : ''}`} id="ce-pay-teaser">
      <div class="ce-pay-head">
        <button
          type="button"
          id="ce-pay-expand"
          class="ce-pay-expand"
          aria-expanded={payOpen}
          aria-controls="ce-pay-list"
          onClick={() => setPayOpen((v) => !v)}
        >
          <span class="ce-pay-icon" aria-hidden="true">{PAY_ICON_MAIN}</span>
          <span class="ce-pay-name">{ft('form.pay.name')}</span>
          <span class="ce-pay-soon">{ft('form.pay.soon')}</span>
          <span class="ce-pay-chev" aria-hidden="true"></span>
        </button>
        <button
          type="button"
          class="edu-info-btn"
          title={lt('說明')}
          onClick={() => setPayInfoOpen(true)}
        >?</button>
        <label class="toggle-switch ce-locked-toggle" style={{ margin: 0 }}>
          <input type="checkbox" id="ce-pay-enabled" disabled checked={false} aria-label={ft('form.pay.toggleLabel')} />
          <span class="toggle-slider"></span>
        </label>
      </div>
      <ul class="ce-pay-list" id="ce-pay-list" hidden={!payOpen} aria-label={ft('form.pay.listLabel')}>
        {PAY_METHODS.map((m) => {
          const name = ft(`form.pay.method.${m.key}`);
          return (
            <li class="ce-pay-item" key={m.key}>
              <span class="ce-pay-item-icon" aria-hidden="true">{m.icon}</span>
              <span class="ce-pay-item-label" aria-hidden="true">{name}</span>
              <label class="toggle-switch ce-pay-mini ce-locked-toggle" style={{ margin: 0 }}>
                <input type="checkbox" disabled checked={false} aria-label={ft('form.pay.itemLabel', { name })} />
                <span class="toggle-slider"></span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );

  // 非必要欄位設了幾項：跟預設值不同才算；線上支付只是預告，不算。
  const releaseHoursDefault = props.releaseHoursBaseline
    ?? defaultReleaseHours(formStartMs(state.dateVal, state.startTime), renderNowMs);
  const optionalSetCount = [
    releaseHours !== releaseHoursDefault,
    normalizeLateCancelHours(state) !== DEFAULT_LATE_CANCEL_HOURS,
    delegates.chips.length > 0,
    state.notes.trim() !== '',
  ].filter(Boolean).length;

  // 站長 12-30：這五項收進一張收折卡（樣式與開合照進階功能卡），新建與編輯都預設收合；欄位都綁 state，收合不影響送出。
  const optionalSection = (
    <details class="ce-value-section ce-optional-section" id="ce-optional-section" aria-labelledby="ce-optional-section-title">
      <summary class="ce-value-section-title ce-addon-summary" id="ce-optional-section-title">
        <span class="ce-addon-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.6" /><circle cx="8" cy="17" r="2.6" /></svg>
        </span>
        <span class="ce-addon-name">{ft('form.optional.name')}</span>
        <span class="ce-addon-badge">{ft('form.optional.badge')}</span>
        {optionalSetCount > 0 && (
          <span class="ce-addon-count">{ft('form.addon.setCount', { n: optionalSetCount })}</span>
        )}
        <span class="ce-addon-chev" aria-hidden="true"></span>
      </summary>
      <div class="ce-value-section-body">
        {releaseBlock}
        {lateCancelBlock}
        {delegateBlock}
        {notesBlock}
        {/* 線上支付預告卡：iPhone App 內不顯示 */}
        {!isIosApp() && payTeaser}
      </div>
    </details>
  );

  const hasTemplates = (props.templates?.templates.length ?? 0) > 0;

  return (
    <div class="ce-form ce-form-v2">
      {/* 站長 11-30 案 B：有範本才出現，放最上面（老主辦點一下就帶入全部）。 */}
      {props.lastEvent && (
        <button type="button" class="ce-last-event" id="ce-last-event" onClick={props.lastEvent.onApply}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 8v4l3 2" />
          </svg>
          <span>{ft('form.last')}</span>
          <span class="ce-last-event-place">{shortenLocation(props.lastEvent.location, 10)}</span>
        </button>
      )}
      {hasTemplates && tplBlock}
      {requiredZone}
      {/* 站長 12-30：費用、私密活動、社群連結移出進階功能，接在必填之後 */}
      <EventFormOpenCards
        state={props.addons.state}
        onPatch={props.addons.onPatch}
        guardAddon={props.addons.guardAddon}
        onInfo={(key) => setActiveInfoKey(key)}
      />
      <EventFormAddons
        {...props.addons}
        onInfo={(key) => setActiveInfoKey(key)}
        regOpenRow={regOpenBlock}
        ageRow={ageBlock}
        setCount={addonSetCount}
      />
      {/* 站長 12-30：非必要欄位緊接在進階功能下方 */}
      {optionalSection}
      {coverBlock}
      {typeBlock}
      {intensityBlock}
      {saveTplBlock}

      <CeInfoDialog
        infoKey={activeInfoKey}
        content={payInfoOpen
          ? { title: ft('form.pay.info.title'), paragraphs: [ft('form.pay.info.p1'), ft('form.pay.info.p2'), ft('form.pay.info.p3')] }
          : presetInfoOpen
            ? { title: ft('form.preset.label'), paragraphs: [ft('form.preset.p1'), ft('form.preset.p2')] }
          : activeInfoKey === 'max'
            ? { title: ft('form.max.label'), paragraphs: [ft('form.max.p1'), ft('form.max.p2')] }
            : null}
        onClose={payInfoOpen ? handleClosePayInfo : presetInfoOpen ? () => setPresetInfoOpen(false) : handleCloseInfo}
      />
    </div>
  );
}
