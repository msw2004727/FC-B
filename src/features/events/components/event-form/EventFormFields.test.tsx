import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { EventFormFields } from './EventFormFields';
import { createDefaultFormState, type EventFormState } from '../../data/event-form-model';
import { formatTaipei } from '@/core/taipei-time';
import type { CoverUploadView, DelegatePickerView, LocationControlView } from './form-types';

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
});

afterEach(() => {
  cleanup();
});

function makeCover(previewUrl = ''): CoverUploadView {
  return { previewUrl, onPickFile: vi.fn() };
}

function makeLocation(): LocationControlView {
  return {
    statusText: '尚未設定地圖座標',
    statusState: 'empty',
    buttonText: '設定地圖座標',
    buttonDisabled: false,
    buttonLooksDisabled: false,
    summary: '',
    showClear: false,
    onOpenPicker: vi.fn(),
    onClear: vi.fn(),
  };
}

function makeDelegates(): DelegatePickerView {
  return {
    chips: [],
    canManage: true,
    query: '',
    results: [],
    dropdownOpen: false,
    dropdownStatus: '',
    placeholder: '搜尋用戶...',
    inputDisabled: false,
    onQuery: vi.fn(),
    onFocus: vi.fn(),
    onPick: vi.fn(),
    onRemove: vi.fn(),
  };
}

function makeAddons(state: EventFormState, onPatch: (patch: Partial<EventFormState>) => void = vi.fn()): Parameters<typeof EventFormFields>[0]['addons'] {
  return {
    state,
    onPatch,
    guardAddon: vi.fn(() => true),
    onReservedClick: vi.fn(),
    teamPicker: null,
    teamOnlyToggleDisabled: false,
  };
}

// 測試同步更新（站長 11-30 表單重排）：開放報名時間、年齡限制改放進階功能卡，進階功能區改為必傳（EventFormModal 一律有傳）。
function renderFields(overrides: Partial<Parameters<typeof EventFormFields>[0]> = {}) {
  const state = overrides.state ?? createDefaultFormState();
  const onPatch = overrides.onPatch ?? vi.fn();
  const props: Parameters<typeof EventFormFields>[0] = {
    mode: 'create',
    state,
    onPatch,
    titleLimit: 16,
    canToggleRegion: true,
    cover: makeCover(),
    location: makeLocation(),
    delegates: makeDelegates(),
    addons: makeAddons(state, onPatch),
    ...overrides,
  };
  return { props, ...render(<EventFormFields {...props} />) };
}

describe('EventFormFields', () => {
  it('非管理員不輸出 ce-region-toggle-row；管理員有', () => {
    const first = renderFields({ canToggleRegion: false });
    expect(document.querySelector('#ce-region-toggle-row')).toBeNull();
    first.unmount();
    cleanup();

    renderFields({ canToggleRegion: true });
    expect(document.querySelector('#ce-region-toggle-row')).not.toBeNull();
  });

  it('建立與編輯都有分類列且可切換（站長 12-01 方案 B）', () => {
    const onPatch = vi.fn();
    const created = renderFields({ mode: 'create', onPatch });
    const row = document.getElementById('ce-intensity-row');
    expect(row).not.toBeNull();
    const labels = [...row!.querySelectorAll('[role="radio"]')].map((el) => el.textContent);
    expect(labels).toEqual(['一般', '新手友善', '高強度']);
    expect(row!.querySelector('.ce-intensity-normal')?.getAttribute('aria-checked')).toBe('true');
    // 站長 12-30：平常收成一行，看得到目前值；點「更改」展開，選完收回並把焦點還給按鈕。
    const change = row!.querySelector<HTMLButtonElement>('.ce-intensity-change')!;
    const options = document.getElementById('ce-intensity-options')!;
    expect(row!.querySelector('.ce-intensity-now')?.textContent).toBe('一般');
    expect([options.hidden, change.getAttribute('aria-expanded')]).toEqual([true, 'false']);
    fireEvent.click(change);
    expect([options.hidden, change.getAttribute('aria-expanded')]).toEqual([false, 'true']);
    fireEvent.click(row!.querySelector('.ce-intensity-beginner') as HTMLElement);
    expect([options.hidden, change.getAttribute('aria-expanded')]).toEqual([true, 'false']);
    expect(document.activeElement).toBe(change);
    expect(onPatch).toHaveBeenCalledWith({ intensityLevel: 'beginner' });
    fireEvent.click(row!.querySelector('.ce-intensity-high-intensity') as HTMLElement);
    expect(onPatch).toHaveBeenCalledWith({ intensityLevel: 'high-intensity' });
    created.unmount();
    cleanup();

    const editPatch = vi.fn();
    renderFields({ mode: 'edit', onPatch: editPatch });
    const editRow = document.getElementById('ce-intensity-row');
    expect(editRow).not.toBeNull();
    fireEvent.click(editRow!.querySelector('.ce-intensity-normal') as HTMLElement);
    expect(editPatch).toHaveBeenCalledWith({ intensityLevel: '' });
  });

  // 測試同步更新（站長 11-30 案 B）：原「照 A 順序」改為新排法；斷言範圍擴大到整張表單（含進階卡內前三項與線上支付卡）。
  it('各列順序照站長 11-30 案 B：必填區 → 私密／費用／社群 → 進階功能（開放報名、早鳥、年齡在最前）→ 封面 → 類型 → 非必要欄位（釋出 → 臨時取消 → 委託人 → 注意事項 → 線上支付）→ 儲存為範本', () => {
    renderFields();
    const expectedIds = [
      'ce-title',
      'ce-sport-picker',
      'ce-date',
      'ce-location',
      'ce-max',
      'ce-region-row',
      'ce-private-event',
      'ce-fee-enabled',
      'ce-social-links-enabled',
      'ce-value-section',
      'ce-reg-open-enabled',
      'ce-early-bird-enabled',
      'ce-age-limit-enabled',
      'ce-optional-section',
      'ce-team-release-hours',
      'ce-late-cancel-hours',
      'ce-delegate-search',
      'ce-notes',
      'ce-pay-teaser',
      'ce-upload-area',
      'ce-type-row',
      'ce-intensity-row',
      'ce-template-name',
    ];
    const elements = expectedIds.map((id) => document.getElementById(id));
    elements.forEach((el, index) => expect(el, expectedIds[index]).not.toBeNull());
    for (let i = 1; i < elements.length; i += 1) {
      const prev = elements[i - 1]!;
      const next = elements[i]!;
      const rel = prev.compareDocumentPosition(next);
      expect(Boolean(rel & Node.DOCUMENT_POSITION_FOLLOWING), `${expectedIds[i - 1]} → ${expectedIds[i]}`).toBe(true);
    }
    // 必填 6 項都在琥珀區內，且區塊有標題可讀；開放報名／年齡在進階卡內。
    const zone = document.querySelector('section.ce-req-zone');
    expect(zone?.getAttribute('aria-labelledby')).toBe('ce-req-title');
    expect(document.getElementById('ce-req-title')?.textContent).toBe('必填');
    for (const id of ['ce-title', 'ce-sport-picker', 'ce-date', 'ce-location', 'ce-max', 'ce-region-row']) {
      expect(zone?.contains(document.getElementById(id)), id).toBe(true);
    }
    const card = document.getElementById('ce-value-section');
    for (const id of ['ce-reg-open-enabled', 'ce-early-bird-enabled', 'ce-age-limit-enabled']) {
      expect(card?.contains(document.getElementById(id)), id).toBe(true);
    }
    expect(zone?.contains(document.getElementById('ce-delegate-search'))).toBe(false);
    // 站長 12-30：這五項收在「非必要欄位」卡內；儲存為範本仍在卡外。
    const optional = document.getElementById('ce-optional-section');
    for (const id of ['ce-team-release-hours', 'ce-late-cancel-hours', 'ce-delegate-search', 'ce-notes', 'ce-pay-teaser']) {
      expect(optional?.contains(document.getElementById(id)), id).toBe(true);
    }
    expect(optional?.contains(document.getElementById('ce-template-name'))).toBe(false);
  });

  it('站長 11-30：每個必填欄位旁仍有紅色「*必填」（運動為「*必選」），長提示句拿掉', () => {
    renderFields();
    const zone = document.querySelector('section.ce-req-zone')!;
    const marks = [...zone.querySelectorAll('.required')].map((el) => [
      el.closest('.ce-row')?.querySelector('label')?.textContent,
      el.textContent,
    ]);
    expect(marks).toEqual([
      ['活動名稱', '*必填'],
      ['運動 / 場景標籤', '*必選'],
      ['活動時間', '*必填'],
      ['活動地點', '*必填'],
      ['總人數上限', '*必填'],
      ['活動地區', '*必填'],
    ]);
    expect(document.querySelectorAll('.required')).toHaveLength(6);
    expect(document.querySelector('.ce-sport-required-tip')).toBeNull();
  });

  it('多日期時報名開放摘要照 A：每場活動開始前 N 日 M 小時 開放（PM 補測）', () => {
    const multiDate = { dates: ['2026-11-01', '2026-11-08'], isMultiDate: true, countText: '已選 2 個日期（上限 30）', onRemove: vi.fn() };
    renderFields({ multiDate, state: { ...createDefaultFormState(), regOpenEnabled: true, regRelDays: '1', regRelHours: '3' } });
    expect(document.querySelector('#ce-reg-open-summary')?.textContent).toBe('報名開放：每場活動開始前 1 日 3 小時 開放');
    cleanup();
    renderFields({ multiDate, state: { ...createDefaultFormState(), regOpenEnabled: true } });
    expect(document.querySelector('#ce-reg-open-summary')?.textContent).toBe('報名開放：未指定提前時間，建立後立即開放報名');
  });

  it('開放報名開關關閉時 onPatch 收到清空日期與時間', () => {
    const onPatch = vi.fn();
    const state: EventFormState = {
      ...createDefaultFormState(),
      regOpenEnabled: true,
      regOpenDate: '2030-01-01',
      regOpenClock: '10:00',
    };
    renderFields({ state, onPatch });
    const toggle = document.getElementById('ce-reg-open-enabled') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    expect(onPatch).toHaveBeenCalledWith({
      regOpenEnabled: false,
      regOpenDate: '',
      regOpenClock: '',
      // 測試同步更新：照 A _handleEventRegOpenToggle 關閉時相對天／時也歸 0（第 3 段）。
      regRelDays: '0',
      regRelHours: '0',
    });
  });

  it('? 開出對應 CE_INFO 標題（地點 →「活動地點」），點「了解」關閉', () => {
    renderFields();
    // 測試同步更新：多了臨時取消時限的「?」（14 → 15）。
    // 站長 11-30：沒有範本時不顯示範本列（-1）；進階功能區改為必傳（+8：費用、俱樂部、性別、私密、分隊、社群、早鳥、GPS）；線上支付卡（+1）→ 23；站長 12-30 已有人數（+1）→ 24。
    expect(document.querySelectorAll('.edu-info-btn')).toHaveLength(24);
    // ASSUMPTION: 地點輸入與其說明按鈕維持在同一個 .ce-row，以欄位鍵定位。
    const locationRow = document.getElementById('ce-location')?.closest('.ce-row');
    const buttons = locationRow?.querySelectorAll<HTMLButtonElement>('.edu-info-btn');
    expect(buttons).toHaveLength(1);
    const locationInfo = locationRow?.querySelector<HTMLButtonElement>('.edu-info-btn');
    if (!locationInfo) throw new Error('缺少活動地點說明按鈕');
    fireEvent.click(locationInfo);
    const title = document.querySelector('.edu-info-dialog-title');
    expect(title?.textContent).toBe('活動地點');
    const closeBtn = document.querySelector('.edu-info-dialog .primary-btn') as HTMLButtonElement;
    expect(closeBtn).not.toBeNull();
    fireEvent.click(closeBtn);
    expect(document.querySelector('.edu-info-dialog')).toBeNull();
  });

  it('封面 previewUrl 有值時出現 has-image 與 <img>', () => {
    renderFields({ cover: makeCover('https://example.com/x.png') });
    const preview = document.getElementById('ce-upload-preview');
    expect(preview?.classList.contains('has-image')).toBe(true);
    const img = preview?.querySelector('img');
    expect(img?.getAttribute('src')).toBe('https://example.com/x.png');
  });

  it('封面選檔呼叫 onPickFile', () => {
    const onPickFile = vi.fn();
    renderFields({ cover: { previewUrl: '', onPickFile } });
    const input = document.getElementById('ce-image') as HTMLInputElement;
    const file = new File(['x'], 'x.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    fireEvent(input, new Event('change', { bubbles: true }));
    expect(onPickFile).toHaveBeenCalledWith(file);
  });

  it('委託人 canManage=false 時輸入停用、沒有 ✕', () => {
    renderFields({
      delegates: {
        ...makeDelegates(),
        canManage: false,
        inputDisabled: true,
        chips: [{ uid: 'u1', name: 'Alice', role: 'user' }],
      },
    });
    const input = document.getElementById('ce-delegate-search') as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(document.querySelector('.ce-delegate-remove')).toBeNull();
  });

  it('委託人 canManage=true 時 ✕ 呼叫 onRemove', () => {
    const onRemove = vi.fn();
    renderFields({
      delegates: {
        ...makeDelegates(),
        canManage: true,
        onRemove,
        chips: [{ uid: 'u1', name: 'Alice', role: 'user' }],
      },
    });
    const removeBtn = document.querySelector('.ce-delegate-remove') as HTMLElement | null;
    expect(removeBtn).not.toBeNull();
    fireEvent.click(removeBtn!);
    expect(onRemove).toHaveBeenCalledWith('u1');
  });

  // 站長 11-30 第 4 項：活動類型由下拉改為按鈕組；選項、順序與送出值照原下拉（play／camp／watch，舊資料多 friendly）。
  it('活動類型按鈕組：三個選項照原下拉順序，點選送出原本的值', () => {
    const onPatch = vi.fn();
    renderFields({ onPatch });
    const row = document.getElementById('ce-type-row')!;
    const radios = [...row.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios.map((el) => el.dataset.type)).toEqual(['play', 'camp', 'watch']);
    expect(radios.map((el) => el.textContent)).toEqual(['PLAY', '教學', '觀賽']);
    expect(row.querySelector('[role="radiogroup"]')?.getAttribute('aria-labelledby')).toBe('ce-type-label');
    expect(radios.map((el) => el.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    for (const value of ['camp', 'watch', 'play']) {
      fireEvent.click(row.querySelector(`[data-type="${value}"]`) as HTMLElement);
      expect(onPatch).toHaveBeenLastCalledWith({ type: value });
    }
  });

  it('state.type === "friendly" 時多一個友誼選項（舊資料）且為已選', () => {
    const state: EventFormState = { ...createDefaultFormState(), type: 'friendly' };
    renderFields({ state });
    const row = document.getElementById('ce-type-row')!;
    const radios = [...row.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios.map((el) => el.dataset.type)).toEqual(['play', 'camp', 'watch', 'friendly']);
    expect(row.querySelector('[data-type="friendly"]')?.getAttribute('aria-checked')).toBe('true');
    expect(row.querySelector('.ce-type-seg--4')).not.toBeNull();
  });
});

describe('站長 12-30 建立活動簡化', () => {
  it('總人數上限的 ? 說明寫明包含已經約好的人', () => {
    renderFields();
    fireEvent.click(document.getElementById('ce-max')!.closest('.ce-row')!.querySelector('.edu-info-btn')!);
    expect(document.querySelector('.edu-info-dialog-title')?.textContent).toBe('總人數上限');
    expect(document.querySelector('.edu-info-dialog')?.textContent).toContain('包含你已經約好的人');
  });

  it.each(['0', '-1'])('總人數 %s（不限）時不顯示可開放報名幾人', (max) => {
    renderFields({ state: { ...createDefaultFormState(), max } });
    expect(document.querySelector('.ce-preset-open')?.textContent).toBe('');
  });

  it('已有人數：右側即時算可開放報名；等於或大於總人數時顯示怎麼改', () => {
    renderFields({ state: { ...createDefaultFormState(), max: '24', presetCount: '16' } });
    expect(document.querySelector('.ce-preset-open')?.textContent).toBe('可開放報名8 人');
    expect(document.getElementById('ce-preset-error')).toBeNull();
    cleanup();
    for (const presetCount of ['24', '30']) {
      renderFields({ state: { ...createDefaultFormState(), max: '24', presetCount } });
      expect(document.querySelector('.ce-preset-open')?.textContent).toBe('可開放報名0 人');
      expect(document.getElementById('ce-preset-error')?.textContent).toBe('已有人數要比總人數少，至少留 1 個名額');
      expect(document.getElementById('ce-preset')?.getAttribute('aria-invalid')).toBe('true');
      cleanup();
    }
  });

  it('已有人數超過 999 顯示上限；課程連動活動不顯示這一欄', () => {
    const state = { ...createDefaultFormState(), max: '2000', presetCount: '1000' };
    renderFields({ state });
    expect(document.getElementById('ce-preset-error')?.textContent).toBe('已有人數最多 999 人');
    cleanup();
    renderFields({ state, hidePreset: true });
    expect(document.getElementById('ce-preset')).toBeNull();
    expect(document.getElementById('ce-max')).not.toBeNull();
  });

  it('地點看不出地區：離開地點欄才提示；選好地區、或編輯舊活動都不提示', () => {
    const state = { ...createDefaultFormState(), location: '大安運動中心' };
    const { props, rerender } = renderFields({ state });
    const hint = () => document.getElementById('ce-region-unknown')?.textContent ?? null;
    expect(hint()).toBe('看不出在哪個地區，請選擇');
    act(() => document.getElementById('ce-location')!.focus());
    expect(hint()).toBeNull();
    act(() => document.getElementById('ce-location')!.blur());
    expect(hint()).toBe('看不出在哪個地區，請選擇');
    rerender(<EventFormFields {...props} state={{ ...state, region: '北部', cities: ['台北市'] }} />);
    expect(hint()).toBeNull();
    expect(document.querySelector('.ce-cities-toggle')?.textContent).toBe('台北市');
    rerender(<EventFormFields {...props} mode="edit" state={{ ...state, auto: null }} />);
    expect(hint()).toBeNull();
  });

  it('名稱清空後離開欄位才補回自動名稱；編輯時不補', () => {
    const onPatch = vi.fn();
    const { props, rerender } = renderFields({ onPatch, state: { ...createDefaultFormState(), title: '' } });
    act(() => { document.getElementById('ce-title')!.focus(); document.getElementById('ce-title')!.blur(); });
    expect(onPatch).toHaveBeenCalledWith({});
    onPatch.mockClear();
    rerender(<EventFormFields {...props} mode="edit" state={{ ...createDefaultFormState(), title: '', auto: null }} />);
    act(() => { document.getElementById('ce-title')!.focus(); document.getElementById('ce-title')!.blur(); });
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('費用、私密、社群開著不算進「已設 N 項」', () => {
    const state = { ...createDefaultFormState(), feeEnabled: true, privateEvent: true, socialLinksEnabled: true };
    renderFields({ state });
    expect(document.querySelector('#ce-value-section-title .ce-addon-count')).toBeNull();
  });

  it('注意事項灰字', () => {
    renderFields();
    expect((document.getElementById('ce-notes') as HTMLTextAreaElement).placeholder.replace('\n', '')).toBe('可註明已有幾人、最少幾人成團、下雨是否取消');
  });
});

describe('團隊預留自動釋出列', () => {
  const NOW = Date.parse('2026-06-01T10:00:00+08:00');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const select = (): HTMLSelectElement => document.getElementById('ce-team-release-hours') as HTMLSelectElement;
  const note = (): Element | null => document.getElementById('ce-team-release-note');

  it('放在總人數上限下面；選項與預設 12、時間充裕不顯示提示', () => {
    renderFields({ state: { ...createDefaultFormState(), dateVal: '2026-06-05' } });
    const max = document.getElementById('ce-max')!;
    expect(Boolean(max.compareDocumentPosition(select()) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Array.from(select().options).map(option => option.textContent)).toEqual([
      '不自動釋出', '開始前 3 小時', '開始前 6 小時', '開始前 12 小時', '開始前 24 小時', '開始前 48 小時', '開始前 72 小時',
    ]);
    expect(select().value).toBe('12');
    expect(select().disabled).toBe(false);
    expect(note()).toBeNull();
  });

  it('剩 11 小時自動降到 6；不足 3 小時落到不自動釋出', () => {
    renderFields({ state: { ...createDefaultFormState(), dateVal: '2026-06-01', startTime: '21:00' } });
    expect(select().value).toBe('6');
    expect(note()?.textContent).toBe('距開始剩 11 小時，已改為開始前 6 小時');
    cleanup();
    renderFields({ state: { ...createDefaultFormState(), dateVal: '2026-06-01', startTime: '12:00' } });
    expect(select().value).toBe('0');
    expect(note()?.textContent).toBe('距開始不足 3 小時，預設不自動釋出');
  });

  it('手動選擇送出 hours 並標記非自動；手動超過剩餘時間顯示 warning', () => {
    const startMs = NOW + 5 * 3_600_000 + 10 * 60_000;
    const onPatch = vi.fn();
    const state = {
      ...createDefaultFormState(),
      dateVal: formatTaipei(startMs, 'YYYY-MM-DD'),
      startTime: formatTaipei(startMs, 'HH:mm'),
    };
    renderFields({ state, onPatch });
    // preact testing-library 的 fireEvent.change 在 compat 下會改送 input；select 需原生 change（同 use-team-reservation.test）。
    select().value = '12';
    fireEvent(select(), new Event('change', { bubbles: true }));
    expect(onPatch).toHaveBeenCalledWith({ teamReservationReleaseHours: 12, teamReservationReleaseAuto: false });
    cleanup();
    renderFields({ state: { ...state, teamReservationReleaseHours: 12, teamReservationReleaseAuto: false } });
    expect(select().value).toBe('12');
    expect(note()?.textContent).toBe('距開始已不足 12 小時，儲存後會立即釋出');
    expect((note() as HTMLElement).style.color).toBe('var(--warning)');
  });

  it('編輯時把開始時間改近、變成「儲存後會立即釋出」：收折卡自動打開，之後仍可自行收合', () => {
    const at = (hours: number) => ({
      dateVal: formatTaipei(NOW + hours * 3_600_000, 'YYYY-MM-DD'), startTime: formatTaipei(NOW + hours * 3_600_000, 'HH:mm'),
    });
    const base = { ...createDefaultFormState(), eventId: 'e1', teamReservationReleaseAuto: false, teamReservationReleaseHours: 12 };
    const card = () => document.getElementById('ce-optional-section') as HTMLDetailsElement;
    const { props, rerender } = renderFields({ mode: 'edit', state: { ...base, ...at(48) } });
    expect(card().open).toBe(false);
    rerender(<EventFormFields {...props} state={{ ...base, ...at(5) }} />);
    expect(note()?.textContent).toBe('距開始已不足 12 小時，儲存後會立即釋出');
    expect(card().open).toBe(true);
    card().open = false;
    rerender(<EventFormFields {...props} state={{ ...base, ...at(5), title: '改名' }} />);
    expect(card().open).toBe(false);
  });

  it('臨時取消時限：預設 2、選項順序與文字照預覽、改選回傳數字（含 0）', () => {
    const onPatch = vi.fn();
    renderFields({ state: createDefaultFormState(), onPatch });
    const lc = document.getElementById('ce-late-cancel-hours') as HTMLSelectElement;
    expect(lc.value).toBe('2');
    expect([...lc.options].map(option => option.textContent)).toEqual([
      // 站長 12-30：與團隊預留並排，文字縮短才不截字（完整意思在標題與 ? 說明）。
      '開始前 2 小時', '不設定', '開始前 3 小時', '開始前 6 小時', '開始前 12 小時', '開始前 24 小時', '開始前 48 小時',
    ]);
    lc.value = '0';
    fireEvent(lc, new Event('change', { bubbles: true }));
    expect(onPatch).toHaveBeenCalledWith({ lateCancelHours: 0 });
  });

  it('編輯舊活動顯示不自動釋出；已釋出時鎖住並說明', () => {
    renderFields({
      mode: 'edit',
      state: { ...createDefaultFormState(), eventId: 'e1', dateVal: '2026-06-01', startTime: '21:00', teamReservationReleaseHours: 0, teamReservationReleaseAuto: false },
    });
    expect(select().value).toBe('0');
    expect(note()).toBeNull();
    cleanup();
    renderFields({
      mode: 'edit',
      state: {
        ...createDefaultFormState(),
        eventId: 'e2',
        dateVal: '2026-06-01',
        startTime: '21:00',
        teamReservationReleaseHours: 12,
        teamReservationReleaseAuto: false,
        teamReservationReleased: true,
      },
    });
    expect(select().disabled).toBe(true);
    expect(select().value).toBe('12');
    expect(note()?.textContent).toBe('已釋出（每場只執行一次；之後手動預留不會再自動釋出）');
  });
});

describe('站長 11-30 表單重排（案 B）', () => {
  it('縣市收成一顆「N 個縣市」，點了才展開勾選框，再點收起', () => {
    renderFields({ state: { ...createDefaultFormState(), region: '中部', cities: ['苗栗縣', '台中市'] } });
    const toggle = document.querySelector<HTMLButtonElement>('.ce-cities-toggle')!;
    expect(toggle.textContent).toBe('2 個縣市');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('ce-region-cities');
    expect(document.querySelectorAll('input[name="ce-region-city"]')).toHaveLength(0);
    // 站長 12-30：和四個地區同一行；圓點收起來但 radio 還在，選中另有勾號。
    expect(toggle.parentElement).toBe(document.getElementById('ce-region-radios')!.parentElement);
    expect(document.querySelectorAll('input[type="radio"][name="ce-region"]')).toHaveLength(4);
    expect([...document.querySelectorAll('.ce-region-opt.is-checked')].map((el) => el.textContent)).toEqual(['中部']);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const cities = [...document.querySelectorAll<HTMLInputElement>('input[name="ce-region-city"]')];
    expect(cities.map((c) => [c.value, c.checked])).toEqual([
      ['台中市', true], ['苗栗縣', true], ['彰化縣', false], ['南投縣', false], ['雲林縣', false],
    ]);
    fireEvent.click(toggle);
    expect(document.querySelectorAll('input[name="ce-region-city"]')).toHaveLength(0);
  });

  it('GPS 沒開時地點下方的座標列整列不顯示；GPS 開著照常顯示', () => {
    renderFields({ location: { ...makeLocation(), statusText: 'GPS功能未開啟', statusState: 'disabled', buttonDisabled: true, buttonLooksDisabled: true } });
    expect(document.getElementById('ce-location')).not.toBeNull();
    expect(document.getElementById('ce-location-status')).toBeNull();
    expect(document.getElementById('ce-location-btn')).toBeNull();
    cleanup();
    renderFields();
    expect(document.getElementById('ce-location-status')?.textContent).toBe('尚未設定地圖座標');
    expect(document.getElementById('ce-location-btn')).not.toBeNull();
  });

  it('封面縮成一列，不再顯示建議尺寸', () => {
    renderFields();
    expect(document.getElementById('ce-upload-area')?.closest('.ce-row')?.classList.contains('ce-cover-compact')).toBe(true);
    expect(document.querySelector('.ce-upload-hint')).toBeNull();
    expect(document.querySelector('.ce-upload-text')?.textContent).toBe('點擊上傳圖片');
  });

  it('開放報名時間：一句話說明常駐；摘要只在開啟時顯示；? 彈窗拿掉叫人開早鳥的最後一句', () => {
    renderFields();
    const row = document.getElementById('ce-reg-open-enabled')!.closest('.ce-row')!;
    expect(row.querySelector('.ce-addon-desc')?.textContent).toBe('開啟後可指定報名開始時間，時間到自動開放。');
    expect(document.getElementById('ce-reg-open-summary')).toBeNull();
    expect(document.getElementById('ce-reg-open-hint')).toBeNull();
    expect(document.getElementById('ce-reg-open-early-bird-hint')).toBeNull();
    fireEvent.click(row.querySelector('.edu-info-btn')!);
    const body = document.querySelector('.edu-info-dialog-body')!;
    expect(body.textContent).toContain('多日期模式下可設「活動開始前 N 天 N 時」，系統會自動為每場計算各自的開放時間。');
    expect(body.textContent).not.toContain('早鳥');
    cleanup();
    renderFields({ state: { ...createDefaultFormState(), regOpenEnabled: true, regOpenDate: '2030-01-02', regOpenClock: '20:00' } });
    expect(document.getElementById('ce-reg-open-summary')?.textContent).toBe('報名開放：2030/01/02 20:00 後可報名');
    expect(document.querySelector('#ce-reg-open-enabled')?.closest('.ce-row')?.querySelector('.ce-addon-desc')?.textContent)
      .toBe('開啟後可指定報名開始時間，時間到自動開放。');
  });

  it('年齡限制旁的說明文字保留（標題旁與下方各一句）', () => {
    renderFields();
    const row = document.getElementById('ce-age-limit-enabled')!.closest('.ce-row')!;
    expect(row.querySelector('.ce-label-row')?.textContent).toContain('年齡限制（歲以上，0 為不限）');
    expect(row.querySelector('.ce-field-note')?.textContent).toBe('開啟後填寫最低年齡；關閉送出 0 表示不限。');
  });

  it('進階功能與私密／費用／社群卡的開關各有一句話說明（早鳥與預留項目沒有）', () => {
    renderFields();
    const descOf = (id: string): string | null | undefined =>
      document.getElementById(id)?.closest('.ce-row')?.querySelector('.ce-addon-desc')?.textContent;
    expect({
      regOpen: descOf('ce-reg-open-enabled'),
      fee: descOf('ce-fee-enabled'),
      teamOnly: descOf('ce-team-only'),
      gender: descOf('ce-gender-restriction-enabled'),
      private: descOf('ce-private-event'),
      teamSplit: descOf('ce-team-split-enabled'),
      social: descOf('ce-social-links-enabled'),
      gps: descOf('ce-gps-enabled'),
      earlyBird: descOf('ce-early-bird-enabled'),
    }).toEqual({
      regOpen: '開啟後可指定報名開始時間，時間到自動開放。',
      fee: '開啟後填寫每人費用。',
      teamOnly: '只讓指定俱樂部的成員報名。',
      gender: '只限選定性別報名，沒填性別的人不能報名。',
      private: '開啟後僅限連結可見。',
      teamSplit: '報名時把參加者分成 2～4 隊，用顏色區分。',
      social: '可加入群組或粉專連結，最多 5 筆。',
      gps: '開啟後可為場地設定準確座標。',
      earlyBird: undefined,
    });
    // 原本的長說明不再出現（改成上面的一句話）。
    const text = document.getElementById('ce-value-section')?.textContent ?? '';
    expect(text).not.toContain('非必選；開啟後僅限所選性別報名');
    expect(text).not.toContain('開啟後活動不會顯示在列表中，僅能透過分享連結查看');
    for (const row of document.querySelectorAll('.ce-value-reserved')) {
      expect(row.querySelector('.ce-addon-desc')).toBeNull();
    }
  });

  it('進階功能按鈕：款式一（星芒圖示＋「加碼」）；收合時顯示已開啟幾項', () => {
    renderFields();
    const summary = document.getElementById('ce-value-section-title')!;
    expect(summary.querySelector('.ce-addon-icon svg')).not.toBeNull();
    expect(summary.querySelector('.ce-addon-name')?.textContent).toBe('進階功能');
    expect(summary.querySelector('.ce-addon-badge')?.textContent).toBe('加碼');
    expect(summary.querySelector('.ce-addon-count')).toBeNull();
    cleanup();
    renderFields({
      mode: 'edit',
      state: {
        ...createDefaultFormState(), eventId: 'e1', regOpenEnabled: true, regOpenDate: '2030-01-02', regOpenClock: '20:00',
        ageLimitEnabled: true, minAge: '12', earlyBirdEnabled: true, earlyBirdCost: '30', feeEnabled: true, fee: '150',
      },
    });
    expect(document.querySelector('#ce-value-section-title .ce-addon-count')?.textContent).toBe('已設 3 項'); // 費用 12-30 移出，不計
    expect((document.getElementById('ce-value-section') as HTMLDetailsElement).open).toBe(false);
  });

  describe('非必要欄位收折卡（站長 12-30）', () => {
    const count = (): string | null => document.querySelector('#ce-optional-section-title .ce-addon-count')?.textContent ?? null;
    const chip = { uid: 'u1', name: '小明', role: 'user' };

    it('線條圖示＋「非必要欄位」＋「選填」；新建與編輯都預設收合，沒動過不顯示數量', () => {
      renderFields();
      const summary = document.getElementById('ce-optional-section-title')!;
      expect(summary.tagName).toBe('SUMMARY');
      expect(summary.querySelector('.ce-addon-icon svg')).not.toBeNull();
      expect(summary.querySelector('.ce-addon-name')?.textContent).toBe('非必要欄位');
      expect(summary.querySelector('.ce-addon-badge')?.textContent).toBe('選填');
      expect(count()).toBeNull();
      expect((document.getElementById('ce-optional-section') as HTMLDetailsElement).open).toBe(false);
      cleanup();
      renderFields({ mode: 'edit', state: { ...createDefaultFormState(), eventId: 'e1' } });
      expect((document.getElementById('ce-optional-section') as HTMLDetailsElement).open).toBe(false);
      expect(count()).toBeNull();
    });

    it('改過或填過的才算：四項都設＝4，支付預告不算；空白注意事項不算', () => {
      renderFields({
        mode: 'edit',
        state: {
          ...createDefaultFormState(), eventId: 'e1', teamReservationReleaseAuto: false, teamReservationReleaseHours: 24,
          lateCancelHours: 0, notes: '帶水',
        },
        delegates: { ...makeDelegates(), chips: [chip] },
      });
      expect(count()).toBe('已設 4 項');
      expect((document.getElementById('ce-optional-section') as HTMLDetailsElement).open).toBe(false);
      cleanup();
      renderFields({ state: { ...createDefaultFormState(), notes: '  \n' } });
      expect(count()).toBeNull();
    });

    it('釋出時數：系統自動帶的值與手動選回預設都不算；編輯時跟建立當下的預設比', () => {
      const soon = Date.now() + 5 * 3_600_000 + 60_000;
      const near = { dateVal: formatTaipei(soon, 'YYYY-MM-DD'), startTime: formatTaipei(soon, 'HH:mm') };
      renderFields({ state: { ...createDefaultFormState(), ...near } });
      expect((document.getElementById('ce-team-release-hours') as HTMLSelectElement).value).toBe('3');
      expect(count()).toBeNull();
      cleanup();
      renderFields({ state: { ...createDefaultFormState(), teamReservationReleaseAuto: false, teamReservationReleaseHours: 12 } });
      expect(count()).toBeNull();
      cleanup();
      const edit = { ...createDefaultFormState(), eventId: 'e1', teamReservationReleaseAuto: false, teamReservationReleaseHours: 0 };
      renderFields({ mode: 'edit', state: edit, releaseHoursBaseline: 0 });
      expect(count()).toBeNull();
      cleanup();
      renderFields({ mode: 'edit', state: edit, releaseHoursBaseline: 12 });
      expect(count()).toBe('已設 1 項');
    });
  });

  it('範本：沒有範本時整列不出現；有範本時放在最上面（必填區之前）', () => {
    const view = {
      templates: [] as { id: string; name: string }[], loading: false, onLoad: vi.fn(), onDelete: vi.fn(),
      saveName: '', onSaveNameChange: vi.fn(), onSave: vi.fn(),
    };
    renderFields({ templates: view });
    expect(document.getElementById('ce-template-area')).toBeNull();
    expect(document.body.textContent).not.toContain('尚無範本');
    expect(document.getElementById('ce-template-name')).not.toBeNull();
    cleanup();
    renderFields({ templates: { ...view, templates: [{ id: 't1', name: '週三夜踢' }] } });
    const area = document.getElementById('ce-template-area')!;
    const zone = document.querySelector('section.ce-req-zone')!;
    expect(Boolean(area.compareDocumentPosition(zone) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(area.textContent).toContain('週三夜踢');
  });

  it('iPhone App 內不顯示線上支付預告卡，前一區仍在', () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile/15E148 ToosterXiOS/1.0');
    try {
      renderFields();
      expect(document.getElementById('ce-pay-teaser')).toBeNull();
      expect(document.getElementById('ce-location')).toBeTruthy();
      expect(document.getElementById('ce-optional-section')?.contains(document.getElementById('ce-notes'))).toBe(true);
    } finally {
      ua.mockRestore();
    }
  });

  // 測試同步更新（站長 12-02 線上支付預留畫面）：用字一律「籌劃中」，取代「尚未開放」與說明窗標題「規劃中」。
  it('線上支付預告卡：總開關與五個子開關都不可切換、讀屏讀得出「籌劃中」、展開與 ? 不寫任何欄位', () => {
    const onPatch = vi.fn();
    renderFields({ onPatch });
    const card = document.getElementById('ce-pay-teaser')!;
    // 在非必要欄位卡內（站長 12-30），不在進階功能卡內。
    expect(document.getElementById('ce-value-section')?.contains(card)).toBe(false);
    const inputs = [...card.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(inputs).toHaveLength(6);
    expect(inputs.every((el) => el.disabled && !el.checked)).toBe(true);
    expect(inputs.map((el) => el.getAttribute('aria-label'))).toEqual([
      '線上支付（籌劃中）',
      'LINE Pay（籌劃中）', '信用卡（籌劃中）', '網銀轉帳（籌劃中）', '虛擬幣（籌劃中）', '第三方支付（籌劃中）',
    ]);
    const list = document.getElementById('ce-pay-list')!;
    expect(list.getAttribute('aria-label')).toBe('預計支援的付款方式（籌劃中）');
    expect(list.hidden).toBe(true);
    expect(card.querySelectorAll('.ce-pay-item-icon svg')).toHaveLength(5);
    const expand = document.getElementById('ce-pay-expand')!;
    expect(expand.textContent).toBe('線上支付籌劃中');
    fireEvent.click(expand);
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    expect(list.hidden).toBe(false);
    // 開關沒有綁任何處理：就算收到 change（例如被程式誤觸）也不會寫入表單。
    for (const el of inputs) fireEvent(el, new Event('change', { bubbles: true }));
    fireEvent.click(card.querySelector('.edu-info-btn')!);
    expect(document.querySelector('.edu-info-dialog-title')?.textContent).toBe('線上支付（籌劃中）');
    expect([...document.querySelectorAll('.edu-info-dialog-body p')].map((p) => p.textContent)).toEqual([
      '開放後，參加者報名時可以直接線上付費，主辦人不用再逐筆對帳。',
      '預計支援：LINE Pay、信用卡、網銀轉帳、虛擬幣、第三方支付。',
      '目前籌劃中；實際支援的付款方式與開放時間，以正式公告為準。',
    ]);
    fireEvent.click(document.querySelector('.edu-info-dialog .primary-btn')!);
    expect(document.querySelector('.edu-info-dialog')).toBeNull();
    fireEvent.click(expand);
    expect(list.hidden).toBe(true);
    expect(onPatch).not.toHaveBeenCalled();
  });
});
