import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/preact';
import type { ViewerView } from '@/features/profile/data/viewer';
import type { LoadedEventDetail } from '../data/event-detail';
import type { DetailRegistration } from '../data/detail-model';
import { installFakeApp, removeFakeApp, type FakeApp } from '@/features/ios-push/testkit';

// 報名成功後的「開啟手機通知」一列：Apple 會員、LINE 會員、一般瀏覽器三種。
// 報名、推播狀態與 App 通道都用真的，只換掉 App（假通道）、Callable 傳輸與頁面讀取；骨架照 EventDetailPage.reviewer-signup-flow.test.tsx。

const mocks = vi.hoisted(() => ({
  offlineFirebase: vi.fn(async () => ({ auth: { currentUser: { uid: 'U-me' } }, db: {} })),
  source: 'line',
  prompt: vi.fn(async () => true),
  detail: vi.fn(),
  registrations: vi.fn(),
  attendance: vi.fn(),
  history: vi.fn(),
  viewer: vi.fn(),
  companions: vi.fn(),
  signupProfile: vi.fn(),
  confirm: vi.fn(),
  toastShow: vi.fn(),
  roles: vi.fn(),
}));

vi.mock('@/data/op-log', () => ({ writeOpLog: vi.fn(async () => {}) }));
vi.mock('@/data/firebase', () => ({ getFirebase: mocks.offlineFirebase, getFirebaseCore: mocks.offlineFirebase }));
vi.mock('@/data/user-roles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/user-roles')>()),
  useUserRoles: () => mocks.roles(),
  getCachedUserLevel: () => 0,
  getCachedUserNoShowStats: () => undefined,
  getCachedUserLateCancel: () => undefined,
  loadUserRoles: async () => ({}),
}));
vi.mock('../data/noshow-corrections', () => ({ loadNoShowAdjustments: async () => new Map() }));
vi.mock('../data/noshow-counted', () => ({ loadCountedNoShowStats: async () => new Map() }));
vi.mock('@/ui/Toast', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/ui/Toast')>();
  return { ...original, toast: { ...original.toast, show: mocks.toastShow } };
});
vi.mock('@/features/events/data/event-detail', () => ({
  loadEventDetail: mocks.detail,
  loadEventRegistrations: mocks.registrations,
}));
vi.mock('../data/event-view-count', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/event-view-count')>()),
  incrementEventViewCount: () => Promise.resolve(null),
}));
vi.mock('@/features/checkin/data/attendance', () => ({ loadEventAttendance: mocks.attendance }));
vi.mock('@/features/events/data/viewer-registrations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/viewer-registrations')>()),
  loadViewerRegistrations: mocks.history,
}));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: mocks.viewer, requestViewerRefresh: vi.fn() }));
vi.mock('@/features/events/data/companions', () => ({ loadSignupCompanions: mocks.companions }));
vi.mock('@/features/events/data/signup-profile', () => ({ loadSignupProfile: mocks.signupProfile }));
vi.mock('@/ui/AppConfirm', async (o) => ({
  ...(await o<typeof import('@/ui/AppConfirm')>()),
  appConfirm: mocks.confirm,
}));
vi.mock('@/features/events/data/line-notify-bind', () => ({
  shouldShowLineNotifyPrompt: mocks.prompt,
  bindLineNotify: vi.fn(),
  dismissLineNotifyPrompt: vi.fn(),
}));
// 送出前快照（讀 Firestore）照既有頁面測試斷開；signup.ts 的流程與 callFn 不 mock。
vi.mock('@/features/events/data/signup-context', async (o) => ({
  ...(await o<typeof import('../data/signup-context')>()),
  createDetailSignupContexts: (deps: { getViewer: () => ViewerView | null; generation: number }) => ({
    signup: {
      getAuth: () => ({ uid: deps.getViewer()?.uid ?? null, generation: deps.generation }),
      load: async (eventId: string) => ({
        event: { id: eventId, status: 'open', date: '2099/10/19 18:30~21:00' },
        viewer: deps.getViewer(),
        registrations: [],
        profileComplete: true,
        participantCheck: { ok: true },
        earlyBirdWindow: false,
        teamSignupAllowed: true,
        requiresTeamSelection: false,
      }),
    },
    cancel: {
      getAuth: () => ({ uid: deps.getViewer()?.uid ?? null, generation: deps.generation }),
      load: async (eventId: string) => ({ event: { id: eventId, status: 'open', date: '2099/10/19 18:30~21:00' } }),
    },
  }),
}));
vi.mock('@/data/auth', () => ({ signIn: vi.fn(async () => ({ uid: 'U-me' })), getLastKnownAuthUid: () => 'U-me' }));
vi.mock('firebase/auth', () => ({ getIdTokenResult: async () => ({ claims: { authSource: mocks.source } }) }));

import { resetEarlyEventDetailForTest } from '../data/early-event-shell';
import { setLocale } from '@/i18n/i18n';
import { clearMocks } from '@/data/callables';

const ME = 'U-me';
const EVENT = 'ce_1700000000000_abcd';
const APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 ToosterXiOS/1.0';
const viewer: ViewerView = {
  uid: ME,
  displayName: '小安',
  pictureUrl: null,
  role: 'user',
  roleLevel: 0,
  teamIds: new Set(),
  capabilities: [],
  hasPermission: () => false,
};
const detail: LoadedEventDetail = {
  eventDocId: EVENT,
  event: {
    id: EVENT,
    title: '測試活動',
    date: '2099/10/19 18:30~21:00',
    location: '測試球場',
    creatorUid: 'host1',
    creator: 'Neo',
    status: 'open',
  },
};
const mine: DetailRegistration = {
  _docId: 'registration-1',
  eventId: EVENT,
  userId: ME,
  userName: '小安',
  participantType: 'self',
  status: 'confirmed',
};

let open = true;
let app: FakeApp | null = null;

beforeEach(async () => {
  vi.stubEnv('VITE_CALLABLE_MODE', 'mock');
  resetEarlyEventDetailForTest();
  delete window.__fcbEarlyEvent;
  vi.spyOn(performance, 'now').mockReturnValue(0);
  await setLocale('zh-TW');
  clearMocks();
  mocks.source = 'line';
  mocks.prompt.mockClear();
  open = true;
  mocks.roles.mockReturnValue({});
  mocks.viewer.mockReturnValue(viewer);
  mocks.detail.mockResolvedValue(detail);
  mocks.registrations.mockResolvedValue([]);
  mocks.attendance.mockResolvedValue([]);
  mocks.history.mockResolvedValue([]);
  mocks.companions.mockResolvedValue([]);
  mocks.signupProfile.mockResolvedValue({ gender: '女', birthday: '2000/01/01', exp: 100, lineNotifyBound: false });
  mocks.confirm.mockResolvedValue(true);
  history.replaceState(null, '', `/events/${EVENT}`);
});

afterEach(() => {
  removeFakeApp();
  localStorage.removeItem('fcb:signed-in');
  cleanup();
  clearMocks();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function enterApp(source: 'line' | 'apple', features = ['account', 'push']): Promise<void> {
  mocks.source = source;
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP);
  app = installFakeApp(features);
  vi.resetModules();
}

/** 模組在每案重新載入（App 通道與推播狀態每頁只啟動一次）。 */
async function signUp(status: 'confirmed' | 'waitlisted' = 'confirmed'): Promise<() => string[]> {
  const [{ default: Page }, callables, i18n, preact, iso] = await Promise.all([
    import('./EventDetailPage'), import('@/data/callables'), import('@/i18n/i18n'), import('@testing-library/preact'), import('preact-iso'),
  ]);
  await i18n.setLocale('zh-TW');
  const pushCalls: string[] = [];
  callables.registerMock('iosPushDevice', ((req: { action: string }) => { pushCalls.push(req.action); return { open, ok: true }; }) as never);
  const reg = { ...mine, status };
  callables.registerMock('registerForEvent', (() => ({
    deduplicated: false, confirmed: 1, waitlisted: 0, registrations: [reg],
    event: { ...detail.event, current: 1, realCurrent: 1, waitlist: 0, participants: ['小安'], participantsWithUid: [{ uid: ME, name: '小安' }], waitlistNames: [], waitlistWithUid: [], teamReservationSummaries: [] },
  })) as never);
  if (app) (await import('@/features/ios-app/bridge')).installIosApp({ settled: () => true, watch: () => () => undefined });
  preact.render(<iso.LocationProvider><Page id={EVENT} /></iso.LocationProvider>);
  const button = await screen.findByRole('button', { name: '立即報名' }, { timeout: 8000 });
  // 還沒報名：等到狀態都查得到了也不該出現
  await new Promise((done) => { setTimeout(done, 1500); });
  expect(document.querySelector('.ios-push-prompt')).toBeNull();
  mocks.history.mockResolvedValue([reg]);
  mocks.registrations.mockResolvedValue([reg]);
  fireEvent.click(button);
  await screen.findByRole('button', { name: status === 'waitlisted' ? '取消候補' : '取消報名' }, { timeout: 8000 });
  await new Promise((done) => { setTimeout(done, 1500); });
  return () => pushCalls;
}
const row = (): Element | null => document.querySelector('.ios-push-prompt');

describe('報名成功後的手機通知', () => {
  afterEach(() => { app = null; });

  it.each(['apple', 'line'] as const)('%s 會員、App 可開通知：出現一列，不跳綁 LINE；按了登記後收起', async (source) => {
    await enterApp(source);
    const calls = await signUp();
    await waitFor(() => expect(row()).toBeTruthy());
    expect(row()!.previousElementSibling!.id).toBe('detail-action-primary');
    expect(row()!.textContent).not.toMatch(/LINE|候補/);
    expect(mocks.prompt).not.toHaveBeenCalled();
    expect(app!.types()).not.toContain('push.enable');
    fireEvent.click(row()!.querySelector('button')!);
    await waitFor(() => expect(row()).toBeNull());
    expect(calls()).toEqual(['status', 'register']);
    expect(app!.types()).toContain('push.confirm');
  }, 30_000);

  it('候補：說明有寫候補遞補', async () => {
    await enterApp('apple');
    await signUp('waitlisted');
    await waitFor(() => expect(row()?.textContent).toContain('候補遞補'));
  }, 30_000);

  it.each([['apple', 0], ['line', 1]] as const)('%s 會員、後端沒開放：沒有這一列；綁 LINE 的詢問 %i 次', async (source, times) => {
    open = false;
    await enterApp(source);
    await signUp();
    expect(row()).toBeNull();
    expect(mocks.prompt).toHaveBeenCalledTimes(times);
  }, 30_000);

  it('舊版 App（沒有 push 功能）：不問後端', async () => {
    await enterApp('line', ['account']);
    const calls = await signUp();
    expect([row(), calls()]).toEqual([null, []]);
    expect(mocks.prompt).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('一般瀏覽器：沒有這一列、不問後端，綁 LINE 的詢問照舊', async () => {
    vi.resetModules();
    const calls = await signUp();
    expect([row(), calls()]).toEqual([null, []]);
    expect(mocks.prompt).toHaveBeenCalledTimes(1);
  }, 30_000);
});
