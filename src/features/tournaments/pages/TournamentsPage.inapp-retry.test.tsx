// 站長 12-22 新行為：讀取失敗（onGate(false) 或 'error'）gate 留 pending、切換列與骨架留著，
// 1 秒後自動重掛站內區塊一次（fresh=true）；再失敗才顯示站內失敗畫面（role=alert、內有「重試」鈕）。
// 12 秒上限到了同樣顯示失敗畫面（不退回外部、不關閘）；晚到的通過直接顯示站內；
// 使用者已點外部就不搶回，之後點站內直接看到站內。
// 'chunk' 失敗不自動重試，直接失敗畫面；按重試走 refreshThenReload，isSubmitting 為真時改跳 showReloadBusyToast。
// 只有伺服器明確 denied 才 gate closed、不畫切換列、只看外部。
// ?src=ext 進頁：判定中不畫切換；讀取失敗或 2 秒逾時仍看外部、gate 留 pending、補切換列、不自動重試；
// 點「站內」才重掛 fresh 重讀、回骨架、重新起算 12 秒上限；晚到的通過仍停在外部。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewerView } from '@/features/profile/data/viewer';
import zhTw from '../locales/zh-TW.json';
import TournamentsPage, {
  COMPETITIONS_GATE_TIMEOUT_MS,
  COMPETITIONS_PREFER_IN_CAP_MS,
} from './TournamentsPage';
import { resetCardsCacheForTest } from '../data/cards-cache';

function flatten(obj: Record<string, unknown>, prefix: string, out: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = `${prefix}.${key}`;
    if (value && typeof value === 'object') flatten(value as Record<string, unknown>, path, out);
    else out[path] = String(value);
  }
  return out;
}
const dict = flatten(zhTw as Record<string, unknown>, 'tournaments');
// 測試檔的語系若還沒有這兩個鍵，補上正式頁面會用到的文字。
if (!dict['tournaments.loadError']) dict['tournaments.loadError'] = '載入失敗';
if (!dict['tournaments.retry']) dict['tournaments.retry'] = '重試';

vi.mock('@/feature-overrides', () => ({
  COMPETITIONS_ENABLED: true,
  FEATURE_OVERRIDES: { competitions: true },
}));

type Report = (open: boolean, reason?: 'denied' | 'error' | 'chunk') => void;
const gateCtl = vi.hoisted(() => ({
  mounts: 0,
  fresh: [] as boolean[],
  report: null as null | ((open: boolean, reason?: 'denied' | 'error' | 'chunk') => void),
  ready: null as null | (() => void),
}));

vi.mock('@/features/competitions/components/InAppSection', async () => {
  const { useEffect, useRef } = await import('preact/hooks');
  const { h } = await import('preact');
  return {
    InAppSection: (props: { active: boolean; fresh?: boolean; onGate?: Report; onReady?: () => void }) => {
      const onGate = useRef(props.onGate);
      onGate.current = props.onGate;
      const onReady = useRef(props.onReady);
      onReady.current = props.onReady;
      useEffect(() => {
        gateCtl.mounts += 1;
        gateCtl.fresh.push(Boolean(props.fresh));
        gateCtl.report = (open, reason) => onGate.current?.(open, reason);
        gateCtl.ready = () => onReady.current?.();
      }, []);
      return props.active ? h('div', { 'data-inapp': 'mock' }) : null;
    },
  };
});

const refreshCtl = vi.hoisted(() => ({
  refreshThenReload: vi.fn(),
  showReloadBusyToast: vi.fn(),
  isSubmitting: vi.fn(() => false),
}));
vi.mock('@/core/refresh-reload', () => ({ refreshThenReload: refreshCtl.refreshThenReload, AUTO_REFRESH_TIMEOUT_MS: 90_000, REFRESH_TIMEOUT_MS: 3_000 }));
vi.mock('@/core/reload-safety', () => ({ showReloadBusyToast: refreshCtl.showReloadBusyToast }));
vi.mock('@/core/submit-guard', () => ({ isSubmitting: () => refreshCtl.isSubmitting() }));

vi.mock('@/i18n/i18n', () => ({
  // 「＋ 新增賽事」改用站內 Button（內含 Text，會讀目前語系）。
  getCurrentLocale: () => 'zh-TW',
  t: (key: string) => key,
  useT: () => (key: string, params?: Record<string, unknown>) => {
    let text = dict[key] ?? key;
    for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value));
    return text;
  },
  lt: (_key: string, fallback?: string) => fallback ?? _key,
  useLegacyT: () => (_key: string, fallback?: string) => fallback ?? _key,
}));

const mockUseViewer = vi.hoisted(() => vi.fn<() => ViewerView>());
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => mockUseViewer() }));
vi.mock('@/data/auth', () => ({
  getLastKnownAuthUid: () => mockUseViewer().uid ?? null,
}));

const sdk = {
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  collection: vi.fn((_db: unknown, name: string) => ({ collection: name })),
  orderBy: vi.fn((field: string, dir: string) => ({ orderBy: [field, dir] })),
  limit: vi.fn((n: number) => ({ limit: n })),
  query: vi.fn((c: unknown, ...rest: unknown[]) => ({ c, rest })),
};
vi.mock('@/data/firestore-sdk', () => ({ loadFirestoreSdk: async () => sdk }));
vi.mock('@/data/firebase', () => ({
  getFirebase: async () => ({ db: {} }),
  shouldUseEmulator: () => false,
}));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: async () => true }));
vi.mock('@/ui/Toast', () => ({ toast: { show: () => undefined } }));
vi.mock('@/features/events/components/event-form/ImageCropper', async () => {
  const { h } = await import('preact');
  return { ImageCropper: () => h('div', {}) };
});

const DOCS = [
  { id: 'tc_league', data: { name: '2027 春季聯賽', type: 'league', startDate: '2027-03-06', endDate: '2027-05-29', url: 'https://league.example.com/' } },
];

function viewer(uid: string | null): ViewerView {
  return {
    uid,
    role: uid ? 'user' : 'guest',
    roleLevel: 0,
    teamIds: new Set(),
    capabilities: [],
    displayName: uid ? '用戶' : null,
    pictureUrl: null,
    hasPermission: () => false,
  } as ViewerView;
}

function draw(): void {
  render(
    <LocationProvider>
      <TournamentsPage />
    </LocationProvider>,
  );
}

async function tick(ms = 0): Promise<void> {
  for (let round = 0; round < 2; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(round === 0 ? ms : 0);
      for (let i = 0; i < 5; i += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        await vi.advanceTimersByTimeAsync(0);
      }
    });
  }
}

async function report(open: boolean, reason?: 'denied' | 'error' | 'chunk'): Promise<void> {
  await act(async () => {
    gateCtl.report?.(open, reason);
    // 正式元件通過後還要讀清單才 onReady；這裡預設一起送，需要分開的案例用 reportOpenOnly。
    if (open) gateCtl.ready?.();
  });
  await tick();
}

function srcTab(name: '站內賽事' | '外部賽事'): HTMLElement | null {
  return screen.queryByRole('tab', { name });
}
const pendingSkeleton = (): Element | null => document.querySelector('[data-cp-pending-in]');
const inApp = (): Element | null => document.querySelector('[data-inapp]');
const extCard = (): HTMLElement | null => screen.queryByText('2027 春季聯賽');
const gateAttr = (): string | null => document.querySelector('.tournaments-root')?.getAttribute('data-cp-gate') ?? null;
const retryButton = (): HTMLElement => screen.getByRole('button', { name: dict['tournaments.retry'] });

beforeEach(async () => {
  await import('@/features/competitions/components/InAppSection');
  resetCardsCacheForTest();
  localStorage.clear();
  gateCtl.mounts = 0;
  gateCtl.fresh = [];
  gateCtl.report = null;
  gateCtl.ready = null;
  refreshCtl.refreshThenReload.mockReset();
  refreshCtl.showReloadBusyToast.mockReset();
  refreshCtl.isSubmitting.mockReset();
  refreshCtl.isSubmitting.mockReturnValue(false);
  history.replaceState(null, '', '/tournaments');
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-11-02T04:00:00Z'));
  sdk.getDocs.mockReset();
  sdk.getDocs.mockResolvedValue({ docs: DOCS.map((doc) => ({ id: doc.id, data: () => doc.data })) });
  mockUseViewer.mockReturnValue(viewer('u_user'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

describe.each([
  ['已登入', 'u_user'],
  ['訪客', null],
] as const)('站內路徑（%s）：讀取失敗與重試', (_label, uid) => {
  it('讀取失敗一次後：1 秒自動重掛（fresh=true）並恢復', async () => {
    mockUseViewer.mockReturnValue(viewer(uid));
    draw();
    await tick();
    expect(gateCtl.mounts).toBe(1);
    expect(gateCtl.fresh).toEqual([false]);

    await report(false, 'error');
    expect(gateAttr()).toBe('pending');
    expect(srcTab('站內賽事')?.getAttribute('aria-selected')).toBe('true');
    expect(pendingSkeleton()).toBeTruthy();
    expect(inApp()).toBeNull();
    expect(extCard()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(gateCtl.mounts).toBe(1);

    await tick(999);
    expect(gateCtl.mounts).toBe(1);
    await tick(1);
    expect(gateCtl.mounts).toBe(2);
    expect(gateCtl.fresh).toEqual([false, true]);
    expect(gateAttr()).toBe('pending');
    expect(pendingSkeleton()).toBeTruthy();

    await report(true);
    expect(gateAttr()).toBe('open');
    expect(inApp()).toBeTruthy();
    expect(pendingSkeleton()).toBeNull();
    expect(extCard()).toBeNull();
    expect(gateCtl.mounts).toBe(2);
  });

  it('連續失敗：顯示失敗畫面，按重試重掛（fresh=true）後恢復', async () => {
    mockUseViewer.mockReturnValue(viewer(uid));
    draw();
    await tick();
    expect(gateCtl.mounts).toBe(1);

    await report(false);
    expect(gateCtl.mounts).toBe(1);
    await tick(1_000);
    expect(gateCtl.mounts).toBe(2);
    expect(gateCtl.fresh).toEqual([false, true]);

    await report(false, 'error');
    expect(gateCtl.mounts).toBe(2);
    expect(gateAttr()).toBe('pending');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(dict['tournaments.loadError']);
    expect(retryButton()).toBeTruthy();
    expect(pendingSkeleton()).toBeNull();
    expect(extCard()).toBeNull();

    // 不再自動重試。
    await tick(1_000);
    expect(gateCtl.mounts).toBe(2);

    fireEvent.click(retryButton());
    await tick();
    expect(gateCtl.mounts).toBe(3);
    expect(gateCtl.fresh).toEqual([false, true, true]);
    expect(gateAttr()).toBe('pending');
    expect(pendingSkeleton()).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    await report(true);
    expect(inApp()).toBeTruthy();
    expect(gateCtl.mounts).toBe(3);
  });
});

describe('閘門判定', () => {
  it('只有伺服器明確 denied：gate closed、不畫切換列、只看外部', async () => {
    draw();
    await tick();
    expect(gateCtl.mounts).toBe(1);
    await report(false, 'denied');
    expect(gateAttr()).toBe('closed');
    expect(document.querySelector('.cpl-src')).toBeNull();
    expect(srcTab('站內賽事')).toBeNull();
    expect(pendingSkeleton()).toBeNull();
    expect(inApp()).toBeNull();
    expect(extCard()).toBeTruthy();
    expect(gateCtl.mounts).toBe(1);
  });

  it('讀取失敗不會關閘：gate 留 pending', async () => {
    draw();
    await tick();
    await report(false, 'error');
    expect(gateAttr()).toBe('pending');
    expect(document.querySelector('.cpl-src')).toBeTruthy();
    expect(gateCtl.mounts).toBe(1);
  });
});

describe('12 秒上限', () => {
  it('上限到了顯示同一個失敗畫面：不退回外部、不關閘；晚到的通過直接顯示站內', async () => {
    draw();
    await tick();
    expect(gateCtl.mounts).toBe(1);
    await tick(COMPETITIONS_PREFER_IN_CAP_MS - 100);
    expect(pendingSkeleton()).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    await tick(200);
    expect(pendingSkeleton()).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(extCard()).toBeNull();
    expect(gateAttr()).toBe('pending');
    expect(document.querySelector('.cpl-src')).toBeTruthy();
    expect(gateCtl.mounts).toBe(1);

    await report(true);
    expect(gateAttr()).toBe('open');
    expect(inApp()).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(extCard()).toBeNull();
    expect(gateCtl.mounts).toBe(1);
  });

  it('使用者已點外部就不搶回；晚到的通過仍停在外部，之後點站內直接看到站內', async () => {
    draw();
    await tick();
    expect(gateCtl.mounts).toBe(1);
    fireEvent.click(srcTab('外部賽事')!);
    await tick();
    expect(extCard()).toBeTruthy();
    expect(pendingSkeleton()).toBeNull();

    await tick(COMPETITIONS_PREFER_IN_CAP_MS + 100);
    expect(extCard()).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(gateCtl.mounts).toBe(1);

    await report(true);
    expect(srcTab('外部賽事')?.getAttribute('aria-selected')).toBe('true');
    expect(extCard()).toBeTruthy();
    expect(inApp()).toBeNull();
    expect(gateCtl.mounts).toBe(1);

    fireEvent.click(srcTab('站內賽事')!);
    await tick();
    expect(inApp()).toBeTruthy();
    expect(pendingSkeleton()).toBeNull();
    expect(extCard()).toBeNull();
    expect(gateCtl.mounts).toBe(1);
  });

  it('按重試後重新起算 12 秒上限', async () => {
    draw();
    await tick();
    expect(gateCtl.mounts).toBe(1);
    await tick(COMPETITIONS_PREFER_IN_CAP_MS);
    expect(screen.getByRole('alert')).toBeTruthy();

    fireEvent.click(retryButton());
    await tick();
    expect(gateCtl.mounts).toBe(2);
    expect(gateCtl.fresh).toEqual([false, true]);
    expect(pendingSkeleton()).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    await tick(COMPETITIONS_PREFER_IN_CAP_MS - 100);
    expect(pendingSkeleton()).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    await tick(200);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(gateCtl.mounts).toBe(2);
  });
});

describe('?src=in 進頁', () => {
  it('讀取失敗同樣 gate 留 pending、自動重掛一次後恢復', async () => {
    history.replaceState(null, '', '/tournaments?src=in');
    draw();
    await tick();
    expect(gateCtl.mounts).toBe(1);
    await report(false, 'error');
    expect(gateAttr()).toBe('pending');
    expect(document.querySelector('.cpl-src')).toBeTruthy();
    expect(pendingSkeleton()).toBeTruthy();
    await tick(1_000);
    expect(gateCtl.mounts).toBe(2);
    expect(gateCtl.fresh).toEqual([false, true]);
    await report(true);
    expect(inApp()).toBeTruthy();
    expect(gateCtl.mounts).toBe(2);
  });

  it('12 秒上限顯示失敗畫面，不退回外部', async () => {
    history.replaceState(null, '', '/tournaments?src=in');
    draw();
    await tick();
    await tick(COMPETITIONS_PREFER_IN_CAP_MS - 100);
    expect(pendingSkeleton()).toBeTruthy();
    await tick(200);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(extCard()).toBeNull();
    expect(gateAttr()).toBe('pending');
    expect(gateCtl.mounts).toBe(1);
  });

  it('denied：gate closed、不畫切換列、只看外部', async () => {
    history.replaceState(null, '', '/tournaments?src=in');
    draw();
    await tick();
    await report(false, 'denied');
    expect(gateAttr()).toBe('closed');
    expect(document.querySelector('.cpl-src')).toBeNull();
    expect(extCard()).toBeTruthy();
    expect(inApp()).toBeNull();
    expect(gateCtl.mounts).toBe(1);
  });
});

describe('chunk 失敗', () => {
  it('不自動重試，直接顯示失敗畫面', async () => {
    draw();
    await tick();
    expect(gateCtl.mounts).toBe(1);
    await report(false, 'chunk');
    expect(gateAttr()).toBe('pending');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(document.querySelector('.cpl-src')).toBeTruthy();
    expect(pendingSkeleton()).toBeNull();
    expect(extCard()).toBeNull();
    await tick(COMPETITIONS_PREFER_IN_CAP_MS + 1_000);
    expect(gateCtl.mounts).toBe(1);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('按重試走 refreshThenReload', async () => {
    draw();
    await tick();
    await report(false, 'chunk');
    expect(gateCtl.mounts).toBe(1);
    fireEvent.click(retryButton());
    await tick();
    expect(refreshCtl.refreshThenReload).toHaveBeenCalledTimes(1);
    expect(refreshCtl.refreshThenReload.mock.calls[0]![0]).toMatchObject({ onBlocked: expect.any(Function) });
    expect(refreshCtl.showReloadBusyToast).not.toHaveBeenCalled();
    expect(gateCtl.mounts).toBe(1);
  });

  it('按重試、isSubmitting 為真：改呼叫 showReloadBusyToast', async () => {
    refreshCtl.isSubmitting.mockReturnValue(true);
    draw();
    await tick();
    await report(false, 'chunk');
    expect(gateCtl.mounts).toBe(1);
    fireEvent.click(retryButton());
    await tick();
    expect(refreshCtl.showReloadBusyToast).toHaveBeenCalledTimes(1);
    expect(refreshCtl.refreshThenReload).not.toHaveBeenCalled();
    expect(gateCtl.mounts).toBe(1);
  });
});

describe('?src=ext 進頁', () => {
  it('讀取失敗（error）：仍看外部、gate 留 pending、補切換列、不自動重試', async () => {
    history.replaceState(null, '', '/tournaments?src=ext');
    draw();
    await tick();
    expect(document.querySelector('.cpl-src')).toBeNull();
    expect(extCard()).toBeTruthy();
    expect(gateCtl.mounts).toBe(1);

    await report(false, 'error');
    expect(gateAttr()).toBe('pending');
    expect(document.querySelector('.cpl-src')).toBeTruthy();
    expect(extCard()).toBeTruthy();
    expect(inApp()).toBeNull();
    expect(pendingSkeleton()).toBeNull();

    await tick(1_000);
    expect(gateCtl.mounts).toBe(1);
  });

  it('2 秒逾時：仍看外部、gate 留 pending、補切換列、不自動重試', async () => {
    history.replaceState(null, '', '/tournaments?src=ext');
    draw();
    await tick();
    expect(document.querySelector('.cpl-src')).toBeNull();
    expect(gateCtl.mounts).toBe(1);

    await tick(COMPETITIONS_GATE_TIMEOUT_MS - 1);
    expect(document.querySelector('.cpl-src')).toBeNull();
    await tick(1);
    expect(gateAttr()).toBe('pending');
    expect(document.querySelector('.cpl-src')).toBeTruthy();
    expect(extCard()).toBeTruthy();
    expect(gateCtl.mounts).toBe(1);

    await tick(1_000);
    expect(gateCtl.mounts).toBe(1);
  });

  it('失敗後點「站內」：重掛 fresh、回骨架、重新起算 12 秒上限', async () => {
    history.replaceState(null, '', '/tournaments?src=ext');
    draw();
    await tick();
    await report(false, 'error');
    await tick(2_000);
    expect(gateCtl.mounts).toBe(1);

    fireEvent.click(srcTab('站內賽事')!);
    await tick();
    expect(location.search).toBe('?src=in');
    expect(gateCtl.mounts).toBe(2);
    expect(gateCtl.fresh).toEqual([false, true]);
    expect(pendingSkeleton()).toBeTruthy();
    expect(extCard()).toBeNull();
    expect(gateAttr()).toBe('pending');

    await tick(COMPETITIONS_PREFER_IN_CAP_MS - 100);
    expect(pendingSkeleton()).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    await tick(200);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(gateCtl.mounts).toBe(2);
  });

  it('晚到的通過仍停在外部；之後點站內直接看到站內', async () => {
    history.replaceState(null, '', '/tournaments?src=ext');
    draw();
    await tick();
    await tick(COMPETITIONS_GATE_TIMEOUT_MS);
    await report(true);
    expect(gateAttr()).toBe('open');
    expect(srcTab('外部賽事')?.getAttribute('aria-selected')).toBe('true');
    expect(extCard()).toBeTruthy();
    expect(inApp()).toBeNull();
    expect(gateCtl.mounts).toBe(1);

    fireEvent.click(srcTab('站內賽事')!);
    await tick();
    expect(inApp()).toBeTruthy();
    expect(pendingSkeleton()).toBeNull();
    expect(extCard()).toBeNull();
    expect(gateCtl.mounts).toBe(1);
  });

  it('denied：gate closed、不畫切換列、仍看外部', async () => {
    history.replaceState(null, '', '/tournaments?src=ext');
    draw();
    await tick();
    await report(false, 'denied');
    expect(gateAttr()).toBe('closed');
    expect(document.querySelector('.cpl-src')).toBeNull();
    expect(extCard()).toBeTruthy();
    expect(inApp()).toBeNull();
    expect(gateCtl.mounts).toBe(1);
  });
});

describe('換帳號', () => {
  it('上一個帳號排定的自動重試取消；新帳號自己失敗時仍有一次自動重試', async () => {
    mockUseViewer.mockReturnValue(viewer('u_a'));
    const view = render(<LocationProvider><TournamentsPage /></LocationProvider>);
    await tick();
    await report(false, 'error');
    await tick(500);
    mockUseViewer.mockReturnValue(viewer('u_b'));
    view.rerender(<LocationProvider><TournamentsPage /></LocationProvider>);
    await tick();
    await tick(2_000);
    expect(gateCtl.mounts).toBe(1);

    await report(false, 'error');
    await tick(1_000);
    expect(gateCtl.mounts).toBe(2);
    await report(false, 'error');
    await tick(2_000);
    expect(gateCtl.mounts).toBe(2);
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
