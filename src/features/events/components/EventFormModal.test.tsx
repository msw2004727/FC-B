import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tallied = vi.hoisted(() => [] as string[]);
vi.mock('@/core/tally', async (original) => ({
  ...(await original<typeof import('@/core/tally')>()),
  tally: (key: string) => { tallied.push(key); },
}));
beforeEach(() => { tallied.length = 0; });
import { _setDictLoaderForTest, initLocale, setLocale, t } from '@/i18n/i18n';
import type { ViewerView } from '@/features/profile/data/viewer';
import type { EventDoc } from '../data/types';
import type { DirectoryUser } from '../data/user-directory';
import type { useCoverUpload } from './event-form/use-cover-upload';
import type { useDelegatePicker } from './event-form/use-delegate-picker';
import type { useTeamOnlyPicker } from './event-form/use-team-only-picker';
import type { EventFormFields } from './event-form/EventFormFields';
import type { EventFormAddonState } from './event-form/form-types';
import zhTW from '../locales/zh-TW.json';
import * as eventCreateMod from '../data/event-create';
import { EventFormModal } from './EventFormModal';
import type { EventFormPreset } from './EventFormModal';
import { createDefaultFormState } from '../data/event-form-model';

const mocks = vi.hoisted(() => ({
  cover: null as ReturnType<typeof useCoverUpload> | null,
  delegates: null as ReturnType<typeof useDelegatePicker> | null,
  coverReset: vi.fn(),
  delegateReset: vi.fn(),
  verify: vi.fn<ReturnType<typeof useDelegatePicker>['verifyForSubmit']>(),
  toast: vi.fn(),
  releaseBack: vi.fn(),
  onBack: null as (() => boolean) | null,
  notify: vi.fn(async () => 1),
  recipients: vi.fn(async (_docId: string) => ['U_reg_1']),
  users: [] as DirectoryUser[],
  loadDirectory: vi.fn<(...args: unknown[]) => Promise<boolean>>(),
  teamOnly: null as ReturnType<typeof useTeamOnlyPicker> | null,
  teamInput: null as Parameters<typeof useTeamOnlyPicker>[0] | null,
  teamReset: vi.fn<ReturnType<typeof useTeamOnlyPicker>['reset']>(),
  teamValidate: vi.fn<ReturnType<typeof useTeamOnlyPicker>['validateForSubmit']>(),
  teamResolve: vi.fn<ReturnType<typeof useTeamOnlyPicker>['resolveSelection']>(),
  fields: null as Parameters<typeof EventFormFields>[0] | null,
  templateList: [] as unknown[],
}));

vi.mock('@/ui/Toast', () => ({
  toast: { show: mocks.toast, clear: vi.fn() },
}));

vi.mock('@/core/overlay-back', () => ({
  // 疊加：日期面板（站長 12-01）開在表單上面，關掉後返回鍵要回到表單那一層。
  pushOverlay: vi.fn((callback: () => boolean) => {
    const previous = mocks.onBack;
    mocks.onBack = callback;
    return () => {
      if (mocks.onBack !== callback) return mocks.releaseBack();
      mocks.onBack = previous;
      return mocks.releaseBack();
    };
  }),
}));

vi.mock('./event-form/use-cover-upload', () => ({
  useCoverUpload: () => {
    if (!mocks.cover) throw new Error('missing cover mock');
    return mocks.cover;
  },
}));

vi.mock('./event-form/use-delegate-picker', () => ({
  useDelegatePicker: () => {
    if (!mocks.delegates) throw new Error('missing delegate mock');
    return mocks.delegates;
  },
}));

vi.mock('./event-form/use-team-only-picker', () => ({
  useTeamOnlyPicker: (input: Parameters<typeof useTeamOnlyPicker>[0]) => {
    mocks.teamInput = input;
    if (!mocks.teamOnly) throw new Error('missing team picker mock');
    return mocks.teamOnly;
  },
}));

vi.mock('./event-form/EventFormFields', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./event-form/EventFormFields')>();
  return {
    ...actual,
    EventFormFields: (props: Parameters<typeof EventFormFields>[0]) => {
      mocks.fields = props;
      return <actual.EventFormFields {...props} />;
    },
  };
});

vi.mock('../data/event-create', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/event-create')>();
  return {
    ...actual,
    newEventId: vi.fn(() => 'ce_fixed_id_001'),
    createEvent: vi.fn(),
    createEventsBatch: vi.fn(),
    updateEventBasics: vi.fn(),
  };
});

vi.mock('../data/event-change-notify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/event-change-notify')>();
  return {
    ...actual,
    loadEventNotifyRecipientUids: mocks.recipients,
    notifyEventChanged: mocks.notify,
  };
});

vi.mock('../data/user-directory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/user-directory')>();
  return {
    ...actual,
    getUserDirectory: () => mocks.users,
    loadUserDirectory: mocks.loadDirectory,
  };
});

// 測試同步更新（第 3 段）：開表單會載入範本，替身回空清單，避免 jsdom 連 Firestore 失敗而多出 toast。
vi.mock('../data/event-templates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/event-templates')>();
  return {
    ...actual,
    // 退修 1：早鳥範本測試要能放範本；預設仍是空清單。
    loadEventTemplates: async () => mocks.templateList,
  };
});

const TEST_VIEWER = {
  uid: 'u_host_1',
  displayName: '測試團主',
  role: 'coach',
  roleLevel: 2,
  capabilities: ['user.activity.basic_create', 'user.activity.delegate_assign'],
  teamIds: new Set<string>(),
  hasPermission: () => true,
  permissionSources: {
    rolePermissions: ['activity.manage.entry', 'event.create', 'event.edit_self'],
    userGrants: [],
    customRoles: [],
  },
} as unknown as ViewerView;

describe('EventFormModal optional preset', () => {
  const preset: EventFormPreset = {
    teamIds: ['tm_test_1'],
    teamNames: ['測試俱樂部'],
    sportTag: 'badminton',
  };

  function fields(): Parameters<typeof EventFormFields>[0] {
    if (!mocks.fields) throw new Error('missing rendered fields');
    return mocks.fields;
  }

  // ASSUMPTION: 附件未提供欄位 DOM selector；沿用既有 fields spy 驗證
  // checkbox 與 sportTag 收到的受控值，並透過實際 onPatch 模擬使用者修改。
  // mock 初始化沿用本測試檔既有的 beforeEach。
  it('建立表單關掉或卸載時各通知一次計次結束；開著時與編輯表單不通知', () => {
    const show = (open: boolean, mode: 'create' | 'edit' = 'create') => (
      <EventFormModal open={open} mode={mode} viewer={TEST_VIEWER} onClose={vi.fn()} onSaved={vi.fn()} />
    );
    const ends = (): number => tallied.filter((key) => key === 'ad_end').length;
    const view = render(show(true));
    view.rerender(show(true));
    expect(ends()).toBe(0);
    view.rerender(show(false));
    expect(ends()).toBe(1);
    view.rerender(show(true));
    view.unmount();
    expect(ends()).toBe(2);
    render(show(true, 'edit')).unmount();
    expect(ends()).toBe(2);
  });

  it('未傳 preset 的 create 保留全部預設值', () => {
    render(
      <EventFormModal
        open
        mode="create"
        viewer={TEST_VIEWER}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    expect(fields().state).toEqual(createDefaultFormState());
    expect(fields().state.teamOnly).toBe(false);
    expect(fields().state.sportTag).toBe('');
    expect(mocks.teamReset).toHaveBeenLastCalledWith([], []);
  });

  it('create 只預選三個欄位，開啟期間更換 preset 不覆蓋輸入', () => {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const view = render(
      <EventFormModal
        open
        mode="create"
        viewer={TEST_VIEWER}
        preset={preset}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
    expect(fields().state).toEqual({
      ...createDefaultFormState(),
      teamOnly: true,
      teamOnlyTeamIds: ['tm_test_1'],
      sportTag: 'badminton',
    });
    expect(mocks.teamReset).toHaveBeenLastCalledWith(
      ['tm_test_1'],
      ['測試俱樂部'],
    );

    act(() => {
      fields().onPatch({ title: '使用者輸入標題' });
    });
    const resetCalls = mocks.teamReset.mock.calls.length;
    const nextPreset: EventFormPreset = {
      teamIds: ['tm_test_2'],
      teamNames: ['另一俱樂部'],
      sportTag: 'football',
    };
    view.rerender(
      <EventFormModal
        open
        mode="create"
        viewer={TEST_VIEWER}
        preset={nextPreset}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
    expect(fields().state.title).toBe('使用者輸入標題');
    expect(fields().state.teamOnly).toBe(true);
    expect(fields().state.teamOnlyTeamIds).toEqual(['tm_test_1']);
    expect(fields().state.sportTag).toBe('badminton');
    expect(mocks.teamReset).toHaveBeenCalledTimes(resetCalls);

    view.rerender(
      <EventFormModal
        open={false}
        mode="create"
        viewer={TEST_VIEWER}
        preset={nextPreset}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
    view.rerender(
      <EventFormModal
        open
        mode="create"
        viewer={TEST_VIEWER}
        preset={nextPreset}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
    expect(fields().state.title).toBe('');
    expect(fields().state.teamOnlyTeamIds).toEqual(['tm_test_2']);
    expect(fields().state.sportTag).toBe('football');
    expect(mocks.teamReset).toHaveBeenLastCalledWith(
      ['tm_test_2'],
      ['另一俱樂部'],
    );
  });

  it('edit 傳 preset 不改變既有活動初始值或 picker reset', () => {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const view = render(
      <EventFormModal
        open
        mode="edit"
        existing={EXISTING}
        viewer={TEST_VIEWER}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
    const baseline = {
      ...fields().state,
      teamOnlyTeamIds: [...fields().state.teamOnlyTeamIds],
    };
    const baselineReset = mocks.teamReset.mock.calls.at(-1);
    expect(baselineReset).toBeDefined();
    const resetCalls = mocks.teamReset.mock.calls.length;

    view.rerender(
      <EventFormModal
        open={false}
        mode="edit"
        existing={EXISTING}
        viewer={TEST_VIEWER}
        preset={preset}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
    view.rerender(
      <EventFormModal
        open
        mode="edit"
        existing={EXISTING}
        viewer={TEST_VIEWER}
        preset={preset}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
    expect(fields().state).toEqual(baseline);
    expect(mocks.teamReset).toHaveBeenCalledTimes(resetCalls + 1);
    expect(mocks.teamReset.mock.calls.at(-1)).toEqual(baselineReset);
  });
});

const EXISTING = {
  id: 'ce_edit_99',
  _docId: 'document_edit_99',
  creatorUid: 'u_host_1',
  title: '既有活動名稱',
  type: 'camp',
  location: '台中市運動場',
  date: '2026/08/20 10:00~12:00',
  max: 30,
  current: 10,
  minAge: 15,
  notes: '既有注意事項',
  sportTag: 'basketball',
  regionEnabled: true,
  region: '中部',
  cities: ['台中市'],
  image: 'https://example.test/old-cover.jpg',
  delegates: [{ uid: 'delegate_a', name: '既有委託人' }],
} as unknown as EventDoc;

function flattenDict(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(out, flattenDict(value as Record<string, unknown>, path));
    } else {
      out[path] = String(value);
    }
  }
  return out;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const result = document.querySelector<T>(selector);
  if (!result) throw new Error(`missing element: ${selector}`);
  return result;
}

function renderForm(options: {
  mode?: 'create' | 'edit';
  existing?: EventDoc;
  viewer?: ViewerView;
  initialIntensity?: '' | 'beginner' | 'high-intensity';
  onClose?: () => void;
  onSaved?: (result: {
    mode: 'create' | 'edit';
    eventId: string;
    title: string;
    count: number;
  }) => void;
} = {}) {
  return render(
    <EventFormModal
      open
      mode={options.mode ?? 'create'}
      existing={options.existing}
      viewer={options.viewer ?? TEST_VIEWER}
      initialIntensity={options.initialIntensity}
      onClose={options.onClose ?? (() => undefined)}
      onSaved={options.onSaved ?? (() => undefined)}
    />,
  );
}

/**
 * 站長 12-01：活動日期改用自製面板（可複選，按 ✓ 才套用）。
 * 開面板 → 用 PageDown（加 Shift＝跨年）翻到目標月份 → 點日子 → 按 ✓。
 */
async function pickDates(...isos: string[]): Promise<void> {
  await act(async () => { fireEvent.click(element('#ce-date')); });
  for (const iso of isos) {
    const grid = element('#ce-date-sheet .cedp-grid');
    const shown = grid.querySelector<HTMLElement>('[data-date]')?.dataset.date ?? '';
    const months = (Number(iso.slice(0, 4)) - Number(shown.slice(0, 4))) * 12
      + (Number(iso.slice(5, 7)) - Number(shown.slice(5, 7)));
    await act(async () => {
      for (let i = 0; i < Math.floor(Math.abs(months) / 12); i += 1) {
        fireEvent.keyDown(grid, { key: months > 0 ? 'PageDown' : 'PageUp', shiftKey: true });
      }
      for (let i = 0; i < Math.abs(months) % 12; i += 1) {
        fireEvent.keyDown(grid, { key: months > 0 ? 'PageDown' : 'PageUp' });
      }
    });
    await act(async () => { fireEvent.click(element(`#ce-date-sheet [data-date="${iso}"]`)); });
  }
  await act(async () => { fireEvent.click(element('#ce-date-sheet .cedp-done')); });
}

async function fillCreate(): Promise<void> {
  await act(async () => {
    fireEvent.input(element('#ce-title'), { target: { value: '週六足球團' } });
    fireEvent.input(element('#ce-location'), { target: { value: '大安森林公園' } });
    // 站長 12-01 起新建不預填時間，要自己選。
    fireEvent.input(element('#ce-time-start'), { target: { value: '14:00' } });
    fireEvent.input(element('#ce-time-end'), { target: { value: '16:00' } });
  });
  await pickDates('2099-12-31');
  await act(async () => { fireEvent.click(element('#ce-sport-selected')); });
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name: '足球' }));
  });
}

async function submit(): Promise<void> {
  await act(async () => { fireEvent.click(element('#ce-submit-btn')); });
}

function createResult(): Awaited<ReturnType<typeof eventCreateMod.createEvent>> {
  return {
    eventId: 'ce_fixed_id_001',
    payload: {} as eventCreateMod.EventCreatePayload,
    alreadyExisted: false,
    addonsStripped: false,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  document.documentElement.lang = 'zh-TW';
  _setDictLoaderForTest(async () => flattenDict(zhTW, 'events'));
  await initLocale();
  document.documentElement.lang = 'zh-TW';

  mocks.onBack = null;
  mocks.users = [];
  mocks.loadDirectory.mockReset().mockResolvedValue(true);
  mocks.verify.mockReset().mockResolvedValue({ ok: true });
  mocks.fields = null;
  mocks.templateList = [];
  mocks.teamInput = null;
  mocks.teamReset.mockReset();
  mocks.teamValidate.mockReset().mockResolvedValue({ ok: true });
  mocks.teamResolve.mockReset().mockReturnValue({ ids: [], names: [] });
  mocks.teamOnly = {
    picker: <div data-testid="team-only-picker" />,
    label: '',
    toggleDisabled: false,
    reset: mocks.teamReset,
    resolveSelection: mocks.teamResolve,
    validateForSubmit: mocks.teamValidate,
  };
  mocks.cover = {
    view: { previewUrl: '', onPickFile: vi.fn() },
    cropper: <div data-testid="cover-cropper" />,
    value: { image: '' },
    reset: mocks.coverReset,
  };
  mocks.delegates = {
    view: {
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
    },
    value: [],
    reset: mocks.delegateReset,
    verifyForSubmit: mocks.verify,
  };

  vi.mocked(eventCreateMod.createEvent).mockReset().mockResolvedValue(createResult());
  vi.mocked(eventCreateMod.updateEventBasics).mockReset().mockResolvedValue({
    updates: {},
    capacityChange: null,
    addonsStripped: false,
  });
  mocks.recipients.mockReset().mockResolvedValue(['U_reg_1']);
  mocks.notify.mockReset().mockResolvedValue(1);
});

afterEach(() => {
  cleanup();
  _setDictLoaderForTest(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.style.removeProperty('overflow');
});

describe('EventFormModal（1D）', () => {
  it('建立時輸出 A 外殼、各列與預設值，裁圖在表單外層', () => {
    renderForm();
    const dialog = element('#create-event-modal');
    expect(dialog.parentElement?.className).toBe('legacy-ui create-event-modal-open');
    expect(dialog.className).toBe('modal create-event-modal-v2-shell ce-v2-enabled open');
    expect(dialog.getAttribute('data-no-backdrop-close')).toBe('1');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('ce-modal-title');
    expect(element('#ce-modal-title').textContent).toBe('新增活動');
    expect(element('#ce-submit-btn').textContent).toBe('建立活動');
    expect(element<HTMLInputElement>('#ce-title').maxLength).toBe(16);
    expect(element<HTMLInputElement>('#ce-title').value).toBe('');
    expect(element('#ce-type-row [data-type="play"]').getAttribute('aria-checked')).toBe('true');
    expect(element<HTMLInputElement>('#ce-time-start').value).toBe('');
    expect(element<HTMLInputElement>('#ce-time-end').value).toBe('');
    expect(element<HTMLInputElement>('#ce-max').value).toBe('20');
    expect(screen.getByText('開啟 — 指定活動地區')).toBeTruthy();
    expect(screen.getByText('立即開放報名')).toBeTruthy();
    expect(screen.getByText('關閉 — 不限制年齡')).toBeTruthy();
    // 測試同步更新（站長 11-30 案 B）：運動欄長提示句拿掉，只留標題旁紅色「*必選」；
    // GPS 沒開時地點下方的座標列（狀態字＋設定地圖座標鈕）整列不顯示，改驗不在畫面上且開關在進階卡、預設關。
    expect(element('#ce-sport-picker').closest('.ce-row')?.querySelector('.required')?.textContent).toBe('*必選');
    expect(screen.queryByText('* 必選，未選擇運動 / 場景標籤將無法儲存活動')).toBeNull();
    expect(document.querySelector('#ce-location-status')).toBeNull();
    expect(document.querySelector('#ce-location-btn')).toBeNull();
    expect(element<HTMLInputElement>('#ce-gps-enabled').checked).toBe(false);
    expect(element('#ce-value-section').contains(element('#ce-gps-enabled'))).toBe(true);
    expect(dialog.contains(screen.getByTestId('cover-cropper'))).toBe(false);
    expect(dialog.parentElement?.contains(screen.getByTestId('cover-cropper'))).toBe(true);
    expect(mocks.coverReset).toHaveBeenCalledWith({ image: '' });
    expect(mocks.delegateReset).toHaveBeenCalledWith([]);
  });

  it('委託人驗證先於一般欄位驗證；失敗時顯示訊息且不寫入', async () => {
    mocks.verify.mockResolvedValue({
      ok: false,
      message: '委託人資料已失效，請重新選擇後再送出',
    });
    renderForm();
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      message: '委託人資料已失效，請重新選擇後再送出',
      tone: 'error',
    }));
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
    expect(eventCreateMod.updateEventBasics).not.toHaveBeenCalled();
    expect(element<HTMLButtonElement>('#ce-submit-btn').disabled).toBe(false);
  });

  it('一般欄位驗證失敗不呼叫 createEvent', async () => {
    renderForm();
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.verify).toHaveBeenCalledTimes(1);
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
  });

  // 站長 12-01：新建不預填日期／時間，空欄顯示「點擊選擇…」提示；三格選齊才出現「已選時間」條；沒選時間不能送出。
  it('新建：日期與時間不預填、空欄有提示、選齊才顯示已選時間、缺時間擋送出', async () => {
    renderForm();
    const summary = element('#ce-time-summary');
    // 日期改成按鈕開面板（站長 12-01 複選），提示字直接是按鈕文字。
    expect(element('#ce-date').closest('.ce-time-box')?.getAttribute('data-empty')).toBe('true');
    expect(element('#ce-date .ce-date-trigger-text').textContent).toBe('點擊選擇日期');
    for (const [id, hint] of [['#ce-time-start', '點擊選擇開始'], ['#ce-time-end', '點擊選擇結束']] as const) {
      const input = element<HTMLInputElement>(id);
      expect(input.value).toBe('');
      const box = input.closest('.ce-time-box');
      expect(box?.getAttribute('data-empty')).toBe('true');
      expect(box?.querySelector('.ce-time-hint')?.textContent).toBe(hint);
    }
    expect(summary.style.display).toBe('none');
    expect(summary.textContent).toBe('');

    await act(async () => {
      fireEvent.input(element('#ce-title'), { target: { value: '週六足球團' } });
      fireEvent.input(element('#ce-location'), { target: { value: '大安森林公園' } });
      fireEvent.input(element('#ce-time-start'), { target: { value: '14:00' } });
    });
    await pickDates('2099-12-31');
    expect(element('#ce-date').closest('.ce-time-box')?.hasAttribute('data-empty')).toBe(false);
    expect(element('#ce-time-end').closest('.ce-time-box')?.getAttribute('data-empty')).toBe('true');
    expect(summary.style.display).toBe('none');
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ message: '請選擇開始與結束時間' })));
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.input(element('#ce-time-end'), { target: { value: '16:00' } });
    });
    expect(summary.style.display).toBe('');
    expect(summary.textContent).toBe('已選時間：2099/12/31 14:00 ～ 16:00');
  });

  it('建立帶入封面、委託人、固定 public id 與完整 onSaved 參數', async () => {
    if (!mocks.cover || !mocks.delegates) throw new Error('missing mocks');
    const variants = {} as NonNullable<ReturnType<typeof useCoverUpload>['value']['imageVariants']>;
    mocks.cover.value = { image: 'data:image/jpeg;base64,cover', imageVariants: variants };
    mocks.delegates.value = [{ uid: 'delegate_a', name: '委託甲' }];
    const onSaved = vi.fn();
    renderForm({ onSaved });
    await fillCreate();
    await submit();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({
      mode: 'create',
      eventId: 'ce_fixed_id_001',
      title: '週六足球團',
      count: 1,
    }));
    expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1);
    const call = vi.mocked(eventCreateMod.createEvent).mock.calls[0];
    expect(call?.[0]).toMatchObject({
      image: 'data:image/jpeg;base64,cover',
      imageVariants: variants,
      delegates: [{ uid: 'delegate_a', name: '委託甲' }],
    });
    expect(call?.[2]).toBe('ce_fixed_id_001');
  });

  // 站長 11-30 第 4 項：活動類型改按鈕後，送出的 type 值與原下拉相同。
  it('活動類型按鈕：預設送出 play，點「教學」送出 camp', async () => {
    renderForm();
    await fillCreate();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0].type).toBe('play');
    cleanup();
    vi.mocked(eventCreateMod.createEvent).mockClear();
    renderForm();
    await fillCreate();
    fireEvent.click(element('#ce-type-row [data-type="camp"]'));
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0].type).toBe('camp');
  });

  it('委託人驗證完成後使用最新名稱，不使用送出前的快照', async () => {
    if (!mocks.delegates) throw new Error('missing delegates');
    mocks.delegates.value = [{ uid: 'delegate_a', name: '舊名稱' }];
    mocks.verify.mockImplementation(async () => {
      if (!mocks.delegates) throw new Error('missing delegates');
      mocks.delegates = {
        ...mocks.delegates,
        value: [{ uid: 'delegate_a', name: '最新名稱' }],
      };
      return { ok: true };
    });
    renderForm();
    await fillCreate();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0].delegates).toEqual([
      { uid: 'delegate_a', name: '最新名稱' },
    ]);
  });

  it('驗證及建立期間防連點、顯示建立中，取消／✕／返回鍵都不關', async () => {
    const verification = deferred<Awaited<ReturnType<typeof mocks.verify>>>();
    const creation = deferred<Awaited<ReturnType<typeof eventCreateMod.createEvent>>>();
    mocks.verify.mockReturnValue(verification.promise);
    vi.mocked(eventCreateMod.createEvent).mockReturnValue(creation.promise);
    const onClose = vi.fn();
    renderForm({ onClose });
    await fillCreate();

    await act(async () => {
      fireEvent.click(element('#ce-submit-btn'));
      fireEvent.click(element('#ce-submit-btn'));
    });
    expect(mocks.verify).toHaveBeenCalledTimes(1);
    expect(element('#ce-submit-btn').textContent).toBe('建立中...');
    expect(element<HTMLButtonElement>('#ce-submit-btn').disabled).toBe(true);
    expect(element('#ce-submit-btn').style.opacity).toBe('0.72');
    expect(element('#ce-submit-btn').style.cursor).toBe('not-allowed');

    await act(async () => {
      fireEvent.click(element('#modal-overlay'));
      fireEvent.click(element('#create-event-modal > .modal-actions .outline-btn'));
      fireEvent.click(element('#create-event-modal .modal-close'));
    });
    expect(mocks.onBack?.()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { verification.resolve({ ok: true }); });
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(element('#ce-submit-btn').textContent).toBe('建立中...');
    expect(mocks.onBack?.()).toBe(false);
    await act(async () => { creation.resolve(createResult()); });
    await waitFor(() => expect(element('#ce-submit-btn').textContent).toBe('建立活動'));
  });

  it('未送出時遮罩仍不關，取消／✕／返回鍵使用目前 callback', async () => {
    const onClose = vi.fn();
    const nextClose = vi.fn();
    const view = renderForm({ onClose });
    await act(async () => { fireEvent.click(element('#modal-overlay')); });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(element('#create-event-modal > .modal-actions .outline-btn'));
      fireEvent.click(element('#create-event-modal .modal-close'));
    });
    expect(onClose).toHaveBeenCalledTimes(2);

    view.rerender(
      <EventFormModal open mode="create" viewer={TEST_VIEWER}
        onClose={nextClose} onSaved={() => undefined} />,
    );
    expect(mocks.onBack?.()).toBe(true);
    expect(nextClose).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(mocks.releaseBack).toHaveBeenCalledTimes(1);
  });

  it('鎖定並還原原 overflow 與 important priority', () => {
    document.body.style.setProperty('overflow', 'scroll', 'important');
    const view = renderForm();
    expect(document.body.style.overflow).toBe('hidden');
    view.unmount();
    expect(document.body.style.overflow).toBe('scroll');
    expect(document.body.style.getPropertyPriority('overflow')).toBe('important');
  });

  it('原本沒有 overflow 時，關閉移除暫存樣式', () => {
    document.body.style.removeProperty('overflow');
    const view = renderForm();
    expect(document.body.style.overflow).toBe('hidden');
    view.unmount();
    expect(document.body.style.getPropertyValue('overflow')).toBe('');
  });

  // 測試同步更新：照 A（2B-2）。
  it('編輯預填既有值、不傳 preserve，送出中顯示儲存中', async () => {
    const update = deferred<Awaited<ReturnType<typeof eventCreateMod.updateEventBasics>>>();
    vi.mocked(eventCreateMod.updateEventBasics).mockReturnValue(update.promise);
    const variants = {} as NonNullable<ReturnType<typeof useCoverUpload>['value']['imageVariants']>;
    const existing = { ...EXISTING, imageVariants: variants };
    const onSaved = vi.fn();
    renderForm({ mode: 'edit', existing, onSaved });

    expect(element('#ce-modal-title').textContent).toBe('編輯活動');
    // 測試同步更新：照 A（1D-1、C-003）。
    expect(element('#ce-submit-btn').textContent).toBe('儲存修改');
    expect(element<HTMLInputElement>('#ce-title').value).toBe('既有活動名稱');
    expect(element<HTMLInputElement>('#ce-location').value).toBe('台中市運動場');
    expect(element('#ce-date .ce-date-trigger-text').textContent).toBe('2026/08/20');
    expect(mocks.coverReset).toHaveBeenCalledWith({
      image: EXISTING.image,
      imageVariants: variants,
    });
    expect(mocks.delegateReset).toHaveBeenCalledWith([
      { uid: 'delegate_a', name: '既有委託人' },
    ]);

    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    expect(element('#ce-submit-btn').textContent).toBe('儲存中');
    const call = vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0];
    expect(call?.[0]).toMatchObject({ id: 'ce_edit_99', docId: 'document_edit_99' });
    // 測試同步更新：照 A（2B-2），加值欄位改由表單及資料層權限決定。
    expect(call).toHaveLength(3);

    await act(async () => {
      update.resolve({ updates: {}, capacityChange: null, addonsStripped: false });
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({
      mode: 'edit',
      eventId: 'ce_edit_99',
      title: '既有活動名稱',
      count: 1,
    }));
    expect(tallied).toEqual([]);
  });

  it('只在重新開啟時 reset，普通重繪不覆蓋使用者輸入', async () => {
    const view = renderForm();
    await act(async () => {
      fireEvent.input(element('#ce-title'), { target: { value: '尚未送出的標題' } });
    });
    view.rerender(
      <EventFormModal open mode="create" viewer={{ ...TEST_VIEWER }}
        onClose={() => undefined} onSaved={() => undefined} />,
    );
    expect(element<HTMLInputElement>('#ce-title').value).toBe('尚未送出的標題');
    expect(mocks.coverReset).toHaveBeenCalledTimes(1);
    expect(mocks.delegateReset).toHaveBeenCalledTimes(1);

    view.rerender(
      <EventFormModal open={false} mode="create" viewer={TEST_VIEWER}
        onClose={() => undefined} onSaved={() => undefined} />,
    );
    view.rerender(
      <EventFormModal open mode="create" viewer={TEST_VIEWER}
        onClose={() => undefined} onSaved={() => undefined} />,
    );
    expect(mocks.coverReset).toHaveBeenCalledTimes(2);
    expect(mocks.delegateReset).toHaveBeenCalledTimes(2);
    expect(element<HTMLInputElement>('#ce-title').value).toBe('');
  });

  it('無管理入口的主辦方不可將名額降至已正取人數以下', async () => {
    const viewer = {
      ...TEST_VIEWER,
      role: 'user',
      roleLevel: 0,
      hasPermission: () => false,
      permissionSources: {
        rolePermissions: ['event.create', 'event.edit_self'],
        userGrants: [],
        customRoles: [],
      },
    } as ViewerView;
    renderForm({ mode: 'edit', existing: EXISTING, viewer });
    await act(async () => {
      fireEvent.input(element('#ce-max'), { target: { value: '5' } });
    });
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      message: t('events.form.error.maxBelowConfirmed'),
      tone: 'error',
    }));
    expect(eventCreateMod.updateEventBasics).not.toHaveBeenCalled();
  });

  it.each([
    ['只改標題', { title: '新的活動名稱' }, []],
    ['改了時間', { date: '2031/03/04 10:00~12:00' }, ['time']],
    ['改了地點', { location: '另一個球場' }, ['location']],
  ])('儲存後通知帶上時間地點有沒有改：%s', async (_name, updates, expected) => {
    vi.mocked(eventCreateMod.updateEventBasics).mockResolvedValueOnce({
      updates,
      capacityChange: null,
      addonsStripped: false,
    });
    const view = renderForm({ mode: 'edit', existing: EXISTING });
    await submit();
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledTimes(1));
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ scheduleChanges: expected }));
    view.unmount();
  });

  it('通知欄位改變才通知，查收件人用文件 id，通知用 public id', async () => {
    vi.mocked(eventCreateMod.updateEventBasics).mockResolvedValueOnce({
      updates: { title: '新的活動名稱' },
      capacityChange: null,
      addonsStripped: false,
    });
    const view = renderForm({ mode: 'edit', existing: EXISTING });
    await act(async () => {
      fireEvent.input(element('#ce-title'), { target: { value: '新的活動名稱' } });
    });
    await submit();
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledTimes(1));
    expect(mocks.recipients).toHaveBeenCalledWith('document_edit_99');
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({
      eventId: 'ce_edit_99',
      title: '新的活動名稱',
      recipientUids: ['U_reg_1'],
      senderUid: TEST_VIEWER.uid,
    }));
    view.unmount();

    mocks.notify.mockClear();
    mocks.recipients.mockClear();
    vi.mocked(eventCreateMod.updateEventBasics).mockResolvedValueOnce({
      updates: { image: '' },
      capacityChange: null,
      addonsStripped: false,
    });
    const onSaved = vi.fn();
    renderForm({ mode: 'edit', existing: EXISTING, onSaved });
    await submit();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mocks.recipients).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('通知失敗仍回報儲存成功', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.recipients.mockRejectedValueOnce(new Error('offline'));
    vi.mocked(eventCreateMod.updateEventBasics).mockResolvedValueOnce({
      updates: { title: '異動標題' },
      capacityChange: null,
      addonsStripped: false,
    });
    const onSaved = vi.fn();
    renderForm({ mode: 'edit', existing: EXISTING, onSaved });
    await submit();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(warn).toHaveBeenCalled());
  });

  it.each([
    ['BASIC_CREATE_REQUIRED', 'events.form.error.createNotAllowed', 'create'],
    ['CREATE_NOT_ALLOWED', 'events.form.error.createNotAllowed', 'create'],
    ['EDIT_NOT_ALLOWED', 'events.form.error.editNotAllowed', 'edit'],
  ] as const)('權限錯誤 %s 顯示既有提示', async (code, key, mode) => {
    // ASSUMPTION: 附件未提供 EventCreateError 建構式；以既有 prototype 模擬資料層錯誤。
    const error = Object.assign(new Error(code), { code });
    Object.setPrototypeOf(error, eventCreateMod.EventCreateError.prototype);
    if (mode === 'edit') {
      vi.mocked(eventCreateMod.updateEventBasics).mockRejectedValueOnce(error);
    } else {
      vi.mocked(eventCreateMod.createEvent).mockRejectedValueOnce(error);
    }
    const onSaved = vi.fn();
    renderForm({ mode, existing: mode === 'edit' ? EXISTING : undefined, onSaved });
    if (mode === 'create') await fillCreate();
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      message: t(key),
      tone: 'error',
    }));
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('第一次寫入失敗可重試，沿用相同建立 id', async () => {
    vi.mocked(eventCreateMod.createEvent)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(createResult());
    const onSaved = vi.fn();
    renderForm({ onSaved });
    await fillCreate();
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      message: t('events.form.error.submitFailed'),
      tone: 'error',
    }));
    await submit();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(2);
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls.map(call => call[2])).toEqual([
      'ce_fixed_id_001',
      'ce_fixed_id_001',
    ]);
  });

  it('卸載後晚到建立結果不 toast、不呼叫 onSaved', async () => {
    const creation = deferred<Awaited<ReturnType<typeof eventCreateMod.createEvent>>>();
    vi.mocked(eventCreateMod.createEvent).mockReturnValue(creation.promise);
    const onSaved = vi.fn();
    const view = renderForm({ onSaved });
    await fillCreate();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => {
      creation.resolve({ ...createResult(), addonsStripped: true });
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('關閉再開啟時舊驗證結果不得送出新表單', async () => {
    const verification = deferred<Awaited<ReturnType<typeof mocks.verify>>>();
    mocks.verify.mockReturnValueOnce(verification.promise);
    const view = renderForm();
    await fillCreate();
    await submit();
    view.rerender(
      <EventFormModal open={false} mode="create" viewer={TEST_VIEWER}
        onClose={() => undefined} onSaved={() => undefined} />,
    );
    view.rerender(
      <EventFormModal open mode="create" viewer={TEST_VIEWER}
        onClose={() => undefined} onSaved={() => undefined} />,
    );
    await act(async () => { verification.resolve({ ok: true }); });
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
    expect(element('#ce-submit-btn').textContent).toBe('建立活動');
  });

  it.each([
    '載入用戶資料…',
    '正在更新用戶資料…',
    '找不到符合的用戶',
    '用戶資料載入失敗，請稍後重試',
  ])('委託人下拉使用 A 狀態文字：%s', (message) => {
    if (!mocks.delegates) throw new Error('missing delegates');
    mocks.delegates.view = {
      ...mocks.delegates.view,
      dropdownOpen: true,
      dropdownStatus: message,
    };
    renderForm();
    const dropdown = element('#ce-delegate-dropdown');
    expect(dropdown.classList.contains('open')).toBe(true);
    expect(dropdown.textContent).toBe(message);
    expect(dropdown.firstElementChild?.getAttribute('style')).toContain('var(--text-muted)');
  });

  it('dropdownStatus 空字串不自行顯示找不到文字', () => {
    if (!mocks.delegates) throw new Error('missing delegates');
    mocks.delegates.view.dropdownOpen = true;
    mocks.delegates.view.dropdownStatus = '';
    renderForm();
    expect(element('#ce-delegate-dropdown').textContent).toBe('');
  });
});

describe('2B-2：加值表單契約與送出接線', () => {
  function addonView() {
    const addons = mocks.fields?.addons;
    if (!addons) throw new Error('missing addons contract');
    return addons;
  }

  function userViewer(allowed: boolean): ViewerView {
    return {
      ...TEST_VIEWER,
      role: 'user',
      roleLevel: 0,
      capabilities: [
        'user.activity.basic_create',
        ...(allowed ? ['user.activity.addons_use'] : []),
      ],
      hasPermission: (code: string) => code === 'event.create' || code === 'event.edit_self',
      permissionSources: {
        rolePermissions: ['event.create', 'event.edit_self'],
        userGrants: [],
        customRoles: [],
      },
    } as ViewerView;
  }

  function patchAddons(value: Partial<EventFormAddonState>): void {
    act(() => addonView().onPatch(value));
  }

  it('無 addons_use 時拒絕開啟，提示 A 原文且狀態不變', async () => {
    renderForm({ viewer: userViewer(false) });
    const before = { ...addonView().state };
    act(() => {
      expect(addonView().guardAddon()).toBe(false);
    });
    expect(mocks.toast).toHaveBeenLastCalledWith({
      message: '如需更多功能請聯繫官方Line@',
    });
    mocks.toast.mockClear();

    // 照 A _guardActivityAddonToggle：即使呼叫端略過 guard，onPatch 仍再次檢查。
    patchAddons({ feeEnabled: true, fee: '100' });
    expect(mocks.toast).toHaveBeenLastCalledWith({
      message: '如需更多功能請聯繫官方Line@',
    });
    expect(addonView().state).toEqual(before);

    await fillCreate();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0]).toMatchObject({
      feeEnabled: false,
      fee: 0,
    });
  });

  it('有 addons_use 可開啟並送完整加值 payload，不新增預留欄位', async () => {
    renderForm({ viewer: userViewer(true) });
    expect(addonView().guardAddon()).toBe(true);
    patchAddons({
      feeEnabled: true,
      fee: '120',
      genderRestrictionEnabled: true,
      allowedGender: '女',
      privateEvent: true,
      teamSplitEnabled: true,
      teamSplitMode: 'self-select',
      teamSplitLockHours: 4,
      socialLinksEnabled: true,
      socialLinkInputs: ['https://line.me/test'],
      gpsEnabled: true,
    });
    await fillCreate();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0];
    expect(payload).toMatchObject({
      feeEnabled: true,
      fee: 120,
      genderRestrictionEnabled: true,
      allowedGender: '女',
      privateEvent: true,
      teamSplit: { enabled: true, mode: 'self-select', selfSelectLockHours: 4 },
      socialLinksEnabled: true,
      gpsEnabled: true,
    });
    expect(payload?.socialLinks[0]?.url).toBe('https://line.me/test');
    expect(mocks.teamValidate).toHaveBeenCalledTimes(1);
  });

  it('預留功能只有提示，完整 payload 與點擊前一致', async () => {
    const view = renderForm({ viewer: userViewer(true) });
    await fillCreate();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    const before = vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0];
    view.unmount();

    vi.mocked(eventCreateMod.createEvent).mockClear();
    mocks.toast.mockClear();
    renderForm({ viewer: userViewer(true) });
    await fillCreate();
    const beforeState = { ...addonView().state };
    act(() => addonView().onReservedClick());
    expect(mocks.toast).toHaveBeenLastCalledWith({
      message: '如需更多功能請聯繫官方Line@',
    });
    expect(addonView().state).toEqual(beforeState);
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
    expect(eventCreateMod.updateEventBasics).not.toHaveBeenCalled();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0]).toEqual(before);
  });

  it('建立重設俱樂部、接線 picker 與選取狀態，payload 使用 resolveSelection', async () => {
    if (!mocks.teamOnly) throw new Error('missing team mock');
    mocks.teamOnly.toggleDisabled = true;
    renderForm();
    expect(mocks.teamReset).toHaveBeenCalledWith([], []);
    expect(mocks.teamInput).toMatchObject({
      mode: 'create',
      existing: null,
      enabled: false,
      selectedIds: [],
    });
    expect(addonView().teamOnlyToggleDisabled).toBe(true);
    expect(addonView().teamPicker).toBe(mocks.teamOnly.picker);

    patchAddons({ teamOnly: true });
    act(() => mocks.teamInput?.onChange(['team-b', 'team-a']));
    expect(addonView().state.teamOnlyTeamIds).toEqual(['team-b', 'team-a']);
    expect(mocks.teamInput?.selectedIds).toEqual(['team-b', 'team-a']);
    mocks.teamResolve.mockReturnValue({
      ids: ['team-b', 'team-a'],
      names: ['乙隊', '甲隊'],
    });
    await fillCreate();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0]).toMatchObject({
      teamOnly: true,
      creatorTeamId: 'team-b',
      creatorTeamName: '乙隊',
      creatorTeamIds: ['team-b', 'team-a'],
      creatorTeamNames: ['乙隊', '甲隊'],
    });
  });

  it('編輯：分類列預選原值，可改回一般；送出帶表單分類與既有原值（站長 12-01 方案 B）', async () => {
    renderForm({ mode: 'edit', existing: { ...EXISTING, intensityLevel: 'beginner' } as unknown as EventDoc });
    expect(element('#ce-intensity-row .ce-intensity-beginner').getAttribute('aria-checked')).toBe('true');
    await act(async () => { fireEvent.click(element('#ce-intensity-row .ce-intensity-normal')); });
    expect(element('#ce-intensity-row .ce-intensity-normal').getAttribute('aria-checked')).toBe('true');

    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    const call = vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0];
    expect(call?.[0]).toMatchObject({ intensityLevel: 'beginner' });
    expect(call?.[1]).toMatchObject({ intensityLevel: '' });
  });

  it('編輯還原限定俱樂部並送加值欄位，呼叫沒有 preserve', async () => {
    const existing = {
      ...EXISTING,
      feeEnabled: true,
      fee: 80,
      teamOnly: true,
      creatorTeamIds: ['team-a'],
      creatorTeamNames: ['甲隊'],
      gpsEnabled: true,
    } as unknown as EventDoc;
    mocks.teamResolve.mockReturnValue({ ids: ['team-a'], names: ['甲隊'] });
    renderForm({ mode: 'edit', existing });
    expect(mocks.teamReset).toHaveBeenCalledWith(['team-a'], ['甲隊']);
    expect(mocks.teamInput?.existing).toBe(existing);
    expect(addonView().state).toMatchObject({
      feeEnabled: true,
      fee: '80',
      gpsEnabled: true,
    });
    patchAddons({ fee: '160' });
    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    const call = vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0];
    expect(call).toHaveLength(3);
    expect(call?.[1]).toMatchObject({
      feeEnabled: true,
      fee: 160,
      creatorTeamIds: ['team-a'],
    });
  });

  it('無加值權限的編輯仍送出基本資料，保留資料層 addonsStripped 提示', async () => {
    vi.mocked(eventCreateMod.updateEventBasics).mockResolvedValue({
      updates: { title: EXISTING.title },
      capacityChange: null,
      addonsStripped: true,
    });
    const existing = {
      ...EXISTING,
      feeEnabled: true,
      fee: 0,
      teamOnly: true,
      creatorTeamId: 'old-team',
      creatorTeamName: '舊隊',
      earlyBirdEnabled: true,
      earlyBirdCost: 10,
      genderRestrictionEnabled: true,
      allowedGender: '',
      mapLocationConfirmed: true,
    } as unknown as EventDoc;
    const onSaved = vi.fn();
    renderForm({ mode: 'edit', existing, viewer: userViewer(false), onSaved });
    expect(addonView().state.gpsEnabled).toBe(false);
    expect(mocks.teamReset).toHaveBeenCalledWith(['old-team'], ['舊隊']);
    await submit();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0]).toHaveLength(3);
    expect(mocks.teamValidate).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith({
      message: '如需更多功能請聯繫官方Line@',
      tone: 'info',
    });
  });

  it('訊息順序：社群 → 早鳥積分 → 標題 → 費用', async () => {
    renderForm({ viewer: userViewer(true) });
    patchAddons({
      socialLinksEnabled: true,
      socialLinkInputs: [''],
      earlyBirdEnabled: true,
      earlyBirdCost: '9',
      feeEnabled: true,
      fee: '0',
    });
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({
      message: '社群連結開啟後，請至少填入 1 個網址',
      tone: 'error',
    }));
    patchAddons({ socialLinkInputs: ['https://line.me/test'] });
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({
      message: '早鳥報名積分需介於 10～500 分',
      tone: 'error',
    }));
    patchAddons({ earlyBirdEnabled: false });
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({
      message: '請輸入活動名稱',
      tone: 'error',
    }));
    await fillCreate();
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({
      message: '請輸入活動費用',
      tone: 'error',
    }));
    expect(mocks.teamValidate).not.toHaveBeenCalled();
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
  });

  it('地區檢查通過後才驗證俱樂部；五則錯誤逐字顯示且不寫入', async () => {
    renderForm();
    await fillCreate();
    act(() => mocks.fields?.onPatch({ region: '' }));
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({
      message: '請選擇活動地區',
      tone: 'error',
    }));
    expect(mocks.teamValidate).not.toHaveBeenCalled();

    act(() => mocks.fields?.onPatch({ region: '中部' }));
    patchAddons({ teamOnly: true });
    for (const message of [
      '請選擇限定俱樂部',
      '請至少選擇 1 支俱樂部',
      '非總管編輯活動時不能變更限定俱樂部',
      '非總管建立俱樂部限定活動時，只能選擇 1 支由你管理的俱樂部',
      '權限不足：無法建立此俱樂部限定活動',
    ]) {
      mocks.teamValidate.mockResolvedValueOnce({ ok: false, message });
      await submit();
      await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({
        message,
        tone: 'error',
      }));
    }
    expect(mocks.teamValidate).toHaveBeenCalledTimes(5);
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
    expect(eventCreateMod.updateEventBasics).not.toHaveBeenCalled();
  });

  it('俱樂部驗證後採用最新名稱，驗證期間拒絕改動送出快照', async () => {
    const pending = deferred<Awaited<ReturnType<typeof mocks.teamValidate>>>();
    mocks.teamValidate.mockReturnValueOnce(pending.promise);
    const view = renderForm();
    await fillCreate();
    patchAddons({ teamOnly: true });
    await submit();
    await waitFor(() => expect(mocks.teamValidate).toHaveBeenCalledTimes(1));

    patchAddons({ feeEnabled: true, fee: '200' });
    act(() => mocks.fields?.onPatch({ title: '驗證期間異動' }));
    expect(addonView().state.feeEnabled).toBe(false);
    expect(element<HTMLInputElement>('#ce-title').value).toBe('週六足球團');
    mocks.teamResolve.mockReturnValue({
      ids: ['team-a'],
      names: ['最新隊名'],
    });
    await act(async () => pending.resolve({ ok: true }));
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0]).toMatchObject({
      title: '週六足球團',
      creatorTeamNames: ['最新隊名'],
      feeEnabled: false,
    });
    view.unmount();
  });

  it('俱樂部驗證拒絕後可重試，不留下送出鎖', async () => {
    mocks.teamValidate.mockRejectedValueOnce(new Error('offline'));
    renderForm();
    await fillCreate();
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({
      message: t('events.form.error.submitFailed'),
      tone: 'error',
    }));
    expect(element<HTMLButtonElement>('#ce-submit-btn').disabled).toBe(false);
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(mocks.teamValidate).toHaveBeenCalledTimes(2);
  });

  it('卸載後晚到的俱樂部驗證不得提示或寫入', async () => {
    const pending = deferred<Awaited<ReturnType<typeof mocks.teamValidate>>>();
    mocks.teamValidate.mockReturnValueOnce(pending.promise);
    const onSaved = vi.fn();
    const view = renderForm({ onSaved });
    await fillCreate();
    await submit();
    await waitFor(() => expect(mocks.teamValidate).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => pending.resolve({ ok: false, message: '請至少選擇 1 支俱樂部' }));
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('關閉再開啟後舊俱樂部驗證不得送出新表單', async () => {
    const pending = deferred<Awaited<ReturnType<typeof mocks.teamValidate>>>();
    mocks.teamValidate.mockReturnValueOnce(pending.promise);
    const view = renderForm();
    await fillCreate();
    await submit();
    await waitFor(() => expect(mocks.teamValidate).toHaveBeenCalledTimes(1));
    view.rerender(
      <EventFormModal open={false} mode="create" viewer={TEST_VIEWER}
        onClose={() => undefined} onSaved={() => undefined} />,
    );
    view.rerender(
      <EventFormModal open mode="create" viewer={TEST_VIEWER}
        onClose={() => undefined} onSaved={() => undefined} />,
    );
    await act(async () => pending.resolve({ ok: true }));
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(element<HTMLInputElement>('#ce-title').value).toBe('');
  });
});

describe('委託人真實 hook 的狀態文字（1D-4）', () => {
  // 測試同步更新：照 A（1D-4）；放在本卡有所有權的測試檔，其他 hook 測試檔不修改。
  async function actualHook() {
    return vi.importActual<typeof import('./event-form/use-delegate-picker')>(
      './event-form/use-delegate-picker',
    );
  }

  it('空目錄載入中，完成後顯示找不到', async () => {
    const actual = await actualHook();
    const loading = deferred<boolean>();
    mocks.loadDirectory.mockReturnValueOnce(loading.promise);
    const { result } = renderHook(() =>
      actual.useDelegatePicker({ viewer: TEST_VIEWER, existing: null }),
    );
    act(() => result.current.view.onQuery('找不到'));
    expect(result.current.view.dropdownStatus).toBe('載入用戶資料…');
    await act(async () => { loading.resolve(true); });
    expect(result.current.view.dropdownStatus).toBe('找不到符合的用戶');
  });

  it('有快取但無結果時顯示更新中；載入失敗顯示 A 原文', async () => {
    const actual = await actualHook();
    mocks.users = [{
      uid: 'cached',
      name: '快取',
      displayName: '快取',
      pictureUrl: '',
      role: 'user',
    }];
    const loading = deferred<boolean>();
    mocks.loadDirectory.mockReturnValueOnce(loading.promise);
    const { result } = renderHook(() =>
      actual.useDelegatePicker({ viewer: TEST_VIEWER, existing: null }),
    );
    act(() => result.current.view.onQuery('不存在'));
    expect(result.current.view.dropdownStatus).toBe('正在更新用戶資料…');
    await act(async () => { loading.resolve(false); });
    expect(result.current.view.dropdownStatus).toBe('用戶資料載入失敗，請稍後重試');
  });

  it('目錄拒絕後可以重新搜尋成功，清除失敗狀態', async () => {
    const actual = await actualHook();
    mocks.loadDirectory.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() =>
      actual.useDelegatePicker({ viewer: TEST_VIEWER, existing: null }),
    );
    await act(async () => { result.current.view.onQuery('甲'); });
    await waitFor(() =>
      expect(result.current.view.dropdownStatus).toBe('用戶資料載入失敗，請稍後重試'),
    );
    mocks.users = [{
      uid: 'a',
      name: '甲',
      displayName: '甲',
      pictureUrl: '',
      role: 'user',
    }];
    await act(async () => { result.current.view.onQuery('甲'); });
    expect(mocks.loadDirectory).toHaveBeenCalledTimes(2);
    expect(result.current.view.results.map(item => item.uid)).toEqual(['a']);
    expect(result.current.view.dropdownStatus).toBe('');
  });

  it('舊搜尋晚到不覆寫新查詢狀態，清空查詢隱藏狀態', async () => {
    const actual = await actualHook();
    const old = deferred<boolean>();
    const recent = deferred<boolean>();
    mocks.loadDirectory.mockReturnValueOnce(old.promise).mockReturnValueOnce(recent.promise);
    const { result } = renderHook(() =>
      actual.useDelegatePicker({ viewer: TEST_VIEWER, existing: null }),
    );
    act(() => result.current.view.onQuery('舊'));
    act(() => result.current.view.onQuery('新'));
    await act(async () => { recent.resolve(true); });
    expect(result.current.view.dropdownStatus).toBe('找不到符合的用戶');
    await act(async () => { old.resolve(false); });
    expect(result.current.view.dropdownStatus).toBe('找不到符合的用戶');
    act(() => result.current.view.onQuery(''));
    expect(result.current.view.dropdownStatus).toBe('');
    expect(result.current.view.dropdownOpen).toBe(false);
  });
});

// 站長 11-30 表單重排（案 B）：只動畫面，欄位、驗證、送出資料都不變。
// 「送出資料與改前相同」兩案的 inline 快照是在改版前的程式（3a7a9cf9）上跑出來再對新程式比對的；
// 這兩案只用改前改後都有的 selector 與 fields 接線，改版前後都能跑。
describe('站長 11-30 表單重排：送出資料不變、編輯不清資料', () => {
  const NOW = Date.parse('2026-08-01T10:00:00+08:00');

  function fields(): Parameters<typeof EventFormFields>[0] {
    if (!mocks.fields) throw new Error('missing rendered fields');
    return mocks.fields;
  }

  const OLD_FULL = {
    ...EXISTING,
    regOpenTime: '2026-08-10T20:00',
    earlyBirdEnabled: true,
    earlyBirdCost: 30,
    feeEnabled: true,
    fee: 150,
    genderRestrictionEnabled: true,
    allowedGender: '女',
    privateEvent: true,
    socialLinksEnabled: true,
    socialLinks: [{ url: 'https://line.me/test' }],
    lateCancelHours: 6,
    teamReservationReleaseHours: 24,
    teamReservationReleaseAuto: false,
  } as unknown as EventDoc;

  it('編輯舊活動不碰任何欄位就送出：早鳥、開放報名、年齡、費用等原樣送出（不被清掉）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    renderForm({ mode: 'edit', existing: OLD_FULL });
    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0]?.[1];
    expect(payload).toMatchObject({
      earlyBirdEnabled: true,
      earlyBirdCost: 30,
      regOpenTime: '2026-08-10T20:00',
      minAge: 15,
      feeEnabled: true,
      fee: 150,
    });
    expect(payload).toMatchInlineSnapshot(`
      {
        "allowedGender": "女",
        "cities": [
          "台中市",
        ],
        "creatorName": "測試團主",
        "creatorTeamId": null,
        "creatorTeamIds": [],
        "creatorTeamName": null,
        "creatorTeamNames": [],
        "dateVal": "2026-08-20",
        "delegates": [],
        "earlyBirdCost": 30,
        "earlyBirdEnabled": true,
        "earlyBirdPolicyVersion": 1,
        "endTime": "12:00",
        "fee": 150,
        "feeEnabled": true,
        "genderRestrictionEnabled": true,
        "gpsEnabled": false,
        "image": "",
        "intensityLevel": "",
        "lat": null,
        "lateCancelHours": 6,
        "lng": null,
        "location": "台中市運動場",
        "mapAddress": null,
        "mapLocationConfirmed": false,
        "mapLocationUpdatedAt": null,
        "mapPickerEnabled": false,
        "mapPlaceId": null,
        "mapProvider": null,
        "max": 30,
        "minAge": 15,
        "notes": "既有注意事項",
        "privateEvent": true,
        "regOpenTime": "2026-08-10T20:00",
        "region": "中部",
        "regionEnabled": true,
        "socialLinks": [
          {
            "host": "line.me",
            "label": "LINE",
            "platform": "line",
            "url": "https://line.me/test",
          },
        ],
        "socialLinksEnabled": true,
        "sportTag": "basketball",
        "startTime": "10:00",
        "teamOnly": false,
        "teamReservationReleaseHours": 24,
        "teamSplit": undefined,
        "title": "既有活動名稱",
        "type": "camp",
      }
    `);
  });

  it.each([['建立', 1], ['編輯', 0]] as const)('使用次數統計：%s時資料層開始寫入 → 記 %i 次「送出」，寫入失敗照樣提示', async (kind, times) => {
    const start = async (...args: unknown[]): Promise<never> => {
      (args.at(-1) as { onWriteStart?: () => void }).onWriteStart?.();
      throw new Error('offline');
    };
    vi.mocked(eventCreateMod.createEvent).mockImplementation(start as never);
    vi.mocked(eventCreateMod.updateEventBasics).mockImplementation(start as never);
    if (kind === '建立') {
      renderForm();
      await fillCreate();
    } else {
      renderForm({ mode: 'edit', existing: EXISTING });
    }
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error' })));
    expect(tallied.filter(key => key === 'fl_create_event_4')).toHaveLength(times);
  });

  it('建立：同樣輸入下送出的資料與改版前相同', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    renderForm();
    await fillCreate();
    act(() => {
      fields().onPatch({ regOpenEnabled: true, regOpenDate: '2099-12-20', regOpenClock: '20:00', ageLimitEnabled: true, minAge: '12' });
    });
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0]).toMatchInlineSnapshot(`
      {
        "allowedGender": "",
        "cities": [
          "台中市",
          "苗栗縣",
          "彰化縣",
          "南投縣",
          "雲林縣",
        ],
        "creatorName": "測試團主",
        "creatorTeamId": null,
        "creatorTeamIds": [],
        "creatorTeamName": null,
        "creatorTeamNames": [],
        "dateVal": "2099-12-31",
        "delegates": [],
        "earlyBirdCost": 0,
        "earlyBirdEnabled": false,
        "earlyBirdPolicyVersion": null,
        "endTime": "16:00",
        "fee": 0,
        "feeEnabled": false,
        "genderRestrictionEnabled": false,
        "gpsEnabled": false,
        "image": "",
        "intensityLevel": "",
        "lat": null,
        "lateCancelHours": 2,
        "lng": null,
        "location": "大安森林公園",
        "mapAddress": null,
        "mapLocationConfirmed": false,
        "mapLocationUpdatedAt": null,
        "mapPickerEnabled": false,
        "mapPlaceId": null,
        "mapProvider": null,
        "max": 20,
        "minAge": 12,
        "notes": "",
        "privateEvent": false,
        "regOpenTime": "2099-12-20T20:00",
        "region": "中部",
        "regionEnabled": true,
        "socialLinks": [],
        "socialLinksEnabled": false,
        "sportTag": "football",
        "startTime": "14:00",
        "teamOnly": false,
        "teamReservationReleaseHours": 12,
        "teamSplit": undefined,
        "title": "週六足球團",
        "type": "play",
      }
    `);
    expect(tallied).toEqual(['fl_create_event_3']); // 多次改動只記一次；資料層被 mock，沒有寫入前的回呼
  });
});

describe('站長 11-30 表單重排：送出失敗聚焦、早鳥只能關、線上支付不寫欄位', () => {
  const scrolled: Element[] = [];

  beforeEach(() => {
    scrolled.length = 0;
    // jsdom 沒有 scrollIntoView；記錄被捲到的欄位。
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: HTMLElement) { scrolled.push(this); },
    });
  });

  afterEach(() => {
    delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  function fields(): Parameters<typeof EventFormFields>[0] {
    if (!mocks.fields) throw new Error('missing rendered fields');
    return mocks.fields;
  }

  it('必填錯誤：toast 照舊，並捲到、聚焦第一個出錯欄位（名稱 → 地點）', async () => {
    renderForm();
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({ message: '請輸入活動名稱', tone: 'error' }));
    expect(document.activeElement).toBe(element('#ce-title'));
    expect(scrolled.at(-1)).toBe(element('#ce-title'));
    expect((element('#ce-value-section') as HTMLDetailsElement).open).toBe(false);

    await act(async () => {
      fireEvent.input(element('#ce-title'), { target: { value: '週六足球團' } });
    });
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({ message: t('events.form.error.locationRequired'), tone: 'error' }));
    expect(document.activeElement).toBe(element('#ce-location'));
    expect(scrolled.at(-1)).toBe(element('#ce-location'));
    expect((element('#ce-value-section') as HTMLDetailsElement).open).toBe(false);
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
  });

  it('錯在進階功能卡內：自動展開卡片再聚焦（開放報名時間開著卻沒填日期）', async () => {
    renderForm();
    await fillCreate();
    act(() => { fields().onPatch({ regOpenEnabled: true }); });
    const details = element('#ce-value-section') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({ message: t('events.form.error.regOpenIncomplete'), tone: 'error' }));
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(element('#ce-reg-open-date'));
    expect(scrolled.at(-1)).toBe(element('#ce-reg-open-date'));
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
  });

  it('舊活動早鳥開著但開放報名時間已過：聚焦開放報名時間；主辦把早鳥關掉就能存，且不能再打開', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-08-15T10:00:00+08:00'));
    const existing = {
      ...EXISTING,
      regOpenTime: '2026-08-10T20:00',
      earlyBirdEnabled: true,
      earlyBirdCost: 30,
    } as unknown as EventDoc;
    renderForm({ mode: 'edit', existing });
    const toggle = element<HTMLInputElement>('#ce-early-bird-enabled');
    expect(toggle.checked).toBe(true);
    expect(toggle.disabled).toBe(false);

    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenLastCalledWith({ message: '早鳥報名需搭配未來的開放報名時間', tone: 'error' }));
    expect((element('#ce-value-section') as HTMLDetailsElement).open).toBe(true);
    expect(document.activeElement).toBe(element('#ce-reg-open-date'));
    expect(eventCreateMod.updateEventBasics).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(toggle); });
    expect(fields().state.earlyBirdEnabled).toBe(false);
    expect(fields().state.earlyBirdCost).toBe('30');
    expect(element<HTMLInputElement>('#ce-early-bird-enabled').disabled).toBe(true);
    await act(async () => { fireEvent.click(element('#ce-early-bird-enabled')); });
    expect(fields().state.earlyBirdEnabled).toBe(false);

    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0]?.[1]).toMatchObject({
      earlyBirdEnabled: false,
      regOpenTime: '2026-08-10T20:00',
    });
  });

  it('線上支付預告卡：展開、看說明、碰開關都不改表單，送出資料與沒碰時相同', async () => {
    const first = renderForm();
    await fillCreate();
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    const before = vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0];
    first.unmount();

    vi.mocked(eventCreateMod.createEvent).mockClear();
    renderForm();
    await fillCreate();
    const stateBefore = { ...fields().state };
    await act(async () => { fireEvent.click(element('#ce-pay-expand')); });
    expect(element('#ce-pay-list').hidden).toBe(false);
    for (const input of document.querySelectorAll<HTMLInputElement>('#ce-pay-teaser input[type="checkbox"]')) {
      expect(input.disabled).toBe(true);
      await act(async () => { fireEvent(input, new Event('change', { bubbles: true })); });
    }
    await act(async () => { fireEvent.click(element('#ce-pay-teaser .edu-info-btn')); });
    // 本檔的 initLocale 依 jsdom 語系可能落在 en（字典替身只有繁中）；表單字典照語系載入，所以兩種都接受。
    // 測試同步更新（站長 12-02）：說明窗標題改「籌劃中」（英文 coming soon），與標籤一致。
    expect(document.querySelector('.edu-info-dialog-title')?.textContent).toMatch(/^(線上支付（籌劃中）|Online payment \(coming soon\))$/);
    expect(document.querySelectorAll('.edu-info-dialog-body p')).toHaveLength(3);
    await act(async () => { fireEvent.click(element('.edu-info-dialog .primary-btn')); });
    expect(fields().state).toEqual(stateBefore);
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0]).toEqual(before);
  });
});

// 退修 1（Opus 審 P2）：範本不能繞過早鳥鎖定。新增模式套用「早鳥開」的範本時，畫面層把早鳥設為關、範本積分不帶入；
// 編輯模式不受影響；範本物件本身不被改寫。
describe('退修 1／2：套用範本不能把早鳥打開（新增與編輯都適用）', () => {
  const EARLY_BIRD_TEMPLATE = {
    id: 'tpl_eb',
    _docId: 'tpl_eb',
    name: '早鳥範本',
    title: '範本週六團',
    type: 'play',
    location: '範本球場',
    fee: 0,
    max: 18,
    minAge: 0,
    notes: '',
    sportTag: 'football',
    genderRestrictionEnabled: false,
    allowedGender: '',
    privateEvent: false,
    socialLinksEnabled: false,
    socialLinks: [],
    earlyBirdEnabled: true,
    earlyBirdCost: 50,
    regionEnabled: true,
    region: '中部',
    cities: ['台中市'],
    ownerUid: 'u_host_1',
    ownerName: '測試團主',
    createdAt: null,
    updatedAt: null,
  };

  function fields(): Parameters<typeof EventFormFields>[0] {
    if (!mocks.fields) throw new Error('missing rendered fields');
    return mocks.fields;
  }

  async function applyTemplate(): Promise<void> {
    await waitFor(() => expect(screen.getByText('早鳥範本')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('早鳥範本')); });
  }

  it('新增：套用早鳥開的範本後早鳥是關、積分不帶入，送出資料早鳥為關；範本物件不被改寫', async () => {
    const template = structuredClone(EARLY_BIRD_TEMPLATE);
    mocks.templateList = [template];
    renderForm();
    await applyTemplate();
    // 範本其他欄位照常帶入（確認真的套用了）。
    expect(fields().state.title).toBe('範本週六團');
    expect(tallied).toEqual(['fl_create_event_3']); // 還沒動任何欄位，套用範本就算
    expect(fields().state.max).toBe('18');
    // 早鳥：關，積分維持表單原本的預設 10（不是範本的 50）。
    expect(fields().state.earlyBirdEnabled).toBe(false);
    expect(fields().state.earlyBirdCost).toBe('10');
    const toggle = element<HTMLInputElement>('#ce-early-bird-enabled');
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(true);
    expect(element('#ce-early-bird-label').textContent).not.toContain('50');
    expect(template).toEqual(EARLY_BIRD_TEMPLATE);

    await pickDates('2099-12-31');
    await act(async () => {
      fireEvent.input(element('#ce-time-start'), { target: { value: '14:00' } });
      fireEvent.input(element('#ce-time-end'), { target: { value: '16:00' } });
    });
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0]).toMatchObject({
      title: '範本週六團',
      earlyBirdEnabled: false,
      earlyBirdCost: 0,
      earlyBirdPolicyVersion: null,
    });
    expect(template).toEqual(EARLY_BIRD_TEMPLATE);
    expect(tallied).toEqual(['fl_create_event_3']);
  });

  // 借用本 describe 的 EARLY_BIRD_TEMPLATE（沒有 intensityLevel）與 applyTemplate；只驗分類，早鳥行為由上面幾案負責。
  it('新增：開團面板選新手友善後套用沒有分類的範本，分類仍是新手友善，送出資料帶 beginner（站長 12-01）', async () => {
    mocks.templateList = [structuredClone(EARLY_BIRD_TEMPLATE)];
    renderForm({ initialIntensity: 'beginner' });
    await applyTemplate();
    expect(fields().state.title).toBe('範本週六團');
    expect(fields().state.intensityLevel).toBe('beginner');
    expect(element('#ce-intensity-row .ce-intensity-beginner').getAttribute('aria-checked')).toBe('true');

    await pickDates('2099-12-31');

    await act(async () => {
      fireEvent.input(element('#ce-time-start'), { target: { value: '14:00' } });
      fireEvent.input(element('#ce-time-end'), { target: { value: '16:00' } });
    });
    await submit();
    await waitFor(() => expect(eventCreateMod.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.createEvent).mock.calls[0]?.[0]).toMatchObject({
      title: '範本週六團',
      intensityLevel: 'beginner',
    });
  });

  // 退修 3（顧問 §3.1018）：範本完全不動早鳥（開關與積分都用目前值），新增與編輯都適用；取代退修 2「範本可以關掉」。
  // 原「編輯：已開著早鳥的舊活動不受影響…套用範本照原本行為（帶入範本開＋積分 50）」改為下面三案。
  function existingWith(earlyBirdEnabled: boolean): EventDoc {
    return {
      ...EXISTING,
      regOpenTime: '2099-08-10T20:00',
      earlyBirdEnabled,
      earlyBirdCost: 30,
    } as unknown as EventDoc;
  }

  it('編輯①：原本關＋套用早鳥開的範本 → 仍是關、積分不帶入，送出資料早鳥為關', async () => {
    const template = structuredClone(EARLY_BIRD_TEMPLATE);
    mocks.templateList = [template];
    renderForm({ mode: 'edit', existing: existingWith(false) });
    expect(fields().state.earlyBirdEnabled).toBe(false);
    const costBefore = fields().state.earlyBirdCost;
    await applyTemplate();
    expect(fields().state.title).toBe('範本週六團');
    expect(fields().state.earlyBirdEnabled).toBe(false);
    expect(fields().state.earlyBirdCost).toBe(costBefore);
    expect(element<HTMLInputElement>('#ce-early-bird-enabled').disabled).toBe(true);
    expect(template).toEqual(EARLY_BIRD_TEMPLATE);
    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0]?.[1]).toMatchObject({
      earlyBirdEnabled: false,
      earlyBirdCost: 0,
      earlyBirdPolicyVersion: null,
    });
    expect(tallied).toEqual([]);
  });

  it('編輯②：原本開＋套用早鳥關的範本 → 維持開、積分不動、仍可手動關（顧問 §3.1018：範本不動早鳥）', async () => {
    const template = { ...structuredClone(EARLY_BIRD_TEMPLATE), earlyBirdEnabled: false, earlyBirdCost: 0 };
    const snapshot = structuredClone(template);
    mocks.templateList = [template];
    renderForm({ mode: 'edit', existing: existingWith(true) });
    expect(fields().state.earlyBirdEnabled).toBe(true);
    await applyTemplate();
    expect(fields().state.earlyBirdEnabled).toBe(true);
    expect(fields().state.earlyBirdCost).toBe('30');
    expect(template).toEqual(snapshot);
    const toggle = element<HTMLInputElement>('#ce-early-bird-enabled');
    expect(toggle.disabled).toBe(false);
    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0]?.[1]).toMatchObject({
      earlyBirdEnabled: true,
      earlyBirdCost: 30,
    });
    await act(async () => { fireEvent.click(toggle); });
    expect(fields().state.earlyBirdEnabled).toBe(false);
  });

  it('編輯③：原本開＋套用早鳥開的範本 → 維持開、積分是原值 30（不是範本的 50），仍可關', async () => {
    const template = structuredClone(EARLY_BIRD_TEMPLATE);
    mocks.templateList = [template];
    renderForm({ mode: 'edit', existing: existingWith(true) });
    await applyTemplate();
    expect(fields().state.earlyBirdEnabled).toBe(true);
    expect(fields().state.earlyBirdCost).toBe('30');
    expect(template).toEqual(EARLY_BIRD_TEMPLATE);
    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0]?.[1]).toMatchObject({
      earlyBirdEnabled: true,
      earlyBirdCost: 30,
    });
    const toggle = element<HTMLInputElement>('#ce-early-bird-enabled');
    expect(toggle.disabled).toBe(false);
    await act(async () => { fireEvent.click(toggle); });
    expect(fields().state.earlyBirdEnabled).toBe(false);
    expect(fields().state.earlyBirdCost).toBe('30');
  });

  it('編輯：原本新手友善＋套用沒有分類的範本 → 分類維持新手友善（站長 12-01 方案 A＋B，Opus 審 P3-1）', async () => {
    const existing = { ...EXISTING, regOpenTime: '2099-08-10T20:00', intensityLevel: 'beginner' } as unknown as EventDoc;
    mocks.templateList = [structuredClone(EARLY_BIRD_TEMPLATE)];
    renderForm({ mode: 'edit', existing });
    await applyTemplate();
    expect(fields().state.title).toBe('範本週六團');
    expect(fields().state.intensityLevel).toBe('beginner');
    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0]?.[1]).toMatchObject({ intensityLevel: 'beginner' });
  });

  it('編輯：不套用範本時，已開著的早鳥原樣送出（不被這次修正清掉）', async () => {
    const existing = {
      ...EXISTING,
      regOpenTime: '2099-08-10T20:00',
      earlyBirdEnabled: true,
      earlyBirdCost: 30,
    } as unknown as EventDoc;
    mocks.templateList = [structuredClone(EARLY_BIRD_TEMPLATE)];
    renderForm({ mode: 'edit', existing });
    await waitFor(() => expect(screen.getByText('早鳥範本')).toBeTruthy());
    await submit();
    await waitFor(() => expect(eventCreateMod.updateEventBasics).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventCreateMod.updateEventBasics).mock.calls[0]?.[1]).toMatchObject({
      earlyBirdEnabled: true,
      earlyBirdCost: 30,
    });
  });
});

// 站長 12-01：活動日期改自製面板，可連點多天、按 ✓ 一次套用；取消不套用；編輯帶入原日期且只能單選。
describe('活動日期面板（站長 12-01 複選）', () => {
  function fields(): Parameters<typeof EventFormFields>[0] {
    if (!mocks.fields) throw new Error('missing rendered fields');
    return mocks.fields;
  }

  // jsdom 的 navigator.languages 是 en-US：表單延後字典可能已快取英文，這裡固定繁中以驗文案。
  beforeEach(async () => {
    await setLocale('zh-TW');
  });
  afterEach(() => {
    localStorage.clear();
  });

  it('新增：活動時間旁有複選提示；編輯沒有', () => {
    renderForm();
    expect(element('.ce-date-multi-hint').textContent).toBe('可複選多天');
    cleanup();
    renderForm({ mode: 'edit', existing: EXISTING });
    expect(document.querySelector('.ce-date-multi-hint')).toBeNull();
  });

  it('連點三天、按 ✓ 後一次顯示三天（日期欄＋膠囊＋張數），送出走多日期批次建立', async () => {
    vi.mocked(eventCreateMod.createEventsBatch).mockResolvedValue({
      eventIds: ['e1', 'e2', 'e3'], addonsStripped: false,
    } as unknown as Awaited<ReturnType<typeof eventCreateMod.createEventsBatch>>);
    renderForm();
    await fillCreate();
    // fillCreate 已選 12/31：面板帶入它，這裡先點掉 12/31，再連點三天
    await pickDates('2099-12-31', '2099-12-19', '2099-12-05', '2099-12-12');
    expect(document.querySelector('#ce-date-sheet')).toBeNull();
    expect(element('#ce-date .ce-date-trigger-text').textContent).toBe('12/5、12/12、12/19');
    expect(document.querySelectorAll('#ce-multi-date-tags .ce-date-tag')).toHaveLength(3);
    expect(element('#ce-multi-date-count').textContent).toBe('已選 3 個日期（上限 30）');
    expect(fields().state.dateVal).toBe('');
    await submit();
    await waitFor(() => expect(eventCreateMod.createEventsBatch).toHaveBeenCalledTimes(1));
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
    const forms = vi.mocked(eventCreateMod.createEventsBatch).mock.calls[0]?.[0] as unknown as { dateVal: string }[];
    expect(forms.map(form => form.dateVal)).toEqual(['2099-12-05', '2099-12-12', '2099-12-19']);
    expect(tallied).toEqual(['fl_create_event_3']);
  });

  it('取消不套用：面板內點了日子，按取消、點遮罩、返回鍵都不改表單', async () => {
    renderForm();
    await pickDates('2099-12-05');
    const before = element('#ce-date .ce-date-trigger-text').textContent;
    const closeWays: (() => void)[] = [
      () => { fireEvent.click(element('#ce-date-sheet .cedp-cancel')); },
      () => { fireEvent.click(element('#ce-date-sheet')); },
      () => { expect(mocks.onBack?.()).toBe(true); },
    ];
    for (const close of closeWays) {
      await act(async () => { fireEvent.click(element('#ce-date')); });
      // 已選的 12/5 帶入面板，再多點 12/6
      expect(element('#ce-date-sheet [data-date="2099-12-05"]').getAttribute('aria-pressed')).toBe('true');
      await act(async () => { fireEvent.click(element('#ce-date-sheet [data-date="2099-12-06"]')); });
      expect(element('#ce-date-sheet .cedp-foot').textContent).toBe('已選 2 天');
      await act(async () => { close(); });
      expect(document.querySelector('#ce-date-sheet')).toBeNull();
      expect(element('#ce-date .ce-date-trigger-text').textContent).toBe(before);
      expect(fields().state.dateVal).toBe('2099-12-05');
    }
  });

  it('面板內再點一次＝取消那天；按 ✓ 只套用最後留下的', async () => {
    renderForm();
    await act(async () => { fireEvent.click(element('#ce-date')); });
    const grid = element('#ce-date-sheet .cedp-grid');
    const shown = grid.querySelector<HTMLElement>('[data-date]')?.dataset.date ?? '';
    const months = (2099 - Number(shown.slice(0, 4))) * 12 + (12 - Number(shown.slice(5, 7)));
    for (let i = 0; i < months; i += 1) {
      await act(async () => { fireEvent.keyDown(grid, { key: 'PageDown' }); });
    }
    for (const iso of ['2099-12-05', '2099-12-12', '2099-12-05']) {
      await act(async () => { fireEvent.click(element(`#ce-date-sheet [data-date="${iso}"]`)); });
    }
    await act(async () => { fireEvent.click(element('#ce-date-sheet .cedp-done')); });
    expect(fields().state.dateVal).toBe('2099-12-12');
    expect(element('#ce-date .ce-date-trigger-text').textContent).toBe('2099/12/12');
    expect(element('#ce-multi-date-area').style.display).toBe('none');
  });

  it('沒選日期送出：擋下、提示必填並聚焦日期欄', async () => {
    renderForm();
    await act(async () => {
      fireEvent.input(element('#ce-title'), { target: { value: '週六足球團' } });
      fireEvent.input(element('#ce-location'), { target: { value: '大安森林公園' } });
      fireEvent.input(element('#ce-time-start'), { target: { value: '14:00' } });
      fireEvent.input(element('#ce-time-end'), { target: { value: '16:00' } });
    });
    await act(async () => { fireEvent.click(element('#ce-sport-selected')); });
    await act(async () => { fireEvent.click(screen.getByRole('option', { name: '足球' })); });
    await submit();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
      message: t('events.form.error.dateRequired'),
    })));
    expect(eventCreateMod.createEvent).not.toHaveBeenCalled();
    expect(eventCreateMod.createEventsBatch).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(element('#ce-date'));
  });

  it('編輯：帶入原日期、只能單選（點別天＝換成那天），按 ✓ 才改', async () => {
    renderForm({ mode: 'edit', existing: EXISTING });
    expect(element('#ce-date .ce-date-trigger-text').textContent).toBe('2026/08/20');
    await act(async () => { fireEvent.click(element('#ce-date')); });
    expect(element('#ce-date-sheet [data-date="2026-08-20"]').getAttribute('aria-pressed')).toBe('true');
    // 原日期已過也能保留／取消（不被停用）
    expect(element<HTMLButtonElement>('#ce-date-sheet [data-date="2026-08-20"]').disabled).toBe(false);
    expect(document.querySelector('#ce-date-sheet .cedp-foot')).toBeNull();
    await act(async () => { fireEvent.keyDown(element('#ce-date-sheet .cedp-grid'), { key: 'PageDown', shiftKey: true }); });
    await act(async () => { fireEvent.click(element('#ce-date-sheet [data-date="2027-08-21"]')); });
    await act(async () => { fireEvent.click(element('#ce-date-sheet [data-date="2027-08-22"]')); });
    expect(document.querySelectorAll('#ce-date-sheet .cedp-day[aria-pressed="true"]')).toHaveLength(1);
    expect(fields().state.dateVal).toBe('2026-08-20');
    await act(async () => { fireEvent.click(element('#ce-date-sheet .cedp-done')); });
    expect(fields().state.dateVal).toBe('2027-08-22');
    expect(element('#ce-date .ce-date-trigger-text').textContent).toBe('2027/08/22');
    expect(document.querySelector('#ce-multi-date-area .ce-date-tag')).toBeNull();
  });
});
