import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { startCallableErrorServer, type CallableErrorServer } from '@/data/testing/callable-error-server';
import type { ViewerView } from '@/features/profile/data/viewer';
import type { LoadedEventDetail } from '../data/event-detail';
import type { SignupProfile } from '../data/signup-profile';

// 伺服器回「資料未填完」時的整條流程：真的 firebase/functions SDK 對本機假伺服器，經 callFn、signup／signup-selection 到頁面。
// 個人資料讀取回 complete（前端以為沒缺），所以會真的送出。其餘 mock 架構同 EventDetailPage.signup-gate.test.tsx。
const mocks = vi.hoisted(() => ({
  viewer: vi.fn(),
  detail: vi.fn(),
  history: vi.fn(),
  registrations: vi.fn(),
  profile: vi.fn(),
  companions: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  signIn: vi.fn(),
  loadUserProfile: vi.fn(),
}));

vi.mock('@/features/profile/data/viewer', () => ({ useViewer: mocks.viewer }));
vi.mock('../data/event-detail', () => ({
  loadEventDetail: mocks.detail,
  loadEventRegistrations: mocks.registrations,
}));
vi.mock('../data/viewer-registrations', () => ({
  loadViewerRegistrations: mocks.history,
  loadViewerRegistrationsFresh: mocks.history,
}));
vi.mock('../data/signup-profile', async (o) => ({
  ...(await o<typeof import('../data/signup-profile')>()),
  loadSignupProfile: mocks.profile,
}));
vi.mock('../data/companions', () => ({ loadSignupCompanions: mocks.companions }));
vi.mock('@/ui/AppConfirm', async (o) => ({
  ...(await o<typeof import('@/ui/AppConfirm')>()),
  appConfirm: mocks.confirm,
}));
vi.mock('@/ui/Toast', async (o) => ({
  ...(await o<typeof import('@/ui/Toast')>()),
  toast: { show: mocks.toast },
}));
vi.mock('@/data/user-roles', () => ({
  // 測試同步更新（臨時取消時限）：詳情頁名單標籤讀 users 臨取欄位。
  getCachedUserLateCancel: () => undefined,
  loadUserRoles: async () => ({}),
  useUserRoles: () => ({}),
  getCachedUserLevel: () => 0,
}));
vi.mock('@/i18n/i18n', async (o) => ({
  ...(await o<typeof import('@/i18n/i18n')>()),
  useT: () => (key: string) => key,
}));
vi.mock('@/data/auth', () => ({
  signIn: mocks.signIn,
  getLastKnownAuthUid: () => undefined,
}));
vi.mock('../data/event-view-count', () => ({
  incrementEventViewCount: async () => null,
  mergeViewCount: (...values: unknown[]) => Math.max(0, ...values.map(v => Number(v) || 0)),
}));
vi.mock('../data/team-staff', () => ({
  getEventLimitedTeamIds: () => [],
  loadEventStaffTeamIds: async () => new Set<string>(),
}));
vi.mock('@/features/checkin/data/attendance', () => ({
  loadEventAttendance: async () => [],
}));
vi.mock('../components/legacy/EventCommentsSection', () => ({
  default: () => null,
}));
const firebase = vi.hoisted(() => ({ functions: undefined as unknown }));
vi.mock('@/data/firebase', async (o) => ({
  ...(await o<typeof import('@/data/firebase')>()),
  shouldUseEmulator: () => false,
  getFirebase: async () => ({ functions: firebase.functions, db: {}, auth: {}, app: {} }),
}));
// 完善資料彈窗換成替身：只驗證開了哪個元件、帶什麼初值、存好後回到本頁。
vi.mock('@/features/profile/ui/editors', () => ({
  needsFirstLogin: () => true,
  FirstLoginEditor: (props: {
    uid: string;
    profile: Record<string, unknown>;
    onClose: () => void;
    onSaved: (patch: Record<string, unknown>) => void;
  }) => (
    <div role="dialog" aria-label="完善個人資料" data-uid={props.uid} data-region={String(props.profile.region ?? '')}>
      <button
        type="button"
        onClick={() => {
          props.onSaved({ gender: '女', birthday: '2000/01/01', region: '臺北市' });
          props.onClose();
        }}
      >替身存檔</button>
    </div>
  ),
}));
vi.mock('@/features/profile/data/profile-model', () => ({ loadUserProfile: mocks.loadUserProfile }));

import EventDetailPage from './EventDetailPage';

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
const complete: SignupProfile = {
  gender: '女', birthday: '2000/01/01', exp: 100, lineNotifyBound: true,
  gate: { gender: '女', birthday: '2000/01/01', region: '臺北市' },
};
const detail: LoadedEventDetail = {
  eventDocId: 'event-document',
  event: {
    id: 'public-event',
    title: '測試活動',
    date: '2099/10/19 18:30~21:00',
    status: 'open',
    isPublic: true,
  },
};

const MSG = '請先完善個人資料，再報名';
let server: CallableErrorServer;
beforeAll(async () => {
  server = await startCallableErrorServer();
  firebase.functions = server.functions;
});
afterAll(() => server.close());

function mount() {
  return render(
    <LocationProvider><EventDetailPage id="public-event" /></LocationProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  server.reply({ status: 'FAILED_PRECONDITION', message: 'PROFILE_INCOMPLETE' });
  history.replaceState(null, '', '/activities/public-event');
  mocks.viewer.mockReturnValue(viewer);
  mocks.detail.mockResolvedValue(detail);
  mocks.history.mockResolvedValue([]);
  mocks.registrations.mockResolvedValue([]);
  mocks.profile.mockResolvedValue(complete);
  mocks.companions.mockResolvedValue([]);
  mocks.confirm.mockResolvedValue(true);
  mocks.signIn.mockResolvedValue({ uid: 'u1' });
  mocks.loadUserProfile.mockResolvedValue({
    uid: 'u1', name: '小明', _docId: 'u1', lastActive: null, gender: '', birthday: '2000/01/01', region: '臺北市',
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('伺服器回 PROFILE_INCOMPLETE（SDK 訊息帶「 [400]」）', () => {
  it('本人報名：提示補資料並打開完善資料彈窗，不是通用失敗', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    expect(await screen.findByRole('dialog', { name: '完善個人資料' })).toBeTruthy();
    expect(server.calls).toEqual(['registerForEvent']);
    expect(await screen.findByText('events.signup.error.profileIncomplete')).toBeTruthy();
    expect(screen.queryByText(/genericFailure|failed-precondition/)).toBeNull();
  });

  it('幫夥伴報名：同樣提示補資料並打開彈窗', async () => {
    mocks.companions.mockResolvedValue([{ id: 'c1', name: '同行小王' }]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '幫夥伴報名' }));
    const confirm = await screen.findByRole('button', { name: '確認', exact: true });
    const overlay = document.querySelector<HTMLElement>('#companion-select-overlay')!;
    for (const box of within(overlay).getAllByRole<HTMLInputElement>('checkbox')) {
      const wanted = box.closest('label')?.textContent?.includes('同行小王') ?? false;
      if (box.checked !== wanted) fireEvent.click(box);
    }
    fireEvent.click(confirm);
    expect(await screen.findByRole('dialog', { name: '完善個人資料' })).toBeTruthy();
    expect(server.calls).toEqual(['registerForEvent']);
    await waitFor(() => expect(mocks.toast.mock.calls).toEqual([[{ message: MSG }]]));
  });
});
