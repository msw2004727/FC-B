import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tallied = vi.hoisted(() => [] as string[]);
vi.mock('@/core/tally', async (original) => ({
  ...(await original<typeof import('@/core/tally')>()),
  tally: (key: string) => { tallied.push(key); },
}));
beforeEach(() => { tallied.length = 0; });
import type { ViewerView } from '@/features/profile/data/viewer';
import { useCreateEventEntry } from './use-create-event-entry';
import type { EventFormPreset } from '../EventFormModal';

// 12-19 站長：個人資料沒填完也能開團。取代原本「讀 users/{uid}、缺性別／生日／地區就跳資料卡」的測試；
// 這裡改驗：不讀個人資料、不下載資料卡、按鈕不鎖，權限守門、preset、切換帳號照舊。

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  editors: vi.fn(),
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
// 若入口又去讀個人資料或載入資料卡，這兩個 mock 會被呼叫，測試就會失敗。
vi.mock('@/features/profile/data/profile-model', () => ({
  loadUserProfile: mocks.load,
}));
vi.mock('@/features/profile/ui/editors', () => {
  mocks.editors();
  return { needsFirstLogin: () => true, FirstLoginEditor: () => null };
});

const viewer = { uid: 'u1', role: 'user', displayName: '主辦人' } as ViewerView;

const customPreset: EventFormPreset = {
  teamIds: ['tm_test_1'],
  teamNames: ['測試俱樂部'],
  sportTag: 'badminton',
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
        onClick={entry.onClick}
      >
        我要開團
      </button>
      <button onClick={() => entry.onClickCustom(customPreset)}>俱樂部入口</button>
      <button onClick={entry.closeForm}>關閉表單</button>
      <output data-testid="locked">{String(entry.profileLocked)}</output>
      <output data-testid="form-open">{String(entry.formOpen)}</output>
      <output data-testid="entry-preset">{JSON.stringify(entry.preset)}</output>
      <output data-testid="entry-intensity">{entry.intensity}</output>
      {entry.overlays}
    </>
  );
}

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
  vi.clearAllMocks();
  mocks.allowed = true;
});

afterEach(() => {
  cleanup();
});

describe('useCreateEventEntry（不再要求先完成個人資料）', () => {
  it('按鈕不鎖：profileLocked false、aria-disabled false、沒有資料未完成標記與提示', () => {
    render(<Harness />);
    const button = screen.getByText('我要開團');
    expect(screen.getByTestId('locked').textContent).toBe('false');
    expect(button.getAttribute('aria-disabled')).toBe('false');
    expect(button.getAttribute('data-profile-incomplete')).toBeNull();
    expect(button.getAttribute('title')).toBeNull();
    expect(button.className).toBe('');
  });

  it('一般入口直接開類型選擇，不讀個人資料、不載入資料卡、不提示補資料', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    await screen.findByText('選擇活動類型');
    fireEvent.click(screen.getByText('自訂活動'));
    expect(screen.getByText('選擇活動分類')).toBeTruthy();
    fireEvent.click(screen.getByText('一般'));
    expect(screen.getByTestId('form-open').textContent).toBe('true');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    expect(screen.getByTestId('entry-intensity').textContent).toBe('');
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.editors).not.toHaveBeenCalled();
    expect(mocks.show).not.toHaveBeenCalled();
    expect(tallied).toEqual(['fl_create_event_1', 'fl_create_event_2']);
  });

  it('俱樂部入口直接開表單並保存 preset，不開類型選擇', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await waitFor(() => {
      expect(screen.getByTestId('form-open').textContent).toBe('true');
    });
    expect(screen.getByTestId('entry-preset').textContent).toBe(JSON.stringify(customPreset));
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    expect(mocks.load).not.toHaveBeenCalled();
    expect(tallied).toEqual(['fl_create_event_1', 'fl_create_event_2']);
  });

  it('權限不足：一般與俱樂部入口都提示、不開任何下一步', () => {
    mocks.allowed = false;
    render(<Harness />);
    fireEvent.click(screen.getByText('我要開團'));
    fireEvent.click(screen.getByText('俱樂部入口'));
    expect(mocks.show).toHaveBeenCalledTimes(2);
    expect(mocks.show).toHaveBeenCalledWith({ message: '權限不足：需要建立活動權限' });
    expect(screen.getByTestId('form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    expect(tallied).toEqual(['fl_create_event_1', 'fl_create_event_1']);
  });

  it('關閉後清除 preset', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await waitFor(() => {
      expect(screen.getByTestId('form-open').textContent).toBe('true');
    });
    fireEvent.click(screen.getByText('關閉表單'));
    expect(screen.getByTestId('form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
  });

  it('切換 UID 清除已開啟表單的 preset', async () => {
    const view = render(<Harness />);
    fireEvent.click(screen.getByText('俱樂部入口'));
    await waitFor(() => {
      expect(screen.getByTestId('form-open').textContent).toBe('true');
    });
    view.rerender(<Harness value={{ ...viewer, uid: 'u2' }} />);
    expect(screen.getByTestId('form-open').textContent).toBe('false');
    expect(screen.getByTestId('entry-preset').textContent).toBe('null');
  });

  it('onClick 回傳是否開出下一步：有權限 true、沒權限 false', async () => {
    let entryRef: ReturnType<typeof useCreateEventEntry> | null = null;
    function Probe() {
      const entry = useCreateEventEntry(viewer);
      entryRef = entry;
      return <>{entry.overlays}</>;
    }
    render(<Probe />);
    let opened = false;
    await act(async () => { opened = await entryRef!.onClick(); });
    expect(opened).toBe(true);
    mocks.allowed = false;
    await act(async () => { opened = await entryRef!.onClick(); });
    expect(opened).toBe(false);
  });
});
