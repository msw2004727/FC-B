import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewerView } from '@/features/profile/data/viewer';
import type { UserProfile } from '@/features/profile/data/profile-model';
import { _resetCreateEntryProfileCacheForTest, useCreateEventEntry } from './use-create-event-entry';
import type { EventFormPreset } from '../EventFormModal';

const mocks = vi.hoisted(() => ({
  load: vi.fn<(uid: string) => Promise<UserProfile | null>>(),
  show: vi.fn(),
  allowed: true,
}));

vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.show } }));
vi.mock('@/core/overlay-back', () => ({ pushOverlay: () => () => undefined }));
vi.mock('../../data/event-create-guard', () => ({
  canCreateEvent: () => mocks.allowed,
}));
vi.mock('../../data/event-create-context', () => ({
  createEventContextFromViewer: (viewer: ViewerView) => viewer.uid ? {} : null,
}));
vi.mock('@/features/profile/data/profile-model', () => ({
  loadUserProfile: mocks.load,
}));
vi.mock('@/features/profile/ui/editors', () => ({
  needsFirstLogin: (profile: UserProfile) =>
    ['gender', 'birthday', 'region'].some(
      (field) => !String(profile[field] ?? '').trim(),
    ),
  FirstLoginEditor: ({ onSaved }: { onSaved(): void }) => (
    <button onClick={onSaved}>儲存個人資料</button>
  ),
}));

// ASSUMPTION: 附件未提供 ViewerView 完整欄位；測試只使用本卡讀取的欄位。
const viewer = { uid: 'u1', role: 'coach', displayName: '主辦人' } as ViewerView;
const complete: UserProfile = {
  uid: 'u1',
  name: '主辦人',
  _docId: 'u1',
  lastActive: null,
  gender: '男',
  birthday: '2000/01/01',
  region: '北部',
};

function Harness({ value = viewer }: { value?: ViewerView }) {
  const entry = useCreateEventEntry(value);
  return (
    <>
      <button
        class={entry.buttonProps.lockedClass}
        aria-disabled={entry.buttonProps['aria-disabled']}
        data-profile-incomplete={entry.buttonProps['data-profile-incomplete']}
        title={entry.buttonProps.title}
        aria-busy={entry.busy ? 'true' : undefined}
        onClick={entry.onClick}
      >
        我要開團
      </button>
      <output>{entry.formOpen ? '表單開啟' : '表單關閉'}</output>
      <output data-testid="entry-intensity">{entry.intensity}</output>
      {entry.overlays}
    </>
  );
}

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
  vi.clearAllMocks();
  mocks.allowed = true;
  mocks.load.mockReset();
  mocks.load.mockResolvedValue(complete);
  _resetCreateEntryProfileCacheForTest();
});

afterEach(() => {
  cleanup();
});

const customPreset: EventFormPreset = {
  teamIds: ['tm_test_1'],
  teamNames: ['測試俱樂部'],
  sportTag: 'badminton',
};

const secondCustomPreset: EventFormPreset = {
  teamIds: ['tm_test_2'],
  teamNames: ['另一俱樂部'],
  sportTag: 'football',
};

function PresetHarness({ value = viewer }: { value?: ViewerView }) {
  const entry = useCreateEventEntry(value);
  return (
    <>
      <button onClick={entry.onClick}>一般入口</button>
      <button onClick={() => entry.onClickCustom(customPreset)}>俱樂部入口</button>
      <button onClick={() => entry.onClickCustom(secondCustomPreset)}>另一俱樂部入口</button>
      <button onClick={entry.closeForm}>關閉表單</button>
      <output data-testid="preset-form-open">{String(entry.formOpen)}</output>
      <output data-testid="entry-preset">{JSON.stringify(entry.preset)}</output>
      <output data-testid="entry-intensity">{entry.intensity}</output>
      {entry.overlays}
    </>
  );
}

describe('useCreateEventEntry preset', () => {
  it('一般入口仍先開類型選擇且 preset 為 null', async () => {
    render(<PresetHarness />);
    fireEvent.click(screen.getByText('一般入口'));
    await screen.findByText('選擇活動類型');
    expect(screen.getByTestId('preset-form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    fireEvent.click(screen.getByText('自訂活動'));
    expect(screen.getByText('選擇活動分類')).toBeTruthy();
    expect(screen.getByTestId('preset-form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    fireEvent.click(screen.getByText('一般'));
    expect(screen.getByTestId('preset-form-open').textContent).toBe('true');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    expect(screen.getByTestId('entry-intensity').textContent).toBe('');
  });

  it('俱樂部入口直接開表單並保存 preset，不開類型選擇', async () => {
    render(<PresetHarness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await waitFor(() => {
      expect(screen.getByTestId('preset-form-open').textContent).toBe('true');
    });
    expect(screen.getByTestId('entry-preset').textContent).toBe(JSON.stringify(customPreset));
    expect(screen.queryByText('選擇活動類型')).toBeNull();
  });

  it('俱樂部入口權限不足時不開表單、不保存 preset', () => {
    mocks.allowed = false;
    render(<PresetHarness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    expect(mocks.show).toHaveBeenCalledWith({
      message: '權限不足：需要建立活動權限',
    });
    expect(screen.getByTestId('preset-form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    expect(screen.queryByText('選擇活動類型')).toBeNull();
  });

  it('俱樂部入口資料未完成時沿用首次登入資料卡', async () => {
    mocks.load.mockResolvedValue({ ...complete, region: '' });
    render(<PresetHarness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await screen.findByText('儲存個人資料');
    expect(mocks.show).toHaveBeenCalledWith({
      message: '請先完成個人資料，再建立活動。',
    });
    expect(screen.getByTestId('preset-form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    expect(screen.queryByText('選擇活動類型')).toBeNull();
  });

  it('關閉後清除 preset，再從一般入口開表單不殘留', async () => {
    render(<PresetHarness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await waitFor(() => {
      expect(screen.getByTestId('preset-form-open').textContent).toBe('true');
    });
    fireEvent.click(screen.getByText('關閉表單'));
    expect(screen.getByTestId('preset-form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');

    fireEvent.click(screen.getByText('一般入口'));
    await screen.findByText('選擇活動類型');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    fireEvent.click(screen.getByText('自訂活動'));
    expect(screen.getByText('選擇活動分類')).toBeTruthy();
    fireEvent.click(screen.getByText('一般'));
    expect(screen.getByTestId('preset-form-open').textContent).toBe('true');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    expect(screen.getByTestId('entry-intensity').textContent).toBe('');
  });

  it('俱樂部入口連點只處理第一個 preset，並與一般入口共用 clickBusy', async () => {
    let resolve!: (value: UserProfile | null) => void;
    mocks.load.mockReturnValue(new Promise((done) => { resolve = done; }));
    render(<PresetHarness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    fireEvent.click(screen.getByText('另一俱樂部入口'));
    fireEvent.click(screen.getByText('一般入口'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));

    await act(async () => resolve(complete));
    await waitFor(() => {
      expect(screen.getByTestId('preset-form-open').textContent).toBe('true');
    });
    expect(screen.getByTestId('entry-preset').textContent).toBe(JSON.stringify(customPreset));
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it('讀 profile 期間失去權限不得開俱樂部表單', async () => {
    let resolve!: (value: UserProfile | null) => void;
    mocks.load.mockReturnValue(new Promise((done) => { resolve = done; }));
    render(<PresetHarness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
    mocks.allowed = false;
    await act(async () => resolve(complete));
    await waitFor(() => {
      expect(mocks.show).toHaveBeenCalledWith({
        message: '權限不足：需要建立活動權限',
      });
    });
    expect(screen.getByTestId('preset-form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
  });

  it('切換 UID 清除已開啟表單的 preset', async () => {
    const view = render(<PresetHarness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await waitFor(() => {
      expect(screen.getByTestId('preset-form-open').textContent).toBe('true');
    });
    view.rerender(<PresetHarness value={{ ...viewer, uid: 'u2' }} />);
    expect(screen.getByTestId('preset-form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
  });

  it('切換 UID 後舊俱樂部請求不能套用 preset', async () => {
    let resolveOld!: (value: UserProfile | null) => void;
    mocks.load.mockImplementation((uid) => uid === 'u1'
      ? new Promise((resolve) => { resolveOld = resolve; })
      : Promise.resolve({ ...complete, uid, _docId: uid }));
    const view = render(<PresetHarness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledWith('u1'));
    view.rerender(<PresetHarness value={{ ...viewer, uid: 'u2' }} />);
    await waitFor(() => expect(mocks.load).toHaveBeenCalledWith('u2'));
    await act(async () => resolveOld(complete));
    expect(screen.getByTestId('preset-form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    expect(mocks.show).not.toHaveBeenCalled();
  });

  it('卸載後俱樂部請求完成不開 overlay、不提示', async () => {
    let resolve!: (value: UserProfile | null) => void;
    mocks.load.mockReturnValue(new Promise((done) => { resolve = done; }));
    const view = render(<PresetHarness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => resolve(complete));
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    expect(screen.queryByText('儲存個人資料')).toBeNull();
    expect(mocks.show).not.toHaveBeenCalled();
  });
});

describe('useCreateEventEntry', () => {
  it.each(['gender', 'birthday', 'region'])('%s 空白會鎖定並開資料卡', async (field) => {
    mocks.load.mockResolvedValue({ ...complete, [field]: '   ' });
    render(<Harness />);
    const button = screen.getByText('我要開團');
    await waitFor(() => {
      expect(button.getAttribute('aria-disabled')).toBe('true');
    });
    expect(button.className).toBe('activity-create-profile-locked');
    expect(button.getAttribute('data-profile-incomplete')).toBe('1');
    expect(button.getAttribute('title')).toBe('請先完成個人資料，再建立活動');
    fireEvent.click(button);
    await screen.findByText('儲存個人資料');
    expect(mocks.show).toHaveBeenCalledWith({
      message: '請先完成個人資料，再建立活動。',
    });
    expect(screen.queryByText('選擇活動類型')).toBeNull();
  });

  it.each([
    ['一般', ''],
    ['新手友善', 'beginner'],
    ['高強度', 'high-intensity'],
  ] as const)('自訂活動 → 分類彈窗 → 表單，選「%s」時 intensity 為 %s', async (label, intensity) => {
    render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    expect(screen.getByText('表單關閉')).toBeTruthy();
    fireEvent.click(screen.getByText('自訂活動'));
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    const dialog = screen.getByRole('dialog');
    expect(dialog.id).toBe('create-event-intensity-sheet');
    expect([...dialog.querySelectorAll('.cets-option b')].map((el) => el.textContent))
      .toEqual(['一般', '新手友善', '高強度']);
    expect(screen.getByText('表單關閉')).toBeTruthy();
    fireEvent.click(screen.getByText(label));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('表單開啟')).toBeTruthy();
    expect(screen.getByTestId('entry-intensity').textContent).toBe(intensity);
  });

  it('讀取前不鎖；按下等待同一請求，再依結果守門', async () => {
    let resolve!: (value: UserProfile | null) => void;
    mocks.load.mockReturnValue(new Promise((done) => { resolve = done; }));
    render(<Harness />);
    const button = screen.getByText('我要開團');
    expect(button.getAttribute('aria-disabled')).toBe('false'); // 測試同步更新：照 A（M-070）未鎖定為 'false'
    fireEvent.click(button);
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('選擇活動類型')).toBeNull();

    await act(async () => {
      resolve({ ...complete, region: '' });
    });
    await screen.findByText('儲存個人資料');
    expect(screen.queryByText('選擇活動類型')).toBeNull();
  });

  it('資料卡成功後重讀解鎖，不自動開表單', async () => {
    mocks.load.mockResolvedValueOnce({ ...complete, gender: '' });
    render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    fireEvent.click(await screen.findByText('儲存個人資料'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
    await waitFor(() => {
      expect(screen.getByText('我要開團').getAttribute('aria-disabled')).toBe('false'); // 測試同步更新：照 A（M-070）
    });
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    expect(screen.getByText('表單關閉')).toBeTruthy();
  });

  it('UID 快速切換時，舊請求不能打開新使用者的資料卡', async () => {
    let resolveOld!: (value: UserProfile | null) => void;
    mocks.load.mockImplementation((uid) => uid === 'u1'
      ? new Promise((resolve) => { resolveOld = resolve; })
      : Promise.resolve({ ...complete, uid, _docId: uid }));
    const view = render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledWith('u1'));

    view.rerender(<Harness value={{ ...viewer, uid: 'u2' }} />);
    await waitFor(() => expect(mocks.load).toHaveBeenCalledWith('u2'));
    await act(async () => resolveOld({ ...complete, gender: '' }));
    expect(screen.queryByText('儲存個人資料')).toBeNull();
    expect(mocks.show).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
  });

  it('預讀失敗後按下會重試', async () => {
    mocks.load.mockRejectedValueOnce(new Error('offline'));
    render(<Harness />);
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it('卸載後讀取完成不開資料卡、不提示', async () => {
    let resolve!: (value: UserProfile | null) => void;
    mocks.load.mockReturnValue(new Promise((done) => { resolve = done; }));
    const view = render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => resolve({ ...complete, region: '' }));
    expect(mocks.show).not.toHaveBeenCalled();
  });

  it('handler 使用同一權限 helper 拒絕無權限入口', () => {
    mocks.allowed = false;
    render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    expect(mocks.show).toHaveBeenCalledWith({
      message: '權限不足：需要建立活動權限',
    });
    expect(screen.queryByText('選擇活動類型')).toBeNull();
  });
});

describe('useCreateEventEntry 首頁診斷定案（站長 12-01：按下轉圈、個人資料記久一點、空閒預讀）', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (window as { requestIdleCallback?: unknown }).requestIdleCallback;
    delete (window as { cancelIdleCallback?: unknown }).cancelIdleCallback;
  });

  it('按下立刻 busy（aria-busy），讀完開出類型選擇後解除；連點只讀一次、只開一次', async () => {
    let resolve!: (value: UserProfile | null) => void;
    mocks.load.mockReturnValue(new Promise((done) => { resolve = done; }));
    render(<Harness />);
    const button = screen.getByText('我要開團');
    expect(button.getAttribute('aria-busy')).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));
    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => resolve(complete));
    await screen.findByText('選擇活動類型');
    expect(screen.getAllByText('選擇活動類型')).toHaveLength(1);
    expect(mocks.load).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBeNull());
  });

  it('讀取失敗：提示並解除 busy，可以再按', async () => {
    mocks.load.mockRejectedValueOnce(new Error('offline'));
    render(<Harness />);
    const button = screen.getByText('我要開團');
    fireEvent.click(button);
    await waitFor(() => expect(mocks.show).toHaveBeenCalledWith({
      message: '活動建立功能載入失敗，請稍後再試',
    }));
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBeNull());
    fireEvent.click(button);
    await screen.findByText('選擇活動類型');
  });

  it('完整個人資料在模組層快取：卸載再掛載（回首頁）同一 uid 不再讀 users/{uid}', async () => {
    const first = render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    expect(mocks.load).toHaveBeenCalledTimes(1);
    first.unmount();

    render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it('快取超過 5 分鐘就重讀', async () => {
    const base = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(base);
    const first = render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    first.unmount();
    nowSpy.mockReturnValue(base + 5 * 60 * 1000 + 1);
    render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it('換 uid 不沿用別人的快取', async () => {
    const first = render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    first.unmount();
    mocks.load.mockResolvedValue({ ...complete, uid: 'u2', _docId: 'u2' });
    render(<Harness value={{ ...viewer, uid: 'u2' }} />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    expect(mocks.load).toHaveBeenLastCalledWith('u2');
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it('未完成的個人資料不快取：下次掛載重讀（可能剛在個人頁補完）', async () => {
    mocks.load.mockResolvedValue({ ...complete, gender: '' });
    const first = render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('儲存個人資料');
    const calls = mocks.load.mock.calls.length;
    first.unmount();
    mocks.load.mockResolvedValue(complete);
    render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    expect(mocks.load.mock.calls.length).toBe(calls + 1);
  });

  it('資料卡存檔後 force 重讀並覆寫快取：之後回首頁用新資料、不再讀', async () => {
    mocks.load.mockResolvedValueOnce({ ...complete, gender: '' });
    const first = render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    fireEvent.click(await screen.findByText('儲存個人資料'));
    await waitFor(() => {
      expect(screen.getByText('我要開團').getAttribute('aria-disabled')).toBe('false');
    });
    const calls = mocks.load.mock.calls.length;
    first.unmount();
    render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    expect(mocks.load.mock.calls.length).toBe(calls);
  });

  it('不能開團的人不預讀（不讀 users/{uid}、不下載 editors）', async () => {
    vi.useFakeTimers();
    mocks.allowed = false;
    render(<Harness />);
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('能開團的人：預讀排在空閒時間（requestIdleCallback，timeout 1500），空閒前不讀', async () => {
    const callbacks: Array<() => void> = [];
    const ric = vi.fn((cb: () => void, _opts?: { timeout: number }) => { callbacks.push(cb); return callbacks.length; });
    Object.assign(window, { requestIdleCallback: ric, cancelIdleCallback: vi.fn() });
    render(<Harness />);
    expect(ric).toHaveBeenCalledTimes(1);
    expect(ric.mock.calls[0]?.[1]).toEqual({ timeout: 1500 });
    expect(mocks.load).not.toHaveBeenCalled();
    await act(async () => { callbacks[0]?.(); });
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
  });

  it('沒有 requestIdleCallback（iOS Safari／LINE）：掛載後 300ms 才預讀', async () => {
    vi.useFakeTimers();
    render(<Harness />);
    await act(async () => { vi.advanceTimersByTime(299); });
    expect(mocks.load).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1); });
    // 到時間後預讀先動態 import profile-model／editors 才讀；換回真計時器等它完成。
    vi.useRealTimers();
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
  });

  it('讀取中切換帳號：busy 解除，不會卡住', async () => {
    mocks.load.mockImplementation((uid) => uid === 'u1'
      ? new Promise(() => undefined)
      : Promise.resolve({ ...complete, uid, _docId: uid }));
    const view = render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await waitFor(() => expect(screen.getByText('我要開團').getAttribute('aria-busy')).toBe('true'));
    view.rerender(<Harness value={{ ...viewer, uid: 'u2' }} />);
    await waitFor(() => expect(screen.getByText('我要開團').getAttribute('aria-busy')).toBeNull());
  });

  it('不能開團的人：不排空閒預讀', () => {
    const ric = vi.fn(() => 1);
    Object.assign(window, { requestIdleCallback: ric, cancelIdleCallback: vi.fn() });
    mocks.allowed = false;
    render(<Harness />);
    expect(ric).not.toHaveBeenCalled();
  });

  it('卸載時取消還沒執行的空閒預讀', () => {
    const ric = vi.fn(() => 7);
    const cic = vi.fn();
    Object.assign(window, { requestIdleCallback: ric, cancelIdleCallback: cic });
    const view = render(<Harness />);
    view.unmount();
    expect(cic).toHaveBeenCalledWith(7);
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('onClick 回傳是否開出下一步：開出類型選擇為 true；資料未完成開資料卡為 false', async () => {
    let entryRef: ReturnType<typeof useCreateEventEntry> | null = null;
    function Probe() {
      const entry = useCreateEventEntry(viewer);
      entryRef = entry;
      return <>{entry.overlays}</>;
    }
    const first = render(<Probe />);
    let opened = false;
    await act(async () => { opened = await entryRef!.onClick(); });
    expect(opened).toBe(true);
    first.unmount();
    _resetCreateEntryProfileCacheForTest();
    mocks.load.mockResolvedValue({ ...complete, gender: '' });
    render(<Probe />);
    await act(async () => { opened = await entryRef!.onClick(); });
    expect(opened).toBe(false);
  });
});
