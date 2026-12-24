// 個人頁：Apple 會員多一張暱稱卡、能開手機通知時才有推播頁籤；LINE 會員與一般瀏覽器照舊。
// mock 設定照 ProfilePage.parallel.test.tsx。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 只 mock Firestore 與 Firebase 入口，走真的 loadOwnUserProfile（私密子文件嚴格讀取：讀取失敗＝整頁「無法載入」＋重試）。
const related = vi.hoisted(() => ({ calls: [] as string[] }));
const firestore = vi.hoisted(() => ({
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  updateDoc: vi.fn(),
}));
const auth = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('firebase/auth', () => ({ getIdTokenResult: auth.read }));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})),
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  getDoc: firestore.getDoc,
  getDocs: firestore.getDocs,
  updateDoc: firestore.updateDoc,
  serverTimestamp: () => 'ts',
}));
vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(async () => ({ db: {}, auth: { currentUser: { uid: viewerState.uid } } })),
}));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: vi.fn() }),
}));
const viewerState = vi.hoisted(() => ({ pending: false, uid: 'U-1', rename: vi.fn() }));
vi.mock('../data/viewer', () => ({
  renameViewer: viewerState.rename,
  useViewer: () => (viewerState.pending ? {
    uid: null,
    authPending: true,
    role: 'guest',
    roleLevel: 0,
    teamIds: new Set<string>(),
    capabilities: [],
    displayName: null,
    pictureUrl: null,
    hasPermission: () => false,
  } : {
    uid: viewerState.uid,
    role: 'user',
    roleLevel: 1,
    teamIds: new Set<string>(),
    capabilities: [],
    displayName: null,
    pictureUrl: null,
    hasPermission: () => false,
  }),
}));
const summary = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('../data/attendance-summary', () => ({
  loadUserAttendanceSummary: summary.load,
}));

// 資料讀到之後才會渲染的各張卡，各自有獨立測試，這裡換成空元件。
vi.mock('../components/legacy/LegacyProfileHeader', () => ({
  LegacyProfileTopSection: () => <div id="stub-header" />,
}));
// 測試同步更新：11-06 個人頁改版，頁面改用 useRelatedActivitiesData／useMyTeamApplications 讀資料給圖示列。
vi.mock('../components/legacy/LegacyProfileSocialAndRelated', () => ({
  LegacyRelatedActivities: () => null,
  LegacySocialGrid: () => null,
  useRelatedActivitiesData: (uid: string) => {
    related.calls.push(uid);
    return { state: { status: 'loading' }, retry: () => {}, reload: () => {} };
  },
}));
vi.mock('../components/legacy/LegacyIdentityCard', () => ({ LegacyIdentityCard: () => null }));
vi.mock('../components/legacy/LegacyLineNotifyCard', () => ({ LegacyLineNotifyCard: ({ appOnly }: { appOnly?: boolean }) => <div id="stub-push" data-app-only={String(appOnly)} /> }));
// 手機通知能不能用；它自己的判斷在 features/ios-push/wiring.test.tsx 驗。
const phone = vi.hoisted(() => ({ view: 'hidden', asked: [] as Array<string | null>, redraw: () => {} }));
vi.mock('@/features/ios-push/IosPushSlot', async () => {
  const { useState } = await import('preact/hooks');
  return {
    useIosPushView: (uid: string | null) => {
      const [, set] = useState(0);
      phone.redraw = () => set((n) => n + 1);
      phone.asked.push(uid);
      return uid ? phone.view : 'hidden';
    },
  };
});
vi.mock('../components/legacy/LegacyProfileCards', () => ({ LegacyProfileInfoCard: () => null }));
vi.mock('../components/legacy/LegacyFavoritesCard', () => ({ LegacyFavoritesCard: () => null }));
vi.mock('../components/legacy/LegacyApplicationsCard', () => ({
  LegacyApplicationsCard: () => null,
  useMyTeamApplications: () => null,
}));
vi.mock('../components/legacy/LegacyCompanionsCard', () => ({ LegacyCompanionsCard: () => null }));
const shortcut = vi.hoisted(() => ({
  can: vi.fn(async () => false),
  create: vi.fn(async () => true),
}));
vi.mock('@/features/pwa/shortcut', () => ({
  canCreateShortcut: () => shortcut.can(),
  createHomeShortcut: () => shortcut.create(),
  knownCanCreateShortcut: () => false,
}));
vi.mock('../components/legacy/LegacyActivityRecordsCard', () => ({ LegacyActivityRecordsCard: () => null }));

import { setLocale } from '@/i18n/i18n';
import { getToasts, toast } from '@/ui/Toast';
import { clearOwnProfileMemory } from '../data/own-profile-memory';
import ProfilePage from './ProfilePage';

const APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 ToosterXiOS/1.0';
const FILLED = { gender: '男', birthday: '2000/01/02', region: '台北市' };
let user: Record<string, unknown>;
let serial = 0;
const card = () => document.querySelector('.nickname-card');
const input = () => document.querySelector<HTMLInputElement>('.nickname-input');
const lineTab = () => document.getElementById('profile-quick-btn-line');
const ready = () => waitFor(() => expect(document.getElementById('profile-content')).toBeTruthy());
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(async () => {
  await setLocale('zh-TW');
  localStorage.clear();
  toast.clear();
  clearOwnProfileMemory();
  // 讀過的標記依會員代號記在模組內：每個案例用新的代號。
  serial += 1;
  phone.view = 'hidden';
  phone.asked = [];
  viewerState.uid = `U-${serial}`;
  viewerState.rename.mockReset();
  user = { ...FILLED, displayName: '小傑' };
  auth.read.mockReset().mockResolvedValue({ claims: { authSource: 'apple' } });
  firestore.getDoc.mockReset().mockImplementation(async () => ({ exists: () => true, id: viewerState.uid, data: () => ({ uid: viewerState.uid, ...user }) }));
  firestore.getDocs.mockReset().mockResolvedValue({ docs: [], empty: true, size: 0, forEach: () => undefined });
  firestore.updateDoc.mockReset().mockResolvedValue(undefined);
  summary.load.mockReset().mockResolvedValue({ attended: 0, expected: 0, noShow: 0 });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('哪些人看得到', () => {
  it('Apple 會員、不能開手機通知：有暱稱卡、沒有推播頁籤', async () => {
    render(<ProfilePage />);
    await ready();
    expect(card()!.textContent).toBe('暱稱小傑編輯');
    expect(lineTab()).toBeNull();
    expect(document.getElementById('first-login-modal')).toBeNull();
  });

  it.each([['off', false], ['blocked', false], ['on', true]] as const)('Apple 會員、手機通知 %s：有推播頁籤，名稱與內容都不提 LINE', async (view, dot) => {
    phone.view = view;
    render(<ProfilePage />);
    await ready();
    await waitFor(() => expect(document.getElementById('stub-push')).toBeTruthy());
    expect(document.getElementById('stub-push')!.dataset['appOnly']).toBe('true');
    expect(`${lineTab()!.getAttribute('aria-label')}${lineTab()!.textContent}`).not.toContain('LINE');
    expect(lineTab()!.outerHTML.includes('dot')).toBe(dot);
  });

  it('從「開啟通知」進來、狀態晚一步才知道：頁籤出現後自動打開', async () => {
    history.replaceState(null, '', '/profile?open=line&focus=push');
    render(<ProfilePage />);
    await ready();
    await settle();
    expect(lineTab()).toBeNull();
    phone.view = 'off';
    act(() => phone.redraw());
    await waitFor(() => expect(lineTab()?.getAttribute('aria-expanded')).toBe('true'));
    history.replaceState(null, '', '/profile');
  });

  it('App 內的 LINE 會員、標記讀不到：沒有暱稱卡，LINE 推播頁籤照舊', async () => {
    for (const answer of [async () => ({ claims: { authSource: 'line' } }), async () => { throw new Error('offline'); }]) {
      auth.read.mockImplementationOnce(answer);
      const view = render(<ProfilePage />);
      await ready();
      await settle();
      expect(card()).toBeNull();
      expect(lineTab()).toBeTruthy();
      expect(document.getElementById('stub-push')!.dataset['appOnly']).toBe('false');
      expect(phone.asked.every((uid) => uid === null)).toBe(true);
      view.unmount();
      clearOwnProfileMemory();
      viewerState.uid += '-b';
    }
  });

  it('一般瀏覽器：不讀標記，畫面照舊', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0) Chrome/140');
    user = { displayName: '新會員', ...FILLED };
    render(<ProfilePage />);
    await ready();
    await settle();
    expect(auth.read).not.toHaveBeenCalled();
    expect(card()).toBeNull();
    expect(lineTab()).toBeTruthy();
    expect(document.getElementById('first-login-modal')).toBeNull();
  });

  it('還不知道是哪一種會員：先不畫內容，也不跳首登視窗', async () => {
    let answer!: (value: unknown) => void;
    auth.read.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    user = { displayName: '新會員' };
    render(<ProfilePage />);
    await settle();
    expect(document.getElementById('profile-content')).toBeNull();
    expect(document.getElementById('first-login-modal')).toBeNull();
    await act(async () => { answer({ claims: { authSource: 'apple' } }); });
    await waitFor(() => expect(document.getElementById('fl-nickname')).toBeTruthy());
    expect(lineTab()).toBeNull();
  });

  it('其他都填了、暱稱還是新會員：跳首登視窗', async () => {
    user = { ...FILLED, displayName: '新會員' };
    render(<ProfilePage />);
    await waitFor(() => expect(document.getElementById('fl-nickname')).toBeTruthy());
  });
});

describe('改暱稱', () => {
  const edit = async (value: string): Promise<void> => {
    render(<ProfilePage />);
    await ready();
    fireEvent.click(screen.getByText('編輯'));
    expect(input()!.value).toBe('小傑');
    fireEvent.input(input()!, { target: { value } });
    fireEvent.click(screen.getByText('儲存'));
    await settle();
  };

  it('存好：只寫暱稱，畫面與手上的本人資料換成新名字', async () => {
    await edit(' 阿傑 ');
    expect(firestore.updateDoc).toHaveBeenCalledTimes(1);
    expect(firestore.updateDoc.mock.calls[0]![1]).toEqual({ displayName: '阿傑', updatedAt: 'ts' });
    expect(viewerState.rename).toHaveBeenCalledWith(viewerState.uid, '阿傑');
    await waitFor(() => expect(input()).toBeNull());
    expect(card()!.textContent).toBe('暱稱阿傑編輯');
    expect(getToasts().map((x) => x.message)).toEqual(['暱稱已儲存']);
  });

  it('沒有改：不寫入，收起輸入框', async () => {
    await edit('小傑');
    expect(firestore.updateDoc).not.toHaveBeenCalled();
    expect(input()).toBeNull();
  });

  it.each([['', '請填寫暱稱'], ['新會員', '這個暱稱不能用，請換一個']])('%j：提示、不寫入、留在編輯', async (value, message) => {
    await edit(value);
    expect(firestore.updateDoc).not.toHaveBeenCalled();
    expect(input()).toBeTruthy();
    expect(getToasts().map((x) => x.message)).toEqual([message]);
  });

  it('存不進去：名字不變、留著打好的字可以再按', async () => {
    firestore.updateDoc.mockRejectedValue(new Error('permission-denied'));
    await edit('阿傑');
    expect(viewerState.rename).not.toHaveBeenCalled();
    expect(input()!.value).toBe('阿傑');
    expect(input()!.disabled).toBe(false);
    expect(getToasts().map((x) => x.message)).toEqual(['儲存失敗，請稍後再試']);
  });
});
