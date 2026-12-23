import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import {
  clearMocks as clearCallableMocks,
  stopRecording as stopCallableRecording,
} from '@/data/callables';
import { translate as rosterTranslate } from '../data/roster-status-test-fixtures';
vi.mock('@/data/op-log', () => ({ writeOpLog: vi.fn(async () => {}) }));
import type { ViewerView } from '@/features/profile/data/viewer';
import type { LoadedEventDetail } from '../data/event-detail';
import type { DetailRegistration } from '../data/detail-model';
import type { SettleAttendanceInput, SettleAttendanceResult } from '../data/attendance-settle';

const viewCountCalls = vi.hoisted(() => ({ increment: 0 }));

const mocks = vi.hoisted(() => ({
  // 斷開未 mock 的裝飾性資料讀取，整個頁面測試不可初始化真實 Firebase。
  offlineFirebase: vi.fn(async () => { throw new Error('offline page test'); }),
  detail: vi.fn(),
  reservationSignupEvent: {} as Record<string, unknown>,
  registrations: vi.fn(),
  attendance: vi.fn(),
  history: vi.fn(),
  register: vi.fn(),
  cancel: vi.fn(),
  signIn: vi.fn(),
  viewer: vi.fn(),
  companions: vi.fn(),
  signupProfile: vi.fn(),
  confirm: vi.fn(),
  toastShow: vi.fn(),
  settleAttendance: vi.fn<(input: SettleAttendanceInput) => Promise<SettleAttendanceResult>>(),
  writeAttendanceOps: vi.fn(),
  roles: vi.fn(),
  noShowStats: vi.fn(),
  noShowAdjustments: vi.fn(),
  noShowCounted: vi.fn(),
}));

vi.mock('@/data/firebase', () => ({ getFirebase: mocks.offlineFirebase, getFirebaseCore: mocks.offlineFirebase }));

vi.mock('@/features/events/data/attendance-settle', () => ({
  settleAttendance: mocks.settleAttendance,
}));

vi.mock('@/features/events/data/attendance-edit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/attendance-edit')>()),
  writeAttendanceOps: mocks.writeAttendanceOps,
}));

vi.mock('@/data/user-roles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/user-roles')>()),
  useUserRoles: () => mocks.roles(),
  getCachedUserLevel: () => 0,
  getCachedUserNoShowStats: mocks.noShowStats,
  // 測試同步更新（臨時取消時限）：名單標籤與取消確認框讀操作者臨取欄位，不打 Firestore。
  getCachedUserLateCancel: () => undefined,
  loadUserRoles: async () => ({}),
}));

vi.mock('../data/noshow-corrections', () => ({ loadNoShowAdjustments: mocks.noShowAdjustments }));
// 站長 11-06 放鴿子 v2：管理名單才讀 userAttendanceStats（資料層另有測試）。
vi.mock('../data/noshow-counted', () => ({ loadCountedNoShowStats: mocks.noShowCounted }));

const ZH_DICT: Record<string, string> = {
  'events.pageTitle': '活動列表',
  'events.retry': '重試',
  'events.card.untitled': '未命名活動',
  'events.detailPage.loadError': '無法載入活動詳情，請重試。',
  'events.detailPage.notFound': '找不到此活動',
  'events.detailPage.unnamed': '未命名使用者',
  'events.detailPage.confirmed': '正取名單',
  'events.detailPage.waitlisted': '候補名單',
  'events.detailPage.emptyRoster': '尚無參加者',
  'events.detailPage.roster': '參加名單',
  'events.detailPage.rosterError': '無法載入參加名單，請重試。',
  'events.detailPage.historyError': '無法同步你的報名狀態，請重試後再報名。',
  'events.detailPage.refreshError': '無法更新名單，請重試。',
  'events.detailPage.actionError': '操作失敗，請稍後再試。',
  'events.detailPage.selectSomeone': '請至少選擇一位參加者',
  'events.detailPage.signupSuccess': '報名成功',
  'events.detailPage.cancelSuccess': '已取消報名',
  'events.detailPage.cancelTitle': '取消報名',
  'events.detailPage.chooseParticipants': '選擇參加人員',
  'events.detailPage.confirmCancel': '確認取消',
  'events.detailPage.confirmSignup': '確認報名',
  'events.detailPage.cancelHint': '請勾選要取消的人員',
  'events.detailPage.self': '(本人)',
  'events.detailPage.registered': '(已報名)',
  'events.detailPage.noCompanions': '尚無同行者資料',
  'events.detailPage.selected': '已選 {count} 人',
  'events.detailPage.totalFee': '總費用 NT${fee}',
  'events.detailPage.remaining': '剩餘名額 {count} 人',
  'events.detailPage.waitlistEstimate': '預計候補 {count} 人',
  'events.detailPage.button.ended': '已結束',
  'events.detailPage.button.cancelWaitlist': '取消候補',
  'events.detailPage.button.cancel': '取消報名',
  'events.detailPage.button.notOpen': '報名尚未開放',
  'events.detailPage.button.teamOnly': '球隊限定',
  'events.detailPage.button.restricted': '性別限定',
  'events.detailPage.button.waitlist': '報名候補',
  'events.detailPage.button.signup': '立即報名',
  'events.roster.title': '正取名單 ({count}/{max})',
  'events.roster.checkin': '簽到',
  'events.roster.checkout': '簽退',
  'events.roster.note': '備註',
  'events.roster.empty': '尚無正取名單',
  'events.roster.manage': '管理名單',
  'events.roster.noPermission': '權限不足',
  'events.roster.settleSuccess': '儲存完成',
  'events.roster.settleFailed': '儲存失敗，勾選已保留\n請再按一次「完成」重試',
  'events.roster.expGrantFailed': '有 {count} 人經驗值未發放，請聯繫管理員',
  'events.signup.error.profileIncomplete': '請先完成個人資料',
};

function translateKey(key: string, params?: Record<string, string | number>): string {
  const tpl = ZH_DICT[key] ?? rosterTranslate(key, params);
  if (!params) return tpl;
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ''));
}

vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/i18n')>()),
  useT: () => translateKey,
}));

vi.mock('@/ui/Toast', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/ui/Toast')>();
  return {
    ...original,
    toast: {
      ...original.toast,
      show: mocks.toastShow,
    },
  };
});

vi.mock('@/features/events/data/event-detail', () => ({
  loadEventDetail: mocks.detail,
  loadEventRegistrations: mocks.registrations,
}));
vi.mock('../data/event-view-count', async (importOriginal) => {
  const original = await importOriginal<typeof import('../data/event-view-count')>();
  return {
    ...original,
    incrementEventViewCount: () => {
      viewCountCalls.increment += 1;
      return Promise.resolve(null);
    },
  };
});
vi.mock('@/features/checkin/data/attendance', () => ({
  loadEventAttendance: mocks.attendance,
}));
vi.mock('@/features/events/data/viewer-registrations', () => ({
  loadViewerRegistrations: mocks.history,
}));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: mocks.viewer, requestViewerRefresh: vi.fn() }));
vi.mock('@/features/events/data/companions', () => ({
  loadSignupCompanions: mocks.companions,
}));
vi.mock('@/features/events/data/signup-profile', () => ({
  loadSignupProfile: mocks.signupProfile,
}));
vi.mock('@/ui/AppConfirm', async (o) => ({
  ...(await o<typeof import('@/ui/AppConfirm')>()),
  appConfirm: mocks.confirm,
}));
vi.mock('@/features/events/data/line-notify-bind', () => ({
  shouldShowLineNotifyPrompt: async () => false,
  bindLineNotify: vi.fn(),
  dismissLineNotifyPrompt: vi.fn(),
}));
// 測試同步更新：照 A（M-084），此既有頁面測試隔離 context 的額外讀取。
// 真實 context 的讀取及限制由 signup-context.test.ts 驗證。
vi.mock('@/features/events/data/signup-context', async (o) => ({
  ...(await o<typeof import('../data/signup-context')>()),
  createDetailSignupContexts: (deps: {
    getViewer: () => ViewerView | null;
    generation: number;
  }) => ({
    signup: {
      getAuth: () => ({ uid: deps.getViewer()?.uid ?? null, generation: deps.generation }),
      load: async (eventId: string) => ({
        event: { id: eventId, status: 'open', ...mocks.reservationSignupEvent },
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
      load: async (eventId: string) => ({ event: { id: eventId, status: 'open' } }),
    },
  }),
}));
vi.mock('@/data/auth', () => ({ signIn: mocks.signIn, getLastKnownAuthUid: () => undefined }));
vi.mock('@/features/events/data/signup', async (importOriginal) => {
  const original = await importOriginal<typeof import('../data/signup')>();
  return { ...original, registerForEvent: mocks.register, cancelRegistration: mocks.cancel };
});
// T-088：分隊批次只負責呼叫 publish，避免 commit 碰到 Firestore 後把樂觀分隊打回。
vi.mock('../data/team-split-writes', () => ({
  runTeamSplitBatch: async (deps: {
    isCurrent: () => boolean;
    loadRegistrations: () => Promise<ReadonlyArray<{ teamKey?: string | null }>>;
    publish: (rows: Array<{ teamKey?: string | null }>) => void;
  }) => {
    const rows = await deps.loadRegistrations();
    if (!deps.isCurrent()) return;
    deps.publish(rows.map(row => ({ ...row, teamKey: 'B' })));
  },
}));

import EventDetailPage from './EventDetailPage';
import { resetEarlyEventDetailForTest } from '../data/early-event-shell';
import { setLocale } from '@/i18n/i18n';
import {
  noteReviewerAuthUid,
  rememberReviewerUid,
  REVIEWER_DEMO_EVENT_ID,
} from '@/data/reviewer-mode';

const viewer: ViewerView = {
  uid: 'u1',
  displayName: '小明',
  pictureUrl: null,
  role: 'user',
  roleLevel: 0,
  teamIds: new Set(),
  capabilities: [],
  hasPermission: () => false,
};

const detail: LoadedEventDetail = {
  eventDocId: 'firestore-doc-a',
  event: {
    id: 'ce_123_abc',
    title: '青埔五人制',
    date: '2099/10/19 18:30~21:00',
    location: '青埔籃足球共用球場',
    creatorUid: 'host1',
    creator: 'Neo',
    status: 'open',
  },
};

const self: DetailRegistration = {
  _docId: 'registration-self',
  eventId: 'ce_123_abc',
  userId: 'u1',
  userName: '小明',
  participantType: 'self',
  status: 'confirmed',
};

function mount(): ReturnType<typeof render> {
  return render(<LocationProvider><EventDetailPage id="ce_123_abc" /></LocationProvider>);
}

const RV = 'U-rv';
const reviewerViewer: ViewerView = {
  ...viewer,
  uid: RV,
  displayName: '審查員',
  role: 'reviewer',
  roleLevel: 0,
  capabilities: [],
  hasPermission: () => false,
};
const demoDetail: LoadedEventDetail = {
  eventDocId: REVIEWER_DEMO_EVENT_ID,
  event: { ...detail.event, id: REVIEWER_DEMO_EVENT_ID, privateEvent: true },
};
const reviewerSelf: DetailRegistration = {
  ...self,
  _docId: 'registration-rv',
  eventId: REVIEWER_DEMO_EVENT_ID,
  userId: RV,
  userName: '審查員',
};
function mountDemo(): ReturnType<typeof render> {
  history.replaceState(null, '', `/events/${REVIEWER_DEMO_EVENT_ID}`);
  return render(<LocationProvider><EventDetailPage id={REVIEWER_DEMO_EVENT_ID} /></LocationProvider>);
}

beforeEach(async () => {
  resetEarlyEventDetailForTest();
  delete window.__fcbEarlyEvent;
  vi.resetAllMocks();
  vi.spyOn(performance, 'now').mockReturnValue(0);
  viewCountCalls.increment = 0;
  mocks.reservationSignupEvent = {};
  await setLocale('zh-TW');
  history.replaceState(null, '', '/events/ce_123_abc');
  mocks.roles.mockReturnValue({});
  mocks.noShowAdjustments.mockResolvedValue(new Map());
  mocks.noShowCounted.mockResolvedValue(new Map());
  mocks.viewer.mockReturnValue(viewer);
  mocks.detail.mockResolvedValue(detail);
  mocks.registrations.mockResolvedValue([]);
  mocks.attendance.mockResolvedValue([]);
  mocks.history.mockResolvedValue([]);
  mocks.companions.mockResolvedValue([]);
  // 測試同步更新：照 A（M-084／M-083）。
  mocks.signupProfile.mockResolvedValue({
    gender: '女', birthday: '2000/01/01', exp: 100, lineNotifyBound: true,
  });
  mocks.confirm.mockResolvedValue(true);
  mocks.register.mockResolvedValue({
    deduplicated: false, confirmed: 1, registrations: [{ participantType: 'self', status: 'confirmed' }],
  });
  mocks.cancel.mockResolvedValue({ deduplicated: false, event: { current: 0, max: 0 } });
  mocks.signIn.mockResolvedValue({ uid: 'u1' });
});

afterEach(() => {
  delete window.__fcbEarlyEvent;
  localStorage.removeItem('fcb:signed-in');
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  clearCallableMocks();
  stopCallableRecording();
});

// §3.2002 起名單查整場（資料層見 event-detail.reviewer.test.ts）；這裡的名單 mock 只回本人。
describe('審查帳號示範活動：報名名單正常顯示、不讀整場出席（3b D6）', () => {
  beforeEach(() => {
    rememberReviewerUid(RV);
    noteReviewerAuthUid(RV);
    mocks.viewer.mockReturnValue(reviewerViewer);
    mocks.detail.mockResolvedValue(demoDetail);
    mocks.signIn.mockResolvedValue({ uid: RV });
  });

  afterEach(() => {
    rememberReviewerUid(null);
    noteReviewerAuthUid(null);
  });

  it('展開名單：顯示本人、不讀整場出席', async () => {
    mocks.registrations.mockResolvedValue([reviewerSelf]);
    mountDemo();
    await screen.findByRole('heading', { level: 2 });
    fireEvent.click(await screen.findByRole('button', { name: '查看出席名單' }));
    await screen.findByText('審查員');
    expect(mocks.registrations).toHaveBeenCalledWith(REVIEWER_DEMO_EVENT_ID);
    expect(mocks.attendance).not.toHaveBeenCalled();
    expect(screen.queryByText('無法載入參加名單，請重試。')).toBeNull();
  });

  it('報名成功後背景重讀不報錯、名單是本人、不讀整場出席', async () => {
    mocks.register.mockResolvedValue({
      deduplicated: false, confirmed: 1, waitlisted: 0,
      registrations: [reviewerSelf],
      event: {
        current: 1, realCurrent: 1, waitlist: 0, status: 'open',
        participants: [reviewerSelf.userName],
        participantsWithUid: [{ uid: reviewerSelf.userId, name: reviewerSelf.userName }],
        waitlistNames: [], waitlistWithUid: [], teamReservationSummaries: [],
      },
    });
    mocks.registrations.mockResolvedValue([reviewerSelf]);
    mocks.history.mockResolvedValueOnce([]).mockResolvedValue([reviewerSelf]);
    mountDemo();
    await screen.findByRole('button', { name: '立即報名' });
    fireEvent.click(screen.getByRole('button', { name: '立即報名' }));
    await screen.findByRole('button', { name: '取消報名' });
    expect(mocks.register).toHaveBeenCalledTimes(1);
    expect(mocks.registrations).toHaveBeenCalledTimes(1);
    expect(mocks.registrations).toHaveBeenCalledWith(REVIEWER_DEMO_EVENT_ID);
    const toastMessages = mocks.toastShow.mock.calls.map(
      (c) => (c[0] as { message?: string } | undefined)?.message,
    );
    expect(toastMessages).not.toContain('無法更新名單，請重試。');
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    expect(mocks.attendance).not.toHaveBeenCalled();
  });

  it('報名後再展開名單：仍只讀本人、出席讀取 0 次', async () => {
    mocks.register.mockResolvedValue({
      deduplicated: false, confirmed: 1, waitlisted: 0,
      registrations: [reviewerSelf],
      event: {
        current: 1, realCurrent: 1, waitlist: 0, status: 'open',
        participants: [reviewerSelf.userName],
        participantsWithUid: [{ uid: reviewerSelf.userId, name: reviewerSelf.userName }],
        waitlistNames: [], waitlistWithUid: [], teamReservationSummaries: [],
      },
    });
    mocks.registrations.mockResolvedValue([reviewerSelf]);
    mocks.history.mockResolvedValueOnce([]).mockResolvedValue([reviewerSelf]);
    mountDemo();
    await screen.findByRole('button', { name: '立即報名' });
    fireEvent.click(screen.getByRole('button', { name: '立即報名' }));
    await screen.findByRole('button', { name: '取消報名' });
    fireEvent.click(await screen.findByRole('button', { name: '查看出席名單' }));
    await screen.findByText('審查員');
    expect(mocks.attendance).toHaveBeenCalledTimes(0);
  });
});
