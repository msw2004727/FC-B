import { _resetChunkReloadGuardForTest, installChunkReloadGuard, isChunkReloadScheduled } from '@/core/chunk-reload';
import { _resetRefreshReloadForTest } from '@/core/refresh-reload';
import { _resetReloadSafetyForTest } from '@/core/reload-safety';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';
import { _resetUseEventsForTest } from '@/features/events/data/use-events';
import { getEventsRepo } from '@/features/events/data/events-repo';
import { useViewer, type ViewerView } from '@/features/profile/data/viewer';
import { toast } from '@/ui/Toast';
import { loadActiveAnnouncements } from '../data/announcements';
import { loadActiveBanners } from '../data/banners';
import { resolveNextActivity } from '../data/next-activity';
import HomePage from './HomePage';

// A1：EventFormModal（約 105 KB JS＋activity.css）不在首頁關鍵路徑。
// formModule.loads 是「表單模組工廠被執行幾次」，模組被載入後會留在快取，所以只用在最前面的「還沒載入」案例；
// 之後的案例改看畫面與載入器被呼叫的次數。
const formModule = vi.hoisted(() => ({ loads: 0, props: [] as Array<Record<string, unknown>> }));
const loader = vi.hoisted(() => ({
  loadCalls: 0,
  prefetchScheduled: 0,
  failNext: false,
}));
const entry = vi.hoisted(() => ({
  canCreate: false,
  formOpen: false,
  busy: false,
  closeForm: undefined as unknown as () => void,
  onClick: undefined as unknown as () => Promise<boolean>,
}));

vi.mock('preact-iso', () => ({
  useLocation: () => ({ url: '/', path: '/', query: {}, route: vi.fn() }),
}));

vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/i18n')>()),
  useT: () => (key: string) => key,
}));

vi.mock('@/features/events/data/events-repo', () => ({ getEventsRepo: vi.fn() }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: vi.fn() }));
vi.mock('@/features/home/data/next-activity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/home/data/next-activity')>()),
  resolveNextActivity: vi.fn(),
}));
vi.mock('@/features/home/data/banners', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/home/data/banners')>()),
  loadActiveBanners: vi.fn(),
}));
vi.mock('@/features/home/data/announcements', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/home/data/announcements')>()),
  loadActiveAnnouncements: vi.fn(),
}));

vi.mock('../data/event-form-loader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/event-form-loader')>();
  return {
    ...actual,
    loadEventFormModal: () => {
      loader.loadCalls += 1;
      if (loader.failNext) return Promise.reject(new Error('chunk load failed'));
      return actual.loadEventFormModal();
    },
    scheduleEventFormPrefetch: () => {
      loader.prefetchScheduled += 1;
      return () => undefined;
    },
  };
});

vi.mock('@/features/events/components/event-form/use-create-event-entry', () => ({
  useCreateEventEntry: () => ({
    canCreate: entry.canCreate,
    profileLocked: false,
    busy: entry.busy,
    buttonProps: { lockedClass: '', 'aria-disabled': 'false' },
    onClick: () => entry.onClick(),
    onClickCustom: vi.fn(),
    preset: null,
    intensity: '',
    formOpen: entry.formOpen,
    closeForm: entry.closeForm,
    overlays: null,
  }),
}));

vi.mock('@/features/events/components/EventFormModal', () => {
  formModule.loads += 1;
  return {
    EventFormModal: (props: Record<string, unknown>) => {
      formModule.props.push(props);
      return props.open ? <div data-testid="event-form-modal">建立活動對話框</div> : null;
    },
  };
});

function makeViewer(uid: string | null): ViewerView {
  return {
    uid,
    teamIds: new Set(),
    roleLevel: 0,
    role: 'user',
    displayName: uid,
    pictureUrl: null,
    capabilities: [],
    hasPermission: () => false,
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  formModule.props.length = 0;
  loader.loadCalls = 0;
  loader.prefetchScheduled = 0;
  loader.failNext = false;
  entry.canCreate = false;
  entry.formOpen = false;
  entry.busy = false;
  entry.closeForm = vi.fn();
  entry.onClick = vi.fn().mockResolvedValue(false);
  _resetUseEventsForTest();
  vi.mocked(useViewer).mockReturnValue(makeViewer('u1'));
  vi.mocked(resolveNextActivity).mockResolvedValue(null);
  vi.mocked(loadActiveBanners).mockResolvedValue([]);
  vi.mocked(loadActiveAnnouncements).mockResolvedValue([]);
  vi.mocked(getEventsRepo).mockReturnValue({
    loadEventsStatic: vi.fn().mockResolvedValue(['events']),
    ensureTerminalEventsLoaded: vi.fn().mockResolvedValue(['events']),
    loadMoreTerminalEvents: vi.fn().mockResolvedValue(0),
    dropEvent: vi.fn(),
    getSnapshot: () => ({ active: [], terminal: [] }),
  });
});

afterEach(() => {
  cleanup();
});

describe('HomePage 開團表單延遲載入（A1）', () => {
  // 必須排第一：模組一旦載入就留在快取，之後無法再觀察「尚未載入」。
  it('沒有開團意圖時，表單模組完全沒被載入，也沒有預載排程', async () => {
    render(<HomePage />);
    await flush();
    expect(formModule.loads).toBe(0);
    expect(loader.loadCalls).toBe(0);
    expect(loader.prefetchScheduled).toBe(0);
    expect(screen.queryByTestId('event-form-modal')).toBeNull();
  });

  it('只有「有建立權限」的人才排空閒預載', async () => {
    entry.canCreate = true;
    render(<HomePage />);
    await flush();
    expect(loader.prefetchScheduled).toBe(1);
    expect(loader.loadCalls).toBe(0);
    expect(screen.queryByTestId('event-form-modal')).toBeNull();
  });

  it('formOpen 變 true 才載入並顯示表單，且以 mode=create 開啟', async () => {
    const { rerender } = render(<HomePage />);
    await flush();
    expect(loader.loadCalls).toBe(0);

    entry.canCreate = true;
    entry.formOpen = true;
    rerender(<HomePage />);

    expect(await screen.findByTestId('event-form-modal')).toBeTruthy();
    expect(loader.loadCalls).toBeGreaterThanOrEqual(1);
    expect(formModule.props.at(-1)).toMatchObject({ open: true, mode: 'create' });
  });

  it('表單關閉後元件仍保持掛載（open=false），再開啟不再呼叫載入器', async () => {
    entry.canCreate = true;
    entry.formOpen = true;
    const { rerender } = render(<HomePage />);
    expect(await screen.findByTestId('event-form-modal')).toBeTruthy();
    const callsAfterFirstOpen = loader.loadCalls;

    entry.formOpen = false;
    rerender(<HomePage />);
    await flush();
    expect(screen.queryByTestId('event-form-modal')).toBeNull();
    expect(formModule.props.at(-1)).toMatchObject({ open: false });

    entry.formOpen = true;
    rerender(<HomePage />);
    expect(await screen.findByTestId('event-form-modal')).toBeTruthy();
    expect(loader.loadCalls).toBe(callsAfterFirstOpen);
  });

  it('按「我要開團」：個人資料那段（onClick）完成並開出下一步後才下載表單；沒開出（例如資料未完成）不下載（站長 12-01 方案甲）', async () => {
    entry.canCreate = true;
    let finish!: (opened: boolean) => void;
    entry.onClick = vi.fn(() => new Promise<boolean>((done) => { finish = done; }));
    render(<HomePage />);
    await flush();
    const button = (await screen.findAllByRole('button', { name: '我要開團' }))
      .find((el) => el.getAttribute('data-home-next-action') === 'create') as HTMLButtonElement;
    act(() => { button.click(); });
    await flush();
    expect(entry.onClick).toHaveBeenCalledTimes(1);
    expect(loader.loadCalls).toBe(0);
    await act(async () => finish(true));
    await flush();
    expect(loader.loadCalls).toBe(1);

    entry.onClick = vi.fn().mockResolvedValue(false);
    act(() => { button.click(); });
    await flush();
    expect(loader.loadCalls).toBe(1);
  });

  it('busy 時「我要開團」顯示轉圈並帶 aria-busy，加號圖示換掉', async () => {
    entry.canCreate = true;
    entry.busy = true;
    render(<HomePage />);
    await flush();
    const button = (await screen.findAllByRole('button', { name: '我要開團' }))
      .find((el) => el.getAttribute('data-home-next-action') === 'create') as HTMLButtonElement;
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.querySelector('.busy-spinner')).not.toBeNull();
    expect(button.querySelector('svg')).toBeNull();
  });

  it('載入失敗：提示並關閉表單，不顯示對話框', async () => {
    const showSpy = vi.spyOn(toast, 'show').mockImplementation(() => undefined as never);
    loader.failNext = true;
    entry.canCreate = true;
    entry.formOpen = true;
    render(<HomePage />);
    await flush();

    await waitFor(() => expect(showSpy).toHaveBeenCalledTimes(1));
    expect(showSpy).toHaveBeenCalledWith({ message: '活動建立功能載入失敗，請稍後再試' });
    expect(entry.closeForm).toHaveBeenCalled();
    expect(screen.queryByTestId('event-form-modal')).toBeNull();
    showSpy.mockRestore();
  });

  describe('缺檔、已排自動重載（真的守門）', () => {
    beforeEach(() => {
      installChunkReloadGuard();
      vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
      loader.failNext = true;
      entry.canCreate = true;
      entry.formOpen = true;
    });
    afterEach(() => {
      _resetRefreshReloadForTest();
      _resetChunkReloadGuardForTest();
      _resetReloadSafetyForTest();
      history.replaceState(null, '', '/');
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });
    const wait = (ms: number): Promise<void> => act(async () => { await new Promise((ok) => setTimeout(ok, ms)); }) as Promise<void>;

    it.each([['重載取消', false], ['換到別頁、舊頁還掛著', true]])('先不提示、不關，等待也不擋重載；%s', async (_name, left) => {
      const show = vi.spyOn(toast, 'show').mockImplementation(() => undefined as never);
      const event = new Event('vite:preloadError', { cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      render(<HomePage />);
      await wait(600);
      expect(isChunkReloadScheduled()).toBe(true);
      expect(show).not.toHaveBeenCalled();
      expect(entry.closeForm).not.toHaveBeenCalled();
      if (left) history.replaceState(null, '', '/teams');
      else vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await wait(600);
      expect(isChunkReloadScheduled()).toBe(false);
      // 已離開就不提示，但等待狀態照樣收掉。
      expect(show.mock.calls).toEqual(left ? [] : [[{ message: '活動建立功能載入失敗，請稍後再試' }]]);
      expect(entry.closeForm).toHaveBeenCalledTimes(1);
    });

    it('等表單檔時兩個「我要開團」都轉圈，也不擋重載；重載取消、關掉後停止', async () => {
      vi.spyOn(toast, 'show').mockImplementation(() => undefined as never);
      vi.mocked(loadActiveBanners).mockResolvedValue([{ id: 'b1', title: '橫幅', image: 'https://img.test/b1.jpg' }] as never);
      window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
      const view = render(<HomePage />);
      await wait(600);
      const spinning = (): Array<string | null> => ['.banner-create-event-btn', '[data-home-next-action="create"]']
        .map((selector) => document.querySelector(selector)!.getAttribute('aria-busy'));
      await waitFor(() => expect(document.querySelector('[data-home-next-action="create"]')).not.toBeNull());
      expect(spinning()).toEqual(['true', 'true']);
      expect(isChunkReloadScheduled()).toBe(true);
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await wait(600);
      expect(entry.closeForm).toHaveBeenCalledTimes(1);
      entry.formOpen = false;
      view.rerender(<HomePage />);
      expect(spinning()).toEqual([null, null]);
    });

    it('等待中頁面卸載：不提示', async () => {
      const show = vi.spyOn(toast, 'show').mockImplementation(() => undefined as never);
      window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
      const view = render(<HomePage />);
      await wait(300);
      view.unmount();
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await wait(600);
      expect(isChunkReloadScheduled()).toBe(false);
      expect(show).not.toHaveBeenCalled();
      expect(entry.closeForm).not.toHaveBeenCalled();
    });
  });

  it('等表單檔時再按一次：略過，不重開類型選擇', async () => {
    loader.failNext = true;
    entry.canCreate = true;
    entry.formOpen = true;
    installChunkReloadGuard();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
    render(<HomePage />);
    await flush();
    const button = (await screen.findAllByRole('button', { name: '我要開團' }))
      .find((el) => el.getAttribute('data-home-next-action') === 'create') as HTMLButtonElement;
    act(() => { button.click(); });
    await flush();
    expect(entry.onClick).not.toHaveBeenCalled();
    _resetRefreshReloadForTest();
    _resetChunkReloadGuardForTest();
    _resetReloadSafetyForTest();
    vi.unstubAllGlobals();
  });

  it('原始碼守門：HomePage 與開團入口 hook 不得靜態 import 表單元件', () => {
    const sources = import.meta.glob(
      [
        './HomePage.tsx',
        '../data/event-form-loader.ts',
        '../../events/components/event-form/use-create-event-entry.tsx',
        '../../events/components/event-form/use-event-form-post-save.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>;
    expect(Object.keys(sources).length).toBe(4);
    for (const [file, source] of Object.entries(sources)) {
      const staticImports = [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm)]
        .map((m) => m[1] ?? '');
      const offending = staticImports.filter((spec) => /(^|\/)EventFormModal$/.test(spec));
      expect(offending, `${file} 靜態 import 了 EventFormModal`).toEqual([]);
    }
  });
});
