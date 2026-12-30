import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tallied = vi.hoisted(() => [] as string[]);
vi.mock('@/core/tally', async (original) => ({
  ...(await original<typeof import('@/core/tally')>()),
  tally: (key: string) => { tallied.push(key); },
}));
beforeEach(() => { tallied.length = 0; });
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import type { ViewerView } from '@/features/profile/data/viewer';
import type { LoadedEventDetail } from '../data/event-detail';
import type { DetailRegistration } from '../data/detail-model';
import type { SignupProfile } from '../data/signup-profile';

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
}));

vi.mock('@/features/profile/data/viewer', () => ({ useViewer: mocks.viewer }));
vi.mock('../data/event-detail', () => ({
  loadEventDetail: mocks.detail,
  loadEventRegistrations: mocks.registrations,
}));
// O5：報名判斷改走即時讀 loadViewerRegistrationsFresh，沿用同一個 mock。
vi.mock('../data/viewer-registrations', () => ({
  loadViewerRegistrations: mocks.history,
  loadViewerRegistrationsFresh: mocks.history,
}));
vi.mock('../data/signup-profile', () => ({ loadSignupProfile: mocks.profile }));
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

import EventDetailPage from './EventDetailPage';
import { SignupError } from '../data/signup';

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
const profile: SignupProfile = {
  gender: '女',
  birthday: '2000/01/01',
  exp: 100,
  lineNotifyBound: false,
};
const detail: LoadedEventDetail = {
  eventDocId: 'event-document',
  event: {
    id: 'public-event',
    title: '測試活動',
    date: '2099/10/19 18:30~21:00',
    status: 'open',
    isPublic: true,
    // 測試同步更新（臨時取消時限）：本檔測取消機制（T-086a／T-087c），固定「不設定」走原本 appConfirm；
    // 新確認框由 EventDetailPage.test 與下方「夥伴報名窗取消同行者」案覆蓋。
    lateCancelHours: 0,
  },
};
const self: DetailRegistration = {
  _docId: 'self-document',
  eventId: 'public-event',
  userId: 'u1',
  userName: '小明',
  participantType: 'self',
  status: 'confirmed',
};
const companion: DetailRegistration = {
  ...self,
  _docId: 'companion-document',
  participantType: 'companion',
  companionId: 'c1',
  companionName: '小花',
};

function mount() {
  return render(
    <LocationProvider><EventDetailPage id="public-event" /></LocationProvider>,
  );
}

// 11-09 翻牌改進度環：環期間主按鈕縮成圓、文字拿掉（aria-label 為忙碌標籤）。
function ringButton(container: Element): HTMLButtonElement | null {
  return container.querySelector('#detail-action-primary button.signup-ring-btn');
}
/** 環還在爬（尚未放行補滿）：仍是縮小的圓、沒有補滿也沒有打勾。 */
function ringStillProgress(container: Element): boolean {
  return container.querySelector('#detail-action-primary button.signup-ring-btn.is-collapsed') !== null
    && container.querySelector('#detail-action-primary .signup-ring-arc.is-fill') === null
    && container.querySelector('#detail-action-primary .signup-ring-check') === null;
}
/** 頁面層級 busy 已解除（工具列的幫夥伴報名只看頁面 busy）。 */
function pageBusyReleased(): boolean {
  return !(screen.getByRole('button', { name: '幫夥伴報名' }) as HTMLButtonElement).disabled;
}
/** 記錄主按鈕出現過的所有文字，用來證明環期間不會先露出舊狀態。 */
function watchPrimaryLabels(container: Element): { labels: string[]; stop: () => void } {
  const labels: string[] = [];
  const read = (): void => {
    const button = container.querySelector('#detail-action-primary button');
    if (button) labels.push(button.textContent ?? '');
  };
  const observer = new MutationObserver(read);
  observer.observe(container, { subtree: true, childList: true, characterData: true, attributes: true });
  return { labels, stop: () => observer.disconnect() };
}

beforeEach(() => {
  vi.resetAllMocks();
  history.replaceState(null, '', '/activities/public-event');
  mocks.viewer.mockReturnValue(viewer);
  mocks.detail.mockResolvedValue(detail);
  mocks.history.mockResolvedValue([]);
  mocks.registrations.mockResolvedValue([]);
  mocks.profile.mockResolvedValue(profile);
  mocks.companions.mockResolvedValue([
    { id: 'c1', name: '小花', gender: '女' },
    { id: 'c2', name: '小美', gender: '女' },
  ]);
  mocks.confirm.mockResolvedValue(true);
  mocks.register.mockResolvedValue({
    confirmed: 1,
    registrations: [{ participantType: 'self', status: 'confirmed' }],
  });
  mocks.selection.mockResolvedValue({ confirmed: 1, waitlisted: 0 });
  mocks.cancel.mockResolvedValue({ event: { current: 0, max: 10 } });
  mocks.prompt.mockResolvedValue(false);
  mocks.bind.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('3b-1w 報名流程', () => {
  it('單人取消先確認，送 public eventId、報名文件 ID 與有效 context', async () => {
    mocks.history.mockResolvedValue([self]);
    let confirm!: (value: boolean) => void;
    mocks.confirm.mockReturnValue(new Promise<boolean>(resolve => { confirm = resolve; }));
    const view = mount();
    fireEvent.click(await screen.findByRole('button', { name: '取消報名' }));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith('確定要取消報名？'));
    expect(mocks.cancel).not.toHaveBeenCalled();
    expect(view.container.querySelector('#companion-cancel-overlay')).toBeNull();
    await act(async () => { confirm(true); });
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith(expect.objectContaining({
      eventId: 'public-event',
      registrationIds: ['self-document'],
      kind: 'self',
      context: expect.objectContaining({ getAuth: expect.any(Function), load: expect.any(Function) }),
    })));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '已取消報名' }));
    expect(tallied).toEqual(['fl_cancel_1', 'fl_cancel_2']);
  });

  it('有同行者開取消彈窗，預設全選且確認後分派 companion', async () => {
    mocks.history.mockResolvedValue([self, companion]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '取消報名' }));
    const confirm = await screen.findByRole('button', { name: '確認取消' });
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect(box).toHaveProperty('checked', true);
    expect(mocks.confirm).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith(expect.objectContaining({
      registrationIds: ['self-document', 'companion-document'],
      kind: 'companion',
    })));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '已取消 2 筆報名' }));
  });

  // 測試同步更新：翻牌改進度環，背面文字不再顯示；改驗環期間的忙碌標籤與展開後的新狀態按鈕（含紅底）。
  it('立即報名不開同行者彈窗；成功 toast 與進度環，展開後是取消報名', async () => {
    mocks.history.mockImplementation(async () => (mocks.register.mock.calls.length ? [self] : []));
    mocks.registrations.mockImplementation(async () => (mocks.register.mock.calls.length ? [self] : []));
    const view = mount();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(mocks.register).toHaveBeenCalledTimes(1));
    expect(mocks.companions).not.toHaveBeenCalled();
    expect(view.container.querySelector('#companion-select-overlay')).toBeNull();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '報名成功！' }));
    expect(ringButton(view.container)?.getAttribute('aria-label')).toBe('報名中...');
    const cancel = await screen.findByRole('button', { name: '取消報名' });
    expect(cancel.getAttribute('style')).toContain('rgb(220, 38, 38)');
  });

  // 測試同步更新：照 A _confirmCompanionRegisterUnlocked 先取消再加報（Gemini 審查 P1）。
  it('幫夥伴報名只按 companionId 比對，先取消再加報', async () => {
    mocks.history.mockResolvedValue([self, companion]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '幫夥伴報名' }));
    const confirm = await screen.findByRole('button', { name: '確認', exact: true });
    const overlay = document.querySelector('#companion-select-overlay');
    if (!(overlay instanceof HTMLElement)) throw new Error('缺少同行者彈窗');
    const boxes = within(overlay).getAllByRole('checkbox');
    const first = boxes[0];
    const second = boxes[1];
    if (!first || !second) throw new Error('缺少同行者');
    expect(first).toHaveProperty('checked', true);
    fireEvent.click(first);
    fireEvent.click(second);
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledTimes(1));
    expect(mocks.selection).toHaveBeenCalledWith(expect.objectContaining({
      eventId: 'public-event',
      participants: [{
        type: 'companion', companionId: 'c2', companionName: '小美',
      }],
      companionToggle: true,
    }), false);
    expect(mocks.cancel).toHaveBeenCalledWith(expect.objectContaining({
      registrationIds: ['companion-document'],
      kind: 'companion',
      companionToggle: true,
    }));
    const registerOrder = mocks.selection.mock.invocationCallOrder[0];
    const cancelOrder = mocks.cancel.mock.invocationCallOrder[0];
    expect(registerOrder).toBeDefined();
    expect(cancelOrder).toBeDefined();
    expect(cancelOrder ?? Infinity).toBeLessThan(registerOrder ?? 0);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      message: '夥伴報名已更新：新增 1 人、取消 1 人',
    }));
  });

  // 審查 P1-1：夥伴報名窗取消同行者，時限內先警告；按「保留名額」整筆中止（不取消、不加報）。
  it('夥伴報名窗取消同行者：時限內先出臨時取消警告，按保留名額不送出', async () => {
    // 起算點（LATE_CANCEL_SINCE）之後才會警告：只假造 Date，計時器照常。
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-01T10:00:00+08:00') });
    try {
      const pad = (n: number): string => String(n).padStart(2, '0');
      const taipei = (ms: number): Date => new Date(ms + 8 * 3_600_000);
      const start = taipei(Date.now() + 60 * 60_000);
      const end = taipei(Date.now() + 120 * 60_000);
      const date = `${start.getUTCFullYear()}/${pad(start.getUTCMonth() + 1)}/${pad(start.getUTCDate())} `
        + `${pad(start.getUTCHours())}:${pad(start.getUTCMinutes())}~${pad(end.getUTCHours())}:${pad(end.getUTCMinutes())}`;
      mocks.detail.mockResolvedValue({ ...detail, event: { ...detail.event, date, lateCancelHours: 2 } });
      mocks.history.mockResolvedValue([self, companion]);
      mount();
      fireEvent.click(await screen.findByRole('button', { name: '幫夥伴報名' }));
      const confirm = await screen.findByRole('button', { name: '確認', exact: true });
      const overlay = document.querySelector('#companion-select-overlay');
      if (!(overlay instanceof HTMLElement)) throw new Error('缺少同行者彈窗');
      const first = within(overlay).getAllByRole('checkbox')[0];
      if (!first) throw new Error('缺少同行者');
      fireEvent.click(first);
      fireEvent.click(confirm);
      await waitFor(() => expect(document.getElementById('late-cancel-confirm')).not.toBeNull());
      const box = document.getElementById('late-cancel-confirm') as HTMLElement;
      expect(box.querySelector('.app-confirm-warning')?.textContent).toBe('距開始不到 2 小時');
      expect(box.querySelector('.app-confirm-msg')?.textContent).toContain('同行者取消也會記你一次臨時取消');
      await act(async () => {
        fireEvent.click(within(box).getByRole('button', { name: '保留名額' }));
      });
      await waitFor(() => expect(document.getElementById('late-cancel-confirm')).toBeNull());
      expect(mocks.cancel).not.toHaveBeenCalled();
      expect(mocks.selection).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // T-087c：T-087a 伺服器新代碼；修正前落到「夥伴報名調整失敗，請稍後再試」。
  function serverError(originalCode: string, message: string): SignupError {
    return new SignupError({
      code: 'failed-precondition',
      originalCode,
      messageKey: 'event.signup.error.unknown',
      message,
    });
  }

  async function openCompanionSelect(): Promise<{ confirm: HTMLElement; boxes: HTMLElement[] }> {
    fireEvent.click(await screen.findByRole('button', { name: '幫夥伴報名' }));
    const confirm = await screen.findByRole('button', { name: '確認', exact: true });
    const overlay = document.querySelector('#companion-select-overlay');
    if (!(overlay instanceof HTMLElement)) throw new Error('缺少同行者彈窗');
    return { confirm, boxes: within(overlay).getAllByRole('checkbox') };
  }

  it('(T-087c) 同行者勾選取消被伺服器以 EVENT_STARTED 拒絕 → 顯示取消時限文案', async () => {
    mocks.history.mockResolvedValue([self, companion]);
    mocks.cancel.mockRejectedValue(serverError('EVENT_STARTED', '活動已於開始時間結束，無法取消報名'));
    mount();
    const { confirm, boxes } = await openCompanionSelect();
    const first = boxes[0];
    if (!first) throw new Error('缺少同行者');
    fireEvent.click(first);
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'companion',
      companionToggle: true,
    })));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      message: '活動已於開始時間結束，無法取消報名',
    }));
    expect(mocks.selection).not.toHaveBeenCalled();
  });

  it.each([
    ['EVENT_UNAVAILABLE', '此活動目前無法報名'],
    ['REQUEST_ID_CONFLICT', '請重新整理後再試'],
    ['PARTICIPANT_NOT_ALLOWED', '無權限執行此操作'],
  ] as const)('(T-087c) 同行者加報被伺服器以 %s 拒絕 → 顯示對應文案', async (code, text) => {
    mocks.selection.mockRejectedValue(serverError(code, text));
    mount();
    const { confirm, boxes } = await openCompanionSelect();
    const first = boxes[0];
    if (!first) throw new Error('缺少同行者');
    fireEvent.click(first);
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.selection).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: text }));
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it('(T-087c) 本人取消被伺服器以 EVENT_STARTED 拒絕 → 顯示伺服器文案', async () => {
    mocks.history.mockResolvedValue([self]);
    mocks.cancel.mockRejectedValue(serverError('EVENT_STARTED', '活動已於開始時間結束，無法取消報名'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '取消報名' }));
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith(expect.objectContaining({ kind: 'self' })));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      message: '活動已於開始時間結束，無法取消報名',
    }));
  });

  it('同名但不同 companionId 不視為已報名；已報名的那位另列一筆、打勾', async () => {
    mocks.history.mockResolvedValue([{
      ...companion, companionId: 'other-id',
    }]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '幫夥伴修改' }));
    await screen.findByRole('button', { name: '確認', exact: true });
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    const listed = boxes.slice(0, -1);
    expect(listed.length).toBeGreaterThan(0);
    for (const box of listed) expect(box.checked).toBe(false);
    expect(boxes[boxes.length - 1]!.checked).toBe(true);
  });

  it('早鳥確認文字、扣點 payload 及成功訊息', async () => {
    mocks.detail.mockResolvedValue({
      ...detail,
      event: {
        ...detail.event,
        status: 'upcoming',
        regOpenTime: '2099-10-18T12:00:00+08:00',
        earlyBirdEnabled: true,
        earlyBirdCost: 20,
      },
    });
    mocks.register.mockResolvedValue({
      confirmed: 1,
      registrations: [{ participantType: 'self', status: 'confirmed' }],
      earlyBirdCharged: true,
      earlyBirdCost: 20,
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '早鳥報名 · 20 積分' }));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith(
      '早鳥報名確認\n你將使用 20 積分提前報名「測試活動」。\n若活動取消，系統會退回積分；若你自行取消報名，已扣除的早鳥積分不會退回。',
      { okText: '確認扣除並報名' },
    ));
    expect(mocks.register).toHaveBeenCalledWith(expect.objectContaining({
      earlyBirdAccepted: true,
      earlyBirdExpectedCost: 20,
      context: expect.objectContaining({ getAuth: expect.any(Function) }),
    }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      message: '早鳥報名成功，已扣除 20 積分',
    }));
  });

  it('早鳥拒絕確認不送出', async () => {
    mocks.detail.mockResolvedValue({
      ...detail,
      event: {
        ...detail.event, status: 'upcoming',
        regOpenTime: '2099-10-18T12:00:00+08:00',
        earlyBirdEnabled: true, earlyBirdCost: 20,
      },
    });
    mocks.confirm.mockResolvedValue(false);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '早鳥報名 · 20 積分' }));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(mocks.register).not.toHaveBeenCalled();
    expect(tallied).toEqual(['fl_signup_2']); // 自己按取消不算被擋
  });

  it.each([
    ['額滿', { current: 1, realCurrent: 1 }],
    ['所需積分調高、積分不足', { earlyBirdCost: 500 }],
  ])('早鳥按下後重讀發現%s：不確認、不送出，記一次被擋', async (_name, latest) => {
    const event = {
      ...detail.event, status: 'upcoming',
      regOpenTime: '2099-10-18T12:00:00+08:00',
      earlyBirdEnabled: true, earlyBirdCost: 20, max: 1,
    };
    mocks.detail.mockResolvedValue({ ...detail, event });
    mount();
    const button = await screen.findByRole('button', { name: '早鳥報名 · 20 積分' });
    mocks.detail.mockResolvedValue({ ...detail, event: { ...event, ...latest } });
    fireEvent.click(button);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.register).not.toHaveBeenCalled();
    expect(tallied).toEqual(['fl_signup_2', 'fx_signup_blocked']);
  });

  it('按下後重讀發現活動已結束：前端擋下，記一次被擋', async () => {
    mount();
    const button = await screen.findByRole('button', { name: '立即報名' });
    mocks.detail.mockResolvedValue({ ...detail, event: { ...detail.event, status: 'ended' } });
    fireEvent.click(button);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.register).not.toHaveBeenCalled();
    expect(tallied).toEqual(['fl_signup_2', 'fx_signup_blocked']);
  });

  // 測試同步更新：翻牌改進度環；改驗重讀後展開成紫色的取消候補。
  it('候補回應顯示候補 toast，進度環展開後是紫色取消候補', async () => {
    const waiting = { ...self, status: 'waitlisted' };
    mocks.register.mockResolvedValue({ waitlisted: 1 });
    mocks.history.mockImplementation(async () => (mocks.register.mock.calls.length ? [waiting] : []));
    mocks.registrations.mockImplementation(async () => (mocks.register.mock.calls.length ? [waiting] : []));
    const view = mount();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '已加入候補名單' }));
    expect(ringButton(view.container)).not.toBeNull();
    const cancel = await screen.findByRole('button', { name: '取消候補' });
    expect(cancel.getAttribute('style')).toContain('rgb(124, 58, 237)');
  });

  it.each([
    [false, true, true],
    [false, false, false],
    [true, true, false],
  ])('LINE 引導 bound=%s allowed=%s', async (bound, allowed, shown) => {
    mocks.profile.mockResolvedValue({ ...profile, lineNotifyBound: bound });
    mocks.prompt.mockResolvedValue(allowed);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(mocks.registrations).toHaveBeenCalled());
    if (shown) {
      await screen.findByRole('button', { name: '立即綁定' });
    } else if (bound) {
      expect(mocks.prompt).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(mocks.prompt).toHaveBeenCalledWith('u1'));
    }
    if (!shown) expect(screen.queryByRole('button', { name: '立即綁定' })).toBeNull();
  });

  it('LINE 綁定使用目前 UID 並在卸載時取消延遲提示', async () => {
    mocks.prompt.mockResolvedValue(true);
    const view = mount();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    fireEvent.click(await screen.findByRole('button', { name: '立即綁定' }));
    await waitFor(() => expect(mocks.bind).toHaveBeenCalledWith(
      'u1', '小明', expect.objectContaining({
        signal: expect.any(AbortSignal), notify: expect.any(Function),
      }),
    ));
    const options = mocks.bind.mock.calls[0]?.[2] as {
      signal: AbortSignal;
      notify: (message: string) => void;
    } | undefined;
    expect(options?.signal.aborted).toBe(false);
    view.unmount();
    expect(options?.signal.aborted).toBe(true);
    mocks.toast.mockClear();
    options?.notify('不可在卸載後顯示');
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('性別限制按鈕點擊顯示 A 原文，不送報名', async () => {
    mocks.detail.mockResolvedValue({
      ...detail,
      event: { ...detail.event, genderRestrictionEnabled: true, allowedGender: '男' },
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '男生限定' }));
    expect(mocks.toast).toHaveBeenCalledWith({ message: '限男性報名，目前無法報名' });
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it('個人資料載入中顯示同步按鈕，完成後才能報名', async () => {
    let resolve!: (value: SignupProfile) => void;
    mocks.profile.mockReturnValue(new Promise<SignupProfile>(done => { resolve = done; }));
    mount();
    const button = await screen.findByRole('button', { name: '資料載入中…' });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    await act(async () => { resolve(profile); });
    await screen.findByRole('button', { name: '立即報名' });
  });

  it('舊 UID 的 profile 延遲回來不能覆蓋新 session', async () => {
    let resolveOld!: (value: SignupProfile) => void;
    mocks.profile.mockImplementation((uid: string) => uid === 'u1'
      ? new Promise<SignupProfile>(resolve => { resolveOld = resolve; })
      : Promise.resolve({ ...profile, gender: '男' }));
    mocks.detail.mockResolvedValue({
      ...detail,
      event: { ...detail.event, genderRestrictionEnabled: true, allowedGender: '男' },
    });
    const view = mount();
    await screen.findByRole('button', { name: '資料載入中…' });
    mocks.viewer.mockReturnValue({ ...viewer, uid: 'u2' });
    view.rerender(
      <LocationProvider><EventDetailPage id="public-event" /></LocationProvider>,
    );
    await screen.findByRole('button', { name: '立即報名' });
    await act(async () => { resolveOld(profile); });
    expect(screen.queryByRole('button', { name: '男生限定' })).toBeNull();
    expect(screen.getByRole('button', { name: '立即報名' })).toBeTruthy();
  });

  it('訪客不讀 profile，工具列先登入', async () => {
    mocks.viewer.mockReturnValue({ ...viewer, uid: null });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '幫夥伴報名' }));
    await waitFor(() => expect(mocks.signIn).toHaveBeenCalledTimes(1));
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.companions).not.toHaveBeenCalled();
  });

  // 測試同步更新：翻牌改進度環；750 ms 到且重讀完成即放行補滿（不再卡在爬升），再 660 ms 展開完畢。
  it('進度環到期放行並展開，卸載後 context 失效', async () => {
    const view = mount();
    const button = await screen.findByRole('button', { name: '立即報名' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(750); });
    expect(ringStillProgress(view.container)).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(ringButton(view.container)).toBeNull();
    const input = mocks.register.mock.calls[0]?.[0] as {
      context: { getAuth: () => { uid: string | null } };
    } | undefined;
    expect(input?.context.getAuth().uid).toBe('u1');
    view.unmount();
    expect(input?.context.getAuth().uid).toBeNull();
  });
});

describe('停在詳情頁等開放報名', () => {
  const START = Date.parse('2026-12-27T19:59:50+08:00');
  const OPEN = '2026-12-27T20:00';

  function upcoming(overrides: Record<string, unknown> = {}): LoadedEventDetail {
    return { ...detail, event: { ...detail.event, status: 'upcoming', regOpenTime: OPEN, max: 10, ...overrides } as LoadedEventDetail['event'] };
  }

  async function mountAt(loaded: LoadedEventDetail) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(START);
    mocks.detail.mockResolvedValue(loaded);
    const view = mount();
    await advance(500);
    return view;
  }
  async function advance(ms: number): Promise<void> {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  }
  function primary(container: Element): HTMLButtonElement {
    return container.querySelector('#detail-action-primary button')!;
  }

  it('跨過開放時間準點變成可報名，不多讀資料，按下照一般報名送出', async () => {
    const view = await mountAt(upcoming());
    expect(primary(view.container).textContent).toContain('報名尚未開放');
    expect(primary(view.container).disabled).toBe(true);
    const reads = [mocks.detail, mocks.history, mocks.registrations].map(mock => mock.mock.calls.length);
    await advance(9_000);
    expect(primary(view.container).disabled).toBe(true);
    // 每 30 秒的 now 還沒到，靠一次性計時器準點切換。
    await advance(600);
    expect(primary(view.container).textContent).toContain('立即報名');
    expect(primary(view.container).disabled).toBe(false);
    expect(view.container.textContent).not.toContain('即將開放');
    expect([mocks.detail, mocks.history, mocks.registrations].map(mock => mock.mock.calls.length)).toEqual(reads);
    fireEvent.click(primary(view.container));
    await advance(100);
    expect(mocks.register).toHaveBeenCalledTimes(1);
  });

  it('早鳥活動開放後轉一般報名：畫面與送出都不扣點', async () => {
    const view = await mountAt(upcoming({ earlyBirdEnabled: true, earlyBirdCost: 20 }));
    expect(primary(view.container).textContent).toContain('早鳥報名 · 20 積分');
    await advance(9_600);
    expect(primary(view.container).textContent).toContain('立即報名');
    expect(view.container.querySelector('#detail-action-primary')!.textContent).not.toContain('積分');
    fireEvent.click(primary(view.container));
    await advance(100);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.register).toHaveBeenCalledTimes(1);
    const input = mocks.register.mock.calls[0]![0] as Record<string, unknown>;
    expect(input).not.toHaveProperty('earlyBirdAccepted');
    expect(input).not.toHaveProperty('earlyBirdExpectedCost');
  });

  it('開放時間超過 setTimeout 上限不會提早觸發；背景期間到點，回前景立即切換', async () => {
    const delays = vi.fn();
    const view = await mountAt(upcoming({ regOpenTime: '2027-02-10T20:00' }));
    const original = window.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      delays(ms ?? 0);
      return original(fn, ms);
    }) as typeof setTimeout);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(delays).toHaveBeenCalledWith(2_147_483_647);
    spy.mockRestore();
    expect(primary(view.container).disabled).toBe(true);
    vi.setSystemTime(Date.parse('2027-02-10T20:00:01+08:00'));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(0);
    expect(primary(view.container).textContent).toContain('立即報名');
  });

  it('沒有開放時間的 upcoming 維持尚未開放；離頁清掉計時器', async () => {
    const view = await mountAt(upcoming({ regOpenTime: undefined }));
    await advance(31_000);
    expect(primary(view.container).textContent).toContain('報名尚未開放');
    view.unmount();
    const waiting = await mountAt(upcoming());
    waiting.unmount();
    await advance(20_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('T-086a 本人報名／取消縮短往返', () => {
  const viewerA: ViewerView = { ...viewer, uid: 'uidA', displayName: '甲' };
  const detailA: LoadedEventDetail = {
    eventDocId: 'doc-evtA',
    event: { ...detail.event, id: 'evtA' },
  };
  const selfA: DetailRegistration = {
    ...self,
    _docId: 'targetA',
    eventId: 'evtA',
    userId: 'uidA',
    userName: '甲',
  };

  function mountA() {
    return render(<LocationProvider><EventDetailPage id="evtA" /></LocationProvider>);
  }

  function busyButton(container: Element): Element | null {
    return container.querySelector('button[aria-busy="true"]');
  }

  beforeEach(() => {
    mocks.viewer.mockReturnValue(viewerA);
    mocks.detail.mockResolvedValue(detailA);
  });

  it('本人報名把剛讀的同組快照交給 registerForEvent（頁面只讀 1 次）', async () => {
    mountA();
    const button = await screen.findByRole('button', { name: '立即報名' });
    const before = mocks.detail.mock.calls.length;
    fireEvent.click(button);
    await waitFor(() => expect(mocks.register).toHaveBeenCalledTimes(1));
    // 頁面前置檢查 1 次；registerForEvent 內是否重讀由 signup.test.ts 以 load 計數驗證。
    expect(mocks.detail).toHaveBeenCalledTimes(before + 1);
    const input = mocks.register.mock.calls[0]?.[0] as {
      context: { getAuth: () => { generation: number } };
      snapshotGeneration?: number;
    } | undefined;
    expect(input).toMatchObject({
      eventId: 'evtA',
      user: { uid: 'uidA', displayName: '甲' },
      snapshot: expect.objectContaining({
        event: expect.objectContaining({ id: 'evtA' }),
        viewer: expect.objectContaining({ uid: 'uidA' }),
      }),
      snapshotLoadedAt: expect.any(Number),
      snapshotParticipants: [{ type: 'self' }],
    });
    expect(input?.snapshotGeneration).toBe(input?.context.getAuth().generation);
  });

  it('早鳥確認視窗之後不傳快照，registerForEvent 必定重讀', async () => {
    mocks.detail.mockResolvedValue({
      ...detailA,
      event: {
        ...detailA.event,
        status: 'upcoming',
        regOpenTime: '2099-10-18T12:00:00+08:00',
        earlyBirdEnabled: true,
        earlyBirdCost: 20,
      },
    });
    mocks.register.mockResolvedValue({
      confirmed: 1,
      registrations: [{ participantType: 'self', status: 'confirmed' }],
      earlyBirdCharged: true,
      earlyBirdCost: 20,
    });
    mountA();
    fireEvent.click(await screen.findByRole('button', { name: '早鳥報名 · 20 積分' }));
    await waitFor(() => expect(mocks.register).toHaveBeenCalledTimes(1));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    const input = mocks.register.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(input).toMatchObject({ earlyBirdAccepted: true, earlyBirdExpectedCost: 20 });
    expect(input).not.toHaveProperty('snapshot');
    expect(input).not.toHaveProperty('snapshotLoadedAt');
  });

  it('報名成功後刷新在背景：讀取未回時已解除忙碌並顯示成功，晚到後才更新按鈕', async () => {
    let resolveRegs!: (rows: DetailRegistration[]) => void;
    mocks.registrations.mockReturnValue(new Promise<DetailRegistration[]>((resolve) => {
      resolveRegs = resolve;
    }));
    mocks.history.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([selfA]);
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '報名成功！' }));
    await waitFor(() => expect(mocks.registrations).toHaveBeenCalledTimes(1));
    // 測試同步更新：主按鈕在重讀完成前保持進度環（aria-busy），改用工具列確認頁面 busy 已解除。
    await waitFor(() => expect(pageBusyReleased()).toBe(true));
    expect(ringStillProgress(view.container)).toBe(true);
    expect(mocks.register).toHaveBeenCalledTimes(1);
    await act(async () => { resolveRegs([selfA]); });
    await screen.findByRole('button', { name: '取消報名' });
  });

  // 測試同步更新：重讀未完成時主按鈕是停用的進度環，按了不會再送；
  // 重讀卡住到 15 秒上限放行後，畫面仍是舊的「立即報名」，再按仍以已報名拒絕、不送第二次 Callable。
  it('成功後立刻再按報名：環期間按不動；逾時放行後再按以已報名拒絕，不送第二次 Callable', async () => {
    mocks.registrations.mockReturnValue(new Promise<DetailRegistration[]>(() => {}));
    mocks.history.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([selfA]);
    const view = mountA();
    const button = await screen.findByRole('button', { name: '立即報名' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => {
      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(mocks.toast).toHaveBeenCalledWith({ message: '報名成功！' });
    const ring = ringButton(view.container);
    expect(ring?.disabled).toBe(true);
    await act(async () => {
      if (ring) fireEvent.click(ring);
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(mocks.register).toHaveBeenCalledTimes(1);
    // act 內的 render 延到 act 結束才提交：先跑到 15 秒上限放行，再另開一次 act 跑完補滿＋✓＋展開。
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    const stale = screen.getByRole('button', { name: '立即報名' });
    await act(async () => {
      fireEvent.click(stale);
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(mocks.toast).toHaveBeenCalledWith({ message: '你已經報名這場活動' });
    expect(mocks.register).toHaveBeenCalledTimes(1);
  });

  it('背景刷新晚到不覆蓋較新的快照', async () => {
    let resolveStale!: (rows: DetailRegistration[]) => void;
    mocks.registrations
      .mockReturnValueOnce(new Promise<DetailRegistration[]>((resolve) => { resolveStale = resolve; }))
      .mockResolvedValue([selfA]);
    // 進頁、按下前置檢查、背景刷新（舊）、重新整理（新）。
    mocks.history
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValue([selfA]);
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(mocks.registrations).toHaveBeenCalledTimes(1));
    // 測試同步更新：主按鈕要等這次背景重讀（舊）結束才展開，改用工具列確認頁面 busy 已解除；
    // 較新的重新整理先寫入，舊讀取晚到被丟棄，展開後仍是取消報名、全程不露出立即報名。
    await waitFor(() => expect(pageBusyReleased()).toBe(true));
    const watch = watchPrimaryLabels(view.container);
    fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
    await waitFor(() => expect(mocks.registrations).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(ringStillProgress(view.container)).toBe(true);
    await act(async () => { resolveStale([]); });
    await screen.findByRole('button', { name: '取消報名' });
    watch.stop();
    expect(watch.labels).not.toContain('立即報名');
    expect(screen.queryByRole('button', { name: '立即報名' })).toBeNull();
  });

  it('deduplicated 報名：不顯示成功、不渲染回應名單，等重讀完成才解除忙碌', async () => {
    let resolveRegs!: (rows: DetailRegistration[]) => void;
    mocks.registrations.mockReturnValue(new Promise<DetailRegistration[]>((resolve) => {
      resolveRegs = resolve;
    }));
    mocks.register.mockResolvedValue({ deduplicated: true, registrations: [{ ...selfA }] });
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '報名處理中，請稍候' }));
    await waitFor(() => expect(mocks.registrations).toHaveBeenCalledTimes(1));
    expect(busyButton(view.container)).not.toBeNull();
    expect(mocks.toast).not.toHaveBeenCalledWith({ message: '報名成功！' });
    // 測試同步更新：原驗「沒有翻牌」，改驗結果未知不打勾、環不放行補滿。
    expect(ringStillProgress(view.container)).toBe(true);
    expect(screen.queryByRole('button', { name: '取消報名' })).toBeNull();
    await act(async () => { resolveRegs([]); });
    await waitFor(() => expect(busyButton(view.container)).toBeNull());
    expect(screen.getByRole('button', { name: '立即報名' })).toBeTruthy();
  });

  it('報名逾時：顯示既有錯誤訊息後重讀名單，不重送', async () => {
    mocks.register.mockRejectedValue(new SignupError({
      code: 'deadline-exceeded',
      originalCode: 'CALLABLE_TIMEOUT',
      messageKey: 'event.signup.error.unknown',
      message: '連線逾時，請檢查網路後重新整理再試',
    }));
    mountA();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      message: '連線逾時，請檢查網路後重新整理再試',
    }));
    await waitFor(() => expect(mocks.registrations).toHaveBeenCalledTimes(1));
    expect(mocks.register).toHaveBeenCalledTimes(1);
    expect(mocks.toast).not.toHaveBeenCalledWith({ message: '報名成功！' });
    expect(tallied).toEqual(['fl_signup_2', 'fx_signup_timeout']);
  });

  describe('逾時後補查本人本場報名', () => {
    /** 伺服器上目前的本人報名；history／registrations 都讀這份。 */
    let server: DetailRegistration[] = [];
    const timeoutError = () => new SignupError({
      code: 'deadline-exceeded',
      originalCode: 'CALLABLE_TIMEOUT',
      messageKey: 'event.signup.error.unknown',
      message: '連線逾時，請檢查網路後重新整理再試',
    });
    async function advance(ms: number): Promise<void> {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    }
    function page(id = 'evtA') {
      return <LocationProvider><EventDetailPage id={id} /></LocationProvider>;
    }
    function primary(): HTMLButtonElement {
      return document.querySelector('#detail-action-primary button')!;
    }
    const reads = () => mocks.history.mock.calls.length;
    const refreshes = () => mocks.registrations.mock.calls.length;

    /** 進頁、按報名、逾時；回傳時補查計時剛開始。 */
    async function timedOut() {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const view = render(page());
      await advance(200);
      expect(primary().textContent).toContain('立即報名');
      mocks.register.mockRejectedValue(timeoutError());
      fireEvent.click(primary());
      await advance(100);
      expect(mocks.toast).toHaveBeenCalledWith({ message: '連線逾時，請檢查網路後重新整理再試' });
      return view;
    }

    beforeEach(() => {
      server = [];
      mocks.history.mockImplementation(async () => server);
      mocks.registrations.mockImplementation(async () => server);
    });

    it.each([
      ['正取', 'confirmed', '取消報名'],
      ['候補', 'waitlisted', '取消候補'],
    ])('第 20 秒才寫入%s：第 5、15 秒只輕查，第 30 秒那次反映，不重送', async (_name, status, label) => {
      await timedOut();
      const [history, full] = [reads(), refreshes()];
      await advance(4_800);
      expect(reads()).toBe(history);
      await advance(200);
      expect(reads()).toBe(history + 1);
      expect(mocks.history).toHaveBeenLastCalledWith('uidA', 'doc-evtA');
      await advance(10_000);
      expect(reads()).toBe(history + 2);
      await advance(5_000);
      server = [{ ...selfA, status }];
      expect(refreshes()).toBe(full);
      expect(primary().textContent).toContain('立即報名');
      await advance(10_000);
      expect(refreshes()).toBe(full + 1);
      expect(primary().textContent).toContain(label);
      const settled = reads();
      await advance(60_000);
      expect(reads()).toBe(settled);
      expect(mocks.register).toHaveBeenCalledTimes(1);
    });

    it('先查到就停，不再補查；一次讀取失敗不影響下一次', async () => {
      await timedOut();
      mocks.history.mockRejectedValueOnce(new Error('offline'));
      await advance(5_100);
      expect(primary().textContent).toContain('立即報名');
      server = [selfA];
      await advance(10_000);
      expect(primary().textContent).toContain('取消報名');
      const after = reads();
      await advance(20_000);
      expect(reads()).toBe(after);
    });

    it('只有同行者或已取消的紀錄不算命中', async () => {
      await timedOut();
      const full = refreshes();
      server = [{ ...selfA, status: 'cancelled' }, { ...selfA, _docId: 'mate', participantType: 'companion', companionId: 'c1' }];
      await advance(31_000);
      expect(refreshes()).toBe(full);
    });

    it('補查期間使用者已取消：晚到的舊結果不蓋回', async () => {
      await timedOut();
      let release!: (rows: DetailRegistration[]) => void;
      mocks.history.mockImplementationOnce(() => new Promise<DetailRegistration[]>((resolve) => { release = resolve; }));
      await advance(5_100);
      server = [selfA];
      fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
      await advance(100);
      expect(primary().textContent).toContain('取消報名');
      mocks.cancel.mockImplementation(async () => { server = []; return { event: { current: 0, max: 10 } }; });
      fireEvent.click(primary());
      // 進度環補滿＋✓＋展開要分次提交（act 結束才 render）。
      await advance(3_000);
      await advance(1_000);
      expect(mocks.cancel).toHaveBeenCalledTimes(1);
      expect(primary().textContent).toContain('立即報名');
      const [history, full] = [reads(), refreshes()];
      await act(async () => { release([selfA]); });
      await advance(30_000);
      expect(primary().textContent).toContain('立即報名');
      expect([reads(), refreshes()]).toEqual([history, full]);
    });

    it('補查期間再按報名：舊補查失效，沒有第三次送出', async () => {
      await timedOut();
      await advance(1_000);
      mocks.register.mockReset();
      mocks.register.mockReturnValue(new Promise(() => {}));
      fireEvent.click(primary());
      await advance(100);
      expect(mocks.register).toHaveBeenCalledTimes(1);
      const history = reads();
      await advance(31_000);
      expect(reads()).toBe(history);
      expect(mocks.register).toHaveBeenCalledTimes(1);
    });

    it.each(['換活動', '換帳號', '離頁'])('%s後舊補查不生效', async (how) => {
      const view = await timedOut();
      let release!: (rows: DetailRegistration[]) => void;
      mocks.history.mockImplementationOnce(() => new Promise<DetailRegistration[]>((resolve) => { release = resolve; }));
      await advance(5_100);
      if (how === '換活動') {
        mocks.detail.mockResolvedValue({ eventDocId: 'doc-evtB', event: { ...detail.event, id: 'evtB' } });
        view.rerender(page('evtB'));
      } else if (how === '換帳號') {
        mocks.viewer.mockReturnValue({ ...viewerA, uid: 'uidB' });
        view.rerender(page());
      } else view.unmount();
      await advance(500);
      const [history, full] = [reads(), refreshes()];
      await act(async () => { release([selfA]); });
      await advance(31_000);
      expect([reads(), refreshes()]).toEqual([history, full]);
      if (how !== '離頁') expect(primary().textContent).toContain('立即報名');
    });
  });

  it.each([
    ['正取', 'confirmed', '取消報名', false],
    ['候補', 'waitlisted', '取消候補', false],
    ['正取（名單已展開）', 'confirmed', '取消報名', true],
  ])('按下後查到已報名（%s）：採用查到的報名，按鈕切換', async (_name, status, label, expanded) => {
    mocks.history.mockResolvedValueOnce([]).mockResolvedValue([{ ...selfA, status }]);
    mountA();
    const button = await screen.findByRole('button', { name: '立即報名' });
    if (expanded) {
      fireEvent.click(screen.getByRole('button', { name: '查看出席名單' }));
      await screen.findByText('尚無報名');
    }
    fireEvent.click(button);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '你已經報名這場活動' }));
    await screen.findByRole('button', { name: label });
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it('伺服器回已報名：重讀後按鈕切成取消報名', async () => {
    mocks.registrations.mockResolvedValue([selfA]);
    mocks.history.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([selfA]);
    mocks.register.mockRejectedValue(new SignupError({
      code: 'already-exists', originalCode: 'ALREADY_REGISTERED',
      messageKey: 'event.signup.error.alreadyRegistered', message: '已報名',
    }));
    mountA();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await screen.findByRole('button', { name: '取消報名' });
    expect(mocks.register).toHaveBeenCalledTimes(1);
  });

  it('單人取消：確認視窗前不讀活動，確認後才送出（頁面 0 次）', async () => {
    mocks.history.mockResolvedValue([selfA]);
    let confirm!: (value: boolean) => void;
    mocks.confirm.mockReturnValue(new Promise<boolean>(resolve => { confirm = resolve; }));
    mountA();
    const button = await screen.findByRole('button', { name: '取消報名' });
    const before = mocks.detail.mock.calls.length;
    fireEvent.click(button);
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith('確定要取消報名？'));
    expect(mocks.detail).toHaveBeenCalledTimes(before);
    expect(mocks.cancel).not.toHaveBeenCalled();
    await act(async () => { confirm(true); });
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '已取消報名' }));
    expect(mocks.cancel).toHaveBeenCalledWith(expect.objectContaining({
      eventId: 'evtA',
      registrationIds: ['targetA'],
      kind: 'self',
    }));
    // cancelRegistration 已 mock；函式內送出前那 1 次重讀由 signup.test.ts 驗證。
    expect(mocks.detail).toHaveBeenCalledTimes(before);
  });

  it('取消成功後刷新在背景：讀取未回時已解除忙碌', async () => {
    mocks.history.mockResolvedValue([selfA]);
    mocks.registrations.mockReturnValue(new Promise<DetailRegistration[]>(() => {}));
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '取消報名' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '已取消報名' }));
    await waitFor(() => expect(mocks.registrations).toHaveBeenCalledTimes(1));
    // 測試同步更新：主按鈕在重讀完成前保持進度環，改用工具列確認頁面 busy 已解除。
    await waitFor(() => expect(pageBusyReleased()).toBe(true));
    expect(ringButton(view.container)?.getAttribute('aria-label')).toBe('取消報名中...');
  });

  // 站長 11-08 實測：翻牌 750 ms 就翻回，背景重讀還沒到時正面會先閃一次舊按鈕。
  // 測試同步更新（11-09 翻牌改進度環）：同一保護改驗「環停在爬升、直到背景重讀完成才補滿＋✓＋展開」，
  // 並全程記錄主按鈕文字，證明不會出現「取消報名→立即報名→取消報名」這種先舊後新的跳動。
  it('報名進度環停到背景重讀完成才展開，不閃回立即報名', async () => {
    let resolveRegs!: (rows: DetailRegistration[]) => void;
    mocks.registrations.mockReturnValue(new Promise<DetailRegistration[]>((resolve) => {
      resolveRegs = resolve;
    }));
    mocks.history.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([selfA]);
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(ringButton(view.container)).not.toBeNull());
    const watch = watchPrimaryLabels(view.container);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '報名成功！' }));
    expect(ringStillProgress(view.container)).toBe(true);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 800)); });
    expect(ringStillProgress(view.container)).toBe(true);
    await act(async () => { resolveRegs([selfA]); });
    await waitFor(() => expect(view.container.querySelector('.signup-ring-check')).not.toBeNull());
    await screen.findByRole('button', { name: '取消報名' });
    watch.stop();
    expect(watch.labels).not.toContain('立即報名');
    expect(ringButton(view.container)).toBeNull();
  });

  it('取消進度環停到背景重讀完成才展開，不閃回取消報名', async () => {
    mocks.history.mockImplementation(async () => (mocks.cancel.mock.calls.length ? [] : [selfA]));
    let resolveRegs!: (rows: DetailRegistration[]) => void;
    mocks.registrations.mockReturnValue(new Promise<DetailRegistration[]>((resolve) => {
      resolveRegs = resolve;
    }));
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '取消報名' }));
    await waitFor(() => expect(ringButton(view.container)).not.toBeNull());
    const watch = watchPrimaryLabels(view.container);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '已取消報名' }));
    expect(ringStillProgress(view.container)).toBe(true);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 800)); });
    expect(ringStillProgress(view.container)).toBe(true);
    await act(async () => { resolveRegs([]); });
    await waitFor(() => expect(view.container.querySelector('.signup-ring-check')).not.toBeNull());
    await screen.findByRole('button', { name: '立即報名' });
    watch.stop();
    expect(watch.labels).not.toContain('取消報名');
    expect(ringButton(view.container)).toBeNull();
  });

  it('背景重讀一直沒回：進度環最多停 15 秒就放行展開', async () => {
    mocks.registrations.mockReturnValue(new Promise<DetailRegistration[]>(() => {}));
    const view = mountA();
    const button = await screen.findByRole('button', { name: '立即報名' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(14_000); });
    expect(ringStillProgress(view.container)).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(ringStillProgress(view.container)).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(ringButton(view.container)).toBeNull();
  });

  it('deduplicated 取消：不顯示成功，等重讀完成才解除忙碌', async () => {
    mocks.history.mockResolvedValue([selfA]);
    let resolveRegs!: (rows: DetailRegistration[]) => void;
    mocks.registrations.mockReturnValue(new Promise<DetailRegistration[]>((resolve) => {
      resolveRegs = resolve;
    }));
    mocks.cancel.mockResolvedValue({ deduplicated: true });
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '取消報名' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '取消處理中，請稍候' }));
    await waitFor(() => expect(mocks.registrations).toHaveBeenCalledTimes(1));
    expect(busyButton(view.container)).not.toBeNull();
    expect(mocks.toast).not.toHaveBeenCalledWith({ message: '已取消報名' });
    await act(async () => { resolveRegs([selfA]); });
    await waitFor(() => expect(busyButton(view.container)).toBeNull());
  });

  // R-REG-002：結果未知且無 Callable 投影時，current 改用重讀的活動文件（伺服器重算值）。
  function capacityText(container: Element): string | null | undefined {
    return container.querySelector('[data-detail-field="capacity-count"]')?.textContent;
  }

  it('deduplicated 報名後人數改用重讀的活動文件', async () => {
    const before = { ...detailA, event: { ...detailA.event, current: 0, max: 10 } };
    const fresh = { ...detailA, event: { ...detailA.event, current: 1, max: 10 } };
    // 送出寫入前一律讀到舊值；寫入後的重讀才拿到伺服器重算值。
    mocks.detail.mockImplementation(async () => (mocks.register.mock.calls.length ? fresh : before));
    mocks.register.mockResolvedValue({ deduplicated: true });
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '報名處理中，請稍候' }));
    await waitFor(() => expect(capacityText(view.container)).toContain('已報 1/10'));
  });

  it('報名逾時後人數改用重讀的活動文件', async () => {
    const before = { ...detailA, event: { ...detailA.event, current: 0, max: 10 } };
    const fresh = { ...detailA, event: { ...detailA.event, current: 1, max: 10 } };
    mocks.detail.mockImplementation(async () => (mocks.register.mock.calls.length ? fresh : before));
    mocks.register.mockRejectedValue(new SignupError({
      code: 'deadline-exceeded',
      originalCode: 'CALLABLE_TIMEOUT',
      messageKey: 'event.signup.error.unknown',
      message: '連線逾時，請檢查網路後重新整理再試',
    }));
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '立即報名' }));
    await waitFor(() => expect(capacityText(view.container)).toContain('已報 1/10'));
    expect(mocks.register).toHaveBeenCalledTimes(1);
  });

  it('deduplicated 取消後人數改用重讀的活動文件', async () => {
    const before = { ...detailA, event: { ...detailA.event, current: 1, max: 10 } };
    const fresh = { ...detailA, event: { ...detailA.event, current: 0, max: 10 } };
    mocks.detail.mockImplementation(async () => (mocks.cancel.mock.calls.length ? fresh : before));
    mocks.history.mockResolvedValue([selfA]);
    mocks.registrations.mockResolvedValue([selfA]);
    mocks.cancel.mockResolvedValue({ deduplicated: true });
    const view = mountA();
    fireEvent.click(await screen.findByRole('button', { name: '取消報名' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '取消處理中，請稍候' }));
    await waitFor(() => expect(capacityText(view.container)).toContain('已報 0/10'));
  });
});

describe('T-074 終驗 P3 補測', () => {
  function capacityText(container: Element): string | null | undefined {
    return container.querySelector('[data-detail-field="capacity-count"]')?.textContent;
  }

  // P3-1（R-REG-002）：批次取消成功後 current 必須等於 Callable 回傳的佔位投影；
  // 改回用取消前快照背景重讀時，畫面會停在舊值。
  it('批次取消成功：人數採用伺服器回傳投影，不被舊快照或本地正取筆數覆寫', async () => {
    const before = { ...detail, event: { ...detail.event, current: 2, max: 10 } };
    // 寫入後若重讀活動文件會拿到 0；投影是 3（含團隊剩餘預留），三者互不相同。
    const reread = { ...detail, event: { ...detail.event, current: 0, max: 10 } };
    mocks.detail.mockImplementation(async () => (mocks.cancel.mock.calls.length ? reread : before));
    mocks.history.mockResolvedValue([self, companion]);
    mocks.registrations.mockResolvedValue([self, companion]);
    mocks.cancel.mockImplementation(async () => {
      mocks.history.mockResolvedValue([]);
      mocks.registrations.mockResolvedValue([]);
      return { deduplicated: false, event: { current: 3, max: 10 } };
    });
    const view = mount();
    await waitFor(() => expect(capacityText(view.container)).toContain('已報 2/10'));
    fireEvent.click(await screen.findByRole('button', { name: '取消報名' }));
    fireEvent.click(await screen.findByRole('button', { name: '確認取消' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: '已取消 2 筆報名' }));
    // 背景重讀完成（本人按鈕回到立即報名）後，人數仍是伺服器投影。
    await screen.findByRole('button', { name: '立即報名' });
    await waitFor(() => expect(capacityText(view.container)).toContain('已報 3/10'));
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
  });

  // P3-4：同行者加報選隊被伺服器拒絕，沿用本人報名的 locale key（修正前落到通用失敗文案）。
  it.each([
    ['TEAM_RESERVATION_TEAM_DENIED', 'events.signup.error.teamReservationDenied'],
    ['TEAM_RESERVATION_TEAM_NOT_AVAILABLE', 'events.signup.error.teamReservationUnavailable'],
  ] as const)('同行者加報被伺服器以 %s 拒絕 → 顯示 %s', async (code, key) => {
    mocks.selection.mockRejectedValue(new SignupError({
      code: 'failed-precondition',
      originalCode: code,
      messageKey: 'event.signup.error.unknown',
      message: code,
    }));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '幫夥伴報名' }));
    const confirm = await screen.findByRole('button', { name: '確認', exact: true });
    const overlay = document.querySelector('#companion-select-overlay');
    if (!(overlay instanceof HTMLElement)) throw new Error('缺少同行者彈窗');
    const first = within(overlay).getAllByRole('checkbox')[0];
    if (!first) throw new Error('缺少同行者');
    fireEvent.click(first);
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.selection).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ message: key }));
    expect(mocks.toast).not.toHaveBeenCalledWith({ message: '夥伴報名調整失敗，請稍後再試' });
    expect(mocks.cancel).not.toHaveBeenCalled();
  });
});
