import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { _resetChunkReloadGuardForTest, installChunkReloadGuard, isChunkReloadScheduled } from '@/core/chunk-reload';
import { _resetRefreshReloadForTest } from '@/core/refresh-reload';
import { _resetReloadSafetyForTest } from '@/core/reload-safety';
import { ACTIVE_SPORT_STORAGE_KEY, _resetSportFilterForTest } from '@/core/sport-filter';
import { _resetUseEventsForTest } from '../data/use-events';
import { _clearEventsSnapshotForTest } from '../data/events-snapshot-cache';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { getEventsRepo, type EventsRepo } from '../data/events-repo';
import { loadViewerRegistrations } from '../data/viewer-registrations';
import { useViewer } from '@/features/profile/data/viewer';
import * as favoritesMod from '../data/favorites';
import ActivitiesPage from './ActivitiesPage';

const loader = vi.hoisted(() => ({
  loadCalls: 0,
  prefetchScheduled: 0,
  failNext: false,
  hold: false,
  held: [] as Array<{
    resolve: (component: (props: { open?: boolean }) => unknown) => void;
    reject: (reason?: unknown) => void;
  }>,
}));
const entry = vi.hoisted(() => ({
  canCreate: false,
  formOpen: false,
  busy: false,
  closeForm: vi.fn(),
  onClick: vi.fn().mockResolvedValue(false),
}));

vi.mock('@/features/events/data/events-repo', () => ({ getEventsRepo: vi.fn() }));
vi.mock('../data/favorites', () => ({
  loadFavorites: vi.fn(),
  saveFavorites: vi.fn(),
  toggleEventInFavorites: vi.fn(),
}));
vi.mock('../data/viewer-registrations', () => ({ loadViewerRegistrations: vi.fn() }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: vi.fn() }));
vi.mock('../components/event-form/use-create-event-entry', () => ({
  useCreateEventEntry: () => ({
    canCreate: entry.canCreate,
    profileLocked: false,
    busy: entry.busy,
    buttonProps: { lockedClass: '', 'aria-disabled': 'false' as const },
    onClick: () => entry.onClick(),
    onClickCustom: vi.fn(),
    preset: null,
    intensity: '',
    formOpen: entry.formOpen,
    closeForm: () => entry.closeForm(),
    overlays: null,
  }),
}));
function FakeEventFormModal(props: { open?: boolean }) {
  return props.open ? <div data-testid="event-form-modal">建立活動對話框</div> : null;
}

vi.mock('@/features/home/data/event-form-loader', () => ({
  loadEventFormModal: () => {
    loader.loadCalls += 1;
    if (loader.failNext) return Promise.reject(new Error('chunk load failed'));
    if (loader.hold) {
      return new Promise((resolve, reject) => {
        loader.held.push({ resolve, reject });
      });
    }
    return Promise.resolve(FakeEventFormModal);
  },
  scheduleEventFormPrefetch: () => {
    loader.prefetchScheduled += 1;
    return () => undefined;
  },
}));

function mount() {
  return render(
    <LocationProvider>
      <ActivitiesPage />
    </LocationProvider>,
  );
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

beforeEach(async () => {
  try { localStorage.removeItem(ACTIVE_SPORT_STORAGE_KEY); } catch { /* ignore */ }
  _resetSportFilterForTest();
  _resetUseEventsForTest();
  _clearEventsSnapshotForTest();
  vi.clearAllMocks();
  loader.loadCalls = 0;
  loader.prefetchScheduled = 0;
  loader.failNext = false;
  loader.hold = false;
  loader.held.length = 0;
  entry.canCreate = false;
  entry.formOpen = false;
  entry.closeForm = vi.fn();
  entry.onClick = vi.fn().mockResolvedValue(false);
  entry.busy = false;
  toast.clear();
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
  history.replaceState(null, '', '/activities');
  vi.mocked(getEventsRepo).mockReturnValue({
    loadEventsStatic: vi.fn<EventsRepo['loadEventsStatic']>().mockResolvedValue(['events']),
    ensureTerminalEventsLoaded: vi.fn().mockResolvedValue(['events']),
    loadMoreTerminalEvents: vi.fn().mockResolvedValue(0),
    dropEvent: vi.fn(),
    getSnapshot: () => ({ active: [], terminal: [] }),
  });
  vi.mocked(loadViewerRegistrations).mockResolvedValue([]);
  vi.mocked(favoritesMod.loadFavorites).mockResolvedValue({ events: [], tournaments: [] });
  vi.mocked(favoritesMod.saveFavorites).mockResolvedValue(undefined);
  vi.mocked(useViewer).mockReturnValue({
    uid: 'viewer',
    teamIds: new Set(),
    roleLevel: 0,
    role: 'user',
    displayName: 'Viewer',
    pictureUrl: null,
    capabilities: [],
    hasPermission: () => false,
  });
});

afterEach(() => {
  cleanup();
  toast.clear();
  _setDictLoaderForTest(null);
  history.replaceState(null, '', '/');
});

describe('ActivitiesPage 開團表單 lazy', () => {
  it('原始碼守門：不靜態 import EventFormModal，列表仍直接引入 activity.css', () => {
    const source = readFileSync(resolve('src/features/events/pages/ActivitiesPage.tsx'), 'utf8');
    const staticImports = [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm)]
      .map((m) => m[1] ?? '');
    expect(staticImports.filter((spec) => /(^|\/)EventFormModal$/.test(spec))).toEqual([]);
    expect(source).toContain('loadEventFormModal');
    expect(source).toContain("import '../legacy/activity.css'");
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
      mount();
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

    it('等待中頁面卸載：不提示', async () => {
      const show = vi.spyOn(toast, 'show').mockImplementation(() => undefined as never);
      window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
      const view = mount();
      await wait(300);
      view.unmount();
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await wait(600);
      expect(isChunkReloadScheduled()).toBe(false);
      expect(show).not.toHaveBeenCalled();
      expect(entry.closeForm).not.toHaveBeenCalled();
    });
  });

  it('表單沒打開時不下載；有建立權限只預載，畫面還沒有對話框', async () => {
    const closed = mount();
    await flush();
    expect(loader.loadCalls).toBe(0);
    expect(loader.prefetchScheduled).toBe(0);
    expect(screen.queryByTestId('event-form-modal')).toBeNull();
    closed.unmount();

    entry.canCreate = true;
    mount();
    await flush();
    expect(loader.prefetchScheduled).toBe(1);
    expect(loader.loadCalls).toBe(0);
    expect(screen.queryByTestId('event-form-modal')).toBeNull();
  });

  it('表單打開才下載並掛上；載入失敗則提示並關閉', async () => {
    entry.formOpen = true;
    const view = mount();
    expect(await screen.findByTestId('event-form-modal')).toBeTruthy();
    expect(loader.loadCalls).toBeGreaterThan(0);
    view.unmount();

    const showSpy = vi.spyOn(toast, 'show').mockImplementation(() => undefined as never);
    loader.failNext = true;
    loader.loadCalls = 0;
    entry.formOpen = true;
    mount();
    await flush();
    await waitFor(() => expect(showSpy).toHaveBeenCalledTimes(1));
    expect(showSpy).toHaveBeenCalledWith({ message: '活動建立功能載入失敗，請稍後再試' });
    expect(entry.closeForm).toHaveBeenCalled();
    expect(screen.queryByTestId('event-form-modal')).toBeNull();
    showSpy.mockRestore();
  });

  function loadingNode(): Element | null {
    return document.querySelector('#create-event-modal .reg-loading[role="status"]');
  }

  it('表單 chunk 未到時顯示載入中，到了就換成表單', async () => {
    loader.hold = true;
    entry.canCreate = true;
    entry.formOpen = true;
    mount();
    await flush();

    const loading = loadingNode() as HTMLElement | null;
    expect(loading).not.toBeNull();
    expect(loading?.textContent).toBe('活動資料載入中...');
    expect(loading?.style.whiteSpace).toBe('nowrap');
    const title = document.getElementById('ce-form-loading-title') as HTMLElement | null;
    expect(title?.textContent).toBe('新增活動');
    expect(title?.style.whiteSpace).toBe('nowrap');
    expect(screen.queryByTestId('event-form-modal')).toBeNull();
    expect(loader.loadCalls).toBe(1);
    fireEvent.click(document.querySelector('#create-event-modal .modal-close') as HTMLButtonElement);
    expect(entry.closeForm).toHaveBeenCalledTimes(1);

    await act(async () => {
      loader.held[0]?.resolve(FakeEventFormModal);
      await Promise.resolve();
    });
    expect(loadingNode()).toBeNull();
    expect(screen.getByTestId('event-form-modal')).toBeTruthy();
    expect(document.querySelectorAll('#create-event-modal')).toHaveLength(0);
  });

  it('載入失敗：提示並關閉後，載入中節點收起', async () => {
    loader.hold = true;
    entry.formOpen = true;
    const view = mount();
    await flush();
    expect(loadingNode()).not.toBeNull();

    const showSpy = vi.spyOn(toast, 'show').mockImplementation(() => undefined as never);
    await act(async () => {
      loader.held[0]?.reject(new Error('chunk load failed'));
      await Promise.resolve();
    });
    await waitFor(() => expect(showSpy).toHaveBeenCalledTimes(1));
    expect(showSpy).toHaveBeenCalledWith({ message: '活動建立功能載入失敗，請稍後再試' });
    expect(entry.closeForm).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('event-form-modal')).toBeNull();

    entry.formOpen = false;
    view.rerender(
      <LocationProvider>
        <ActivitiesPage />
      </LocationProvider>,
    );
    expect(loadingNode()).toBeNull();
    showSpy.mockRestore();
  });

  it('載入中再點「我要開團」不重跑開團，也不多掛一個載入殼', async () => {
    loader.hold = true;
    entry.canCreate = true;
    entry.formOpen = true;
    mount();
    await flush();
    expect(loadingNode()).not.toBeNull();
    expect(entry.onClick).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '＋我要開團' }));
    await flush();
    expect(entry.onClick).not.toHaveBeenCalled();
    expect(loader.loadCalls).toBe(1);
    expect(document.querySelectorAll('#create-event-modal')).toHaveLength(1);

    await act(async () => {
      loader.held[0]?.resolve(FakeEventFormModal);
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: '＋我要開團' }));
    expect(entry.onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('event-form-modal')).toBeTruthy();
  });
});

describe('ActivitiesPage 我要開團按下就轉圈（站長 12-01，與首頁同做法）', () => {
  it('個人資料那段（onClick）開出下一步後才下載表單；沒開出不下載', async () => {
    entry.canCreate = true;
    let finish!: (opened: boolean) => void;
    entry.onClick = vi.fn(() => new Promise<boolean>((done) => { finish = done; }));
    mount();
    await flush();
    fireEvent.click(screen.getByRole('button', { name: '＋我要開團' }));
    await flush();
    expect(entry.onClick).toHaveBeenCalledTimes(1);
    expect(loader.loadCalls).toBe(0);
    await act(async () => finish(true));
    await flush();
    expect(loader.loadCalls).toBe(1);

    entry.onClick = vi.fn().mockResolvedValue(false);
    fireEvent.click(screen.getByRole('button', { name: '＋我要開團' }));
    await flush();
    expect(loader.loadCalls).toBe(1);
  });

  it('busy 時加號換成轉圈、帶 aria-busy；平常是加號', async () => {
    entry.canCreate = true;
    mount();
    await flush();
    const button = document.getElementById('activity-create-btn') as HTMLButtonElement;
    expect(button.getAttribute('aria-busy')).toBeNull();
    expect(button.querySelector('svg')).not.toBeNull();
    expect(button.querySelector('.busy-spinner')).toBeNull();
    cleanup();
    entry.busy = true;
    mount();
    await flush();
    const busyButton = document.getElementById('activity-create-btn') as HTMLButtonElement;
    expect(busyButton.getAttribute('aria-busy')).toBe('true');
    expect(busyButton.querySelector('.busy-spinner')).not.toBeNull();
    expect(busyButton.querySelector('svg')).toBeNull();
    expect(busyButton.textContent).toContain('我要開團');
  });
});
