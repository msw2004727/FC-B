import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import type { ViewerView } from '@/features/profile/data/viewer';
import type { LoadedEventDetail } from '../data/event-detail';
import type { SignupProfile } from '../data/signup-profile';

// 報名鈕就緒鎖與資料未完善引導（站長 11-18、顧問 §3.268 五條件）。mock 架構同 EventDetailPage.3b1w.test.tsx。
const mocks = vi.hoisted(() => ({
  viewer: vi.fn(),
  detail: vi.fn(),
  history: vi.fn(),
  registrations: vi.fn(),
  profile: vi.fn(),
  companions: vi.fn(),
  register: vi.fn(),
  selection: vi.fn(),
  cancel: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  prompt: vi.fn(),
  bind: vi.fn(),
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
vi.mock('../data/signup-selection', () => ({ registerSelection: mocks.selection }));
vi.mock('../data/signup', async (o) => ({
  ...(await o<typeof import('../data/signup')>()),
  registerForEvent: mocks.register,
  cancelRegistration: mocks.cancel,
}));
vi.mock('../data/line-notify-bind', () => ({
  shouldShowLineNotifyPrompt: mocks.prompt,
  bindLineNotify: mocks.bind,
  dismissLineNotifyPrompt: vi.fn(),
}));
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
const guest: ViewerView = { ...viewer, uid: null, displayName: null, role: 'guest' };
const complete: SignupProfile = {
  gender: '女', birthday: '2000/01/01', exp: 100, lineNotifyBound: true,
  gate: { gender: '女', birthday: '2000/01/01', region: '臺北市' },
};

import EventDetailPage from './EventDetailPage';
import type { DetailRegistration } from '../data/detail-model';

const self: DetailRegistration = {
  _docId: 'self-document', eventId: 'public-event', userId: 'u1', userName: '小明',
  participantType: 'self', status: 'confirmed',
};
const mate = (id: string, status: 'confirmed' | 'waitlisted'): DetailRegistration => ({
  ...self, _docId: `${id}-document`, participantType: 'companion', companionId: id, companionName: id, status,
});

function detailWith(event: Record<string, unknown>): LoadedEventDetail {
  return {
    eventDocId: 'event-document',
    event: {
      id: 'public-event', title: '測試活動', date: '2099/10/19 18:30~21:00', status: 'open', isPublic: true,
      max: 10, ...event,
    },
  } as LoadedEventDetail;
}

function mount() {
  return render(<LocationProvider><EventDetailPage id="public-event" /></LocationProvider>);
}

beforeEach(() => {
  vi.resetAllMocks();
  history.replaceState(null, '', '/activities/public-event');
  mocks.viewer.mockReturnValue(viewer);
  mocks.detail.mockResolvedValue(detailWith({ feeEnabled: true, fee: 200 }));
  mocks.history.mockResolvedValue([]);
  mocks.registrations.mockResolvedValue([]);
  mocks.profile.mockResolvedValue(complete);
  mocks.companions.mockResolvedValue([]);
  mocks.prompt.mockResolvedValue(false);
});

afterEach(() => {
  cleanup();
});

// 線上支付預留入口（站長 12-02 定案）：本人正取＋有收費才出現，按下開灰色彈窗；不接金流、不寫資料。
describe('線上支付入口鈕', () => {
  it('本人正取＋收費：「取消報名」上方出現入口鈕', async () => {
    mocks.history.mockResolvedValue([self]);
    const view = mount();
    const cancel = await screen.findByRole('button', { name: '取消報名' });
    const pay = view.container.querySelector('#detail-online-pay') as HTMLButtonElement;
    expect(pay).not.toBeNull();
    expect(pay.textContent).toBe('線上支付籌劃中');
    // 位置：入口鈕在主按鈕之前（同一個動作區、獨立一列）。
    expect(pay.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pay.closest('#detail-action-primary')).toBeNull();
  });

  it('候補不出現', async () => {
    mocks.history.mockResolvedValue([{ ...self, status: 'waitlisted' }]);
    const view = mount();
    await screen.findByRole('button', { name: '取消候補' });
    expect(view.container.querySelector('#detail-online-pay')).toBeNull();
  });

  it('免費活動不出現（feeEnabled 關、或費用 0）', async () => {
    mocks.history.mockResolvedValue([self]);
    mocks.detail.mockResolvedValue(detailWith({ feeEnabled: false, fee: 200 }));
    const off = mount();
    await screen.findByRole('button', { name: '取消報名' });
    expect(off.container.querySelector('#detail-online-pay')).toBeNull();
    cleanup();
    mocks.detail.mockResolvedValue(detailWith({ feeEnabled: true, fee: 0 }));
    const zero = mount();
    await screen.findByRole('button', { name: '取消報名' });
    expect(zero.container.querySelector('#detail-online-pay')).toBeNull();
  });

  it('未報名不出現', async () => {
    const view = mount();
    await screen.findByRole('button', { name: '立即報名' });
    expect(view.container.querySelector('#detail-online-pay')).toBeNull();
  });

  it('按下開彈窗：金額只算本人與正取同行者、6 種方式全部 disabled', async () => {
    mocks.history.mockResolvedValue([self, mate('c1', 'confirmed'), mate('c2', 'waitlisted')]);
    const view = mount();
    await screen.findByRole('button', { name: '取消報名' });
    fireEvent.click(view.container.querySelector('#detail-online-pay') as HTMLButtonElement);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('本人＋1 位同行者（共 2 位）')).toBeTruthy();
    expect(within(dialog).getByText('NT$400')).toBeTruthy();
    const items = dialog.querySelectorAll('.opay-item');
    expect([...items].map(li => li.textContent)).toEqual(['信用卡', 'Apple Pay', 'LINE Pay', '網銀轉帳', '虛擬幣', '第三方支付']);
    for (const li of items) {
      expect(li.getAttribute('aria-disabled')).toBe('true');
      expect(li.querySelector('button, input, a')).toBeNull();
    }
    fireEvent.click(within(dialog).getByRole('button', { name: '知道了' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.register).not.toHaveBeenCalled();
    expect(mocks.cancel).not.toHaveBeenCalled();
  });
});
