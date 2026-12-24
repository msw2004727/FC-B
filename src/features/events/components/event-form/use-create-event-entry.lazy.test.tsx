import { act, cleanup, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewerView } from '@/features/profile/data/viewer';
import { useCreateEventEntry, type CreateEventEntry } from './use-create-event-entry';
import type { CreateEventSheets } from './create-event-sheets-loader';
import * as sheetsModule from './create-event-sheets';

// 開團彈窗改延後載入：驗證「還沒載好」「載入失敗」「載好後」三種情況，使用者看到的結果和原本一致。

const mocks = vi.hoisted(() => ({
  loaded: null as unknown,
  load: vi.fn(),
  prefetch: vi.fn(),
  show: vi.fn(),
  allowed: true,
}));

vi.mock('./create-event-sheets-loader', () => ({
  getCreateEventSheets: () => mocks.loaded,
  loadCreateEventSheets: mocks.load,
  scheduleCreateEventSheetsPrefetch: mocks.prefetch,
}));
vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.show } }));
vi.mock('@/core/overlay-back', () => ({ pushOverlay: () => () => undefined }));
vi.mock('../../data/event-create-guard', () => ({ canCreateEvent: () => mocks.allowed }));
vi.mock('../../data/event-create-context', () => ({
  createEventContextFromViewer: (viewer: ViewerView) => viewer.uid ? {} : null,
}));

const viewer = { uid: 'u1', role: 'user', displayName: '主辦人' } as ViewerView;
let entry: CreateEventEntry;

function Probe({ value = viewer }: { value?: ViewerView }) {
  entry = useCreateEventEntry(value);
  return <>{entry.overlays}</>;
}

function pendingLoad(): { finish(): Promise<void>; fail(): Promise<void> } {
  let resolve!: (sheets: CreateEventSheets) => void;
  let reject!: (error: Error) => void;
  mocks.load.mockImplementationOnce(() => new Promise<CreateEventSheets>((ok, no) => {
    resolve = ok;
    reject = no;
  }));
  return {
    finish: () => act(async () => {
      mocks.loaded = sheetsModule;
      resolve(sheetsModule);
    }),
    fail: () => act(async () => reject(new Error('chunk load failed'))),
  };
}

async function click(): Promise<boolean> {
  let result!: Promise<boolean>;
  await act(async () => { result = entry.onClick(); });
  return result;
}

/** act 回傳值會被攤平，這裡用物件包住尚未完成的 onClick 結果。 */
async function press(): Promise<{ result: Promise<boolean> }> {
  let result!: Promise<boolean>;
  await act(async () => { result = entry.onClick(); });
  return { result };
}

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
  vi.clearAllMocks();
  mocks.load.mockReset();
  mocks.prefetch.mockReturnValue(() => undefined);
  mocks.loaded = null;
  mocks.allowed = true;
});

afterEach(() => cleanup());

describe('useCreateEventEntry：開團彈窗延後載入', () => {
  it('有建立權限才排空閒預載；沒權限不排、按了也不下載', async () => {
    mocks.allowed = false;
    render(<Probe />);
    expect(await click()).toBe(false);
    expect(mocks.prefetch).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
    cleanup();
    mocks.allowed = true;
    render(<Probe />);
    await act(async () => undefined);
    expect(mocks.prefetch).toHaveBeenCalledTimes(1);
  });

  it('已載好：點下去當場開出類型選擇，不再呼叫載入器、不轉圈', async () => {
    mocks.loaded = sheetsModule;
    render(<Probe />);
    expect(await click()).toBe(true);
    expect(screen.getByText('選擇活動類型')).toBeTruthy();
    expect(entry.busy).toBe(false);
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('還沒載好：轉圈、連點無效，載好後開出類型選擇', async () => {
    const pending = pendingLoad();
    render(<Probe />);
    const { result } = await press();
    expect(entry.busy).toBe(true);
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    expect(await click()).toBe(false);
    expect(mocks.load).toHaveBeenCalledTimes(1);
    await pending.finish();
    expect(await result).toBe(true);
    expect(entry.busy).toBe(false);
    expect(screen.getByText('選擇活動類型')).toBeTruthy();
  });

  it('載入失敗：提示、不開彈窗，再點一次可重試', async () => {
    const first = pendingLoad();
    render(<Probe />);
    const { result } = await press();
    await first.fail();
    expect(await result).toBe(false);
    expect(entry.busy).toBe(false);
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    expect(mocks.show).toHaveBeenCalledWith({ message: '活動建立功能載入失敗，請稍後再試' });

    const second = pendingLoad();
    const retry = await press();
    await second.finish();
    expect(await retry.result).toBe(true);
    expect(screen.getByText('選擇活動類型')).toBeTruthy();
  });

  it('下載期間切換帳號：不開彈窗、不提示', async () => {
    const pending = pendingLoad();
    const view = render(<Probe />);
    const { result } = await press();
    view.rerender(<Probe value={{ ...viewer, uid: 'u2' }} />);
    await pending.finish();
    expect(await result).toBe(false);
    expect(screen.queryByText('選擇活動類型')).toBeNull();
    expect(mocks.show).not.toHaveBeenCalled();
  });

  it('俱樂部入口直接開表單，不需要彈窗分塊', async () => {
    render(<Probe />);
    await act(async () => { entry.onClickCustom({ teamIds: ['tm_test_1'], teamNames: ['測試'], sportTag: 'badminton' }); });
    expect(entry.formOpen).toBe(true);
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
