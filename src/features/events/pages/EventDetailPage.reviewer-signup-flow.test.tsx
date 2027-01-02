import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import type { ViewerView } from '@/features/profile/data/viewer';
import type { LoadedEventDetail } from '../data/event-detail';
import type { DetailRegistration } from '../data/detail-model';

// 審查帳號在示範活動按「立即報名」→ 確認 → 取消：報名資料層（signup.ts）與 callFn 都用真的，
// 只把 Callable 的傳輸換成 VITE_CALLABLE_MODE=mock 的 handler，確認請求真的送到傳輸層、沒被本機短路擋下。
// 頁面讀取（活動、名單、報名紀錄、送出前快照）照既有頁面測試的方式斷開，不初始化 Firebase。

const mocks = vi.hoisted(() => ({
  offlineFirebase: vi.fn(async () => { throw new Error('offline page test'); }),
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
  shouldShowLineNotifyPrompt: async () => false,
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
vi.mock('@/data/auth', () => ({ signIn: vi.fn(async () => ({ uid: 'U-rv' })), getLastKnownAuthUid: () => 'U-rv' }));

import EventDetailPage from './EventDetailPage';
import { resetEarlyEventDetailForTest } from '../data/early-event-shell';
import { setLocale } from '@/i18n/i18n';
import { clearMocks, registerMock } from '@/data/callables';
import { noteReviewerAuthUid, rememberReviewerUid, REVIEWER_DEMO_EVENT_ID } from '@/data/reviewer-mode';

const RV = 'U-rv';
const reviewerViewer: ViewerView = {
  uid: RV,
  displayName: '審查員',
  pictureUrl: null,
  role: 'reviewer',
  roleLevel: 0,
  teamIds: new Set(),
  capabilities: [],
  hasPermission: () => false,
};
const demoDetail: LoadedEventDetail = {
  eventDocId: REVIEWER_DEMO_EVENT_ID,
  event: {
    id: REVIEWER_DEMO_EVENT_ID,
    title: '示範活動',
    date: '2099/10/19 18:30~21:00',
    location: '示範球場',
    creatorUid: 'host1',
    creator: 'Neo',
    status: 'open',
    privateEvent: true,
  },
};
const reviewerSelf: DetailRegistration = {
  _docId: 'registration-rv',
  eventId: REVIEWER_DEMO_EVENT_ID,
  userId: RV,
  userName: '審查員',
  participantType: 'self',
  status: 'confirmed',
};

beforeEach(async () => {
  vi.stubEnv('VITE_CALLABLE_MODE', 'mock');
  resetEarlyEventDetailForTest();
  delete window.__fcbEarlyEvent;
  vi.spyOn(performance, 'now').mockReturnValue(0);
  await setLocale('zh-TW');
  clearMocks();
  rememberReviewerUid(RV);
  noteReviewerAuthUid(RV);
  mocks.roles.mockReturnValue({});
  mocks.viewer.mockReturnValue(reviewerViewer);
  mocks.detail.mockResolvedValue(demoDetail);
  mocks.registrations.mockResolvedValue([]);
  mocks.attendance.mockResolvedValue([]);
  mocks.history.mockResolvedValue([]);
  mocks.companions.mockResolvedValue([]);
  mocks.signupProfile.mockResolvedValue({ gender: '女', birthday: '2000/01/01', exp: 100, lineNotifyBound: true });
  mocks.confirm.mockResolvedValue(true);
  history.replaceState(null, '', `/events/${REVIEWER_DEMO_EVENT_ID}`);
});

afterEach(() => {
  rememberReviewerUid(null);
  noteReviewerAuthUid(null);
  localStorage.removeItem('fcb:signed-in');
  cleanup();
  clearMocks();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('審查帳號示範活動：報名鈕走到 Callable 送出（不 mock 報名資料層）', () => {
  it('立即報名 → registerForEvent 送到傳輸層；再取消 → cancelRegistration 送到傳輸層', async () => {
    const register = vi.fn((req: { eventId: string }) => ({
      deduplicated: false, confirmed: 1, waitlisted: 0,
      registrations: [reviewerSelf],
      event: {
        current: 1, realCurrent: 1, waitlist: 0, status: 'open',
        participants: [reviewerSelf.userName],
        participantsWithUid: [{ uid: RV, name: reviewerSelf.userName }],
        waitlistNames: [], waitlistWithUid: [], teamReservationSummaries: [],
      },
      _eventId: req.eventId,
    }));
    const cancel = vi.fn(() => ({
      deduplicated: false,
      event: { current: 0, realCurrent: 0, waitlist: 0, status: 'open', max: 10 },
    }));
    registerMock('registerForEvent', register as never);
    registerMock('cancelRegistration', cancel as never);

    render(<LocationProvider><EventDetailPage id={REVIEWER_DEMO_EVENT_ID} /></LocationProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    const sent = register.mock.calls[0]?.[0] as unknown as { eventId: string; participants: unknown[] };
    expect(sent.eventId).toBe(REVIEWER_DEMO_EVENT_ID);
    expect(sent.participants).toHaveLength(1);

    mocks.history.mockResolvedValue([reviewerSelf]);
    mocks.registrations.mockResolvedValue([reviewerSelf]);
    fireEvent.click(await screen.findByRole('button', { name: '取消報名' }));
    fireEvent.click(await screen.findByRole('button', { name: '確定取消' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    const cancelled = cancel.mock.calls[0] as unknown as [{ eventId: string; reason: string }];
    expect(cancelled[0].eventId).toBe(REVIEWER_DEMO_EVENT_ID);
    expect(cancelled[0].reason).toBe('user_cancel');
  });

  it.each(['confirmed', 'waitlisted'] as const)('APP 專屬網頁可取消 %s，不能新增報名', async status => {
    mocks.detail.mockResolvedValue({ ...demoDetail, event: { ...demoDetail.event, appOnly: true } });
    const row = { ...reviewerSelf, status };
    mocks.history.mockResolvedValue([row]);
    mocks.registrations.mockResolvedValue([row]);
    const cancel = vi.fn(() => ({ deduplicated: false, event: { current: 0, waitlist: 0, status: 'open', max: 10 } }));
    registerMock('cancelRegistration', cancel as never);
    render(<LocationProvider><EventDetailPage id={REVIEWER_DEMO_EVENT_ID} /></LocationProvider>);
    const button = await screen.findByRole('button', { name: status === 'confirmed' ? '取消報名' : '取消候補' });
    expect(document.querySelector('[data-app-only-detail]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: '立即報名' })).toBeNull();
    fireEvent.click(button);
    if (status === 'confirmed') fireEvent.click(await screen.findByRole('button', { name: '確定取消' }));
    else await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
  });

  it('示範活動也顯示「幫夥伴報名」（比照一般會員，§3.2002）', async () => {
    render(<LocationProvider><EventDetailPage id={REVIEWER_DEMO_EVENT_ID} /></LocationProvider>);
    await screen.findByRole('button', { name: '立即報名' });
    expect(document.querySelector('.companion-signup-toolbar-action')).not.toBeNull();
  });
});

describe('審查帳號真實活動：比照一般會員報名（§3.2002）', () => {
  it('非示範活動按立即報名 → registerForEvent 送到傳輸層，不跳「只能報名示範活動」', async () => {
    const REAL = 'ce_real_0001';
    mocks.detail.mockResolvedValue({
      eventDocId: REAL,
      event: { ...demoDetail.event, id: REAL, title: '真實活動', privateEvent: false },
    });
    history.replaceState(null, '', `/events/${REAL}`);
    const register = vi.fn((req: { eventId: string }) => ({
      deduplicated: false, confirmed: 1, waitlisted: 0,
      registrations: [{ ...reviewerSelf, eventId: REAL }],
      event: {
        current: 1, realCurrent: 1, waitlist: 0, status: 'open',
        participants: [reviewerSelf.userName],
        participantsWithUid: [{ uid: RV, name: reviewerSelf.userName }],
        waitlistNames: [], waitlistWithUid: [], teamReservationSummaries: [],
      },
      _eventId: req.eventId,
    }));
    registerMock('registerForEvent', register as never);

    render(<LocationProvider><EventDetailPage id={REAL} /></LocationProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    const sent = register.mock.calls[0]?.[0] as unknown as { eventId: string };
    expect(sent.eventId).toBe(REAL);
    expect(mocks.confirm).not.toHaveBeenCalledWith(expect.stringContaining('示範活動'), expect.anything());
  });
});
