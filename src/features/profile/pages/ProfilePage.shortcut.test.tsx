// 個人頁快捷列「桌面」格（5A）：只有可加到桌面時出現在最後，點了呼叫加到桌面。
// mock 設定照 ProfilePage.parallel.test.tsx。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 只 mock Firestore 與 Firebase 入口，走真的 loadOwnUserProfile（私密子文件嚴格讀取：讀取失敗＝整頁「無法載入」＋重試）。
const related = vi.hoisted(() => ({ calls: [] as string[] }));
const firestore = vi.hoisted(() => ({
  getDoc: vi.fn(),
  getDocs: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})),
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  getDoc: firestore.getDoc,
  getDocs: firestore.getDocs,
}));
vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(async () => ({ db: {} })),
}));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: vi.fn() }),
}));
const viewerState = vi.hoisted(() => ({ pending: false }));
vi.mock('../data/viewer', () => ({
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
    uid: 'U-me',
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
vi.mock('../components/legacy/LegacyLineNotifyCard', () => ({ LegacyLineNotifyCard: () => null }));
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

import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import ProfilePage from './ProfilePage';
import { getToasts, toast } from '@/ui/Toast';

function existingDoc() {
  return {
    exists: () => true,
    id: 'U-me',
    data: () => ({ uid: 'U-me', displayName: '王小明', gender: '男', birthday: '2000/01/02', region: '台北市' }),
  };
}

const tile = (): HTMLButtonElement | null => document.getElementById('profile-quick-btn-shortcut') as HTMLButtonElement | null;

describe('ProfilePage：加到桌面快捷格', () => {
  beforeEach(async () => {
    _setDictLoaderForTest(null);
    localStorage.clear();
    await setLocale('zh-TW');
    toast.clear();
    firestore.getDoc.mockReset().mockResolvedValue(existingDoc());
    firestore.getDocs.mockReset().mockResolvedValue({ docs: [], empty: true, size: 0, forEach: () => undefined });
    summary.load.mockReset().mockResolvedValue({ attended: 0, expected: 0, noShow: 0 });
    related.calls.length = 0;
    viewerState.pending = false;
    shortcut.can.mockReset().mockResolvedValue(false);
    shortcut.create.mockReset().mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it('不能加入（一般瀏覽器、未認證）：沒有「桌面」格', async () => {
    render(<ProfilePage />);
    await waitFor(() => expect(document.getElementById('profile-content')).toBeTruthy());
    await waitFor(() => expect(shortcut.can).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(tile()).toBeNull();
    expect(document.querySelectorAll('.profile-quick-btn').length).toBeGreaterThan(0);
  });

  it('可加入：最後一格是「桌面」，點了呼叫加到桌面、不展開區塊', async () => {
    shortcut.can.mockResolvedValue(true);
    render(<ProfilePage />);
    await waitFor(() => expect(tile()).toBeTruthy());
    const all = Array.from(document.querySelectorAll('.profile-quick-btn'));
    expect(all[all.length - 1]).toBe(tile());
    expect(tile()!.textContent).toBe('桌面');
    expect(tile()!.getAttribute('aria-label')).toBe('加到手機桌面');
    await act(async () => {
      fireEvent.click(tile()!);
      await Promise.resolve();
    });
    expect(shortcut.create).toHaveBeenCalledTimes(1);
    expect(tile()!.hasAttribute('aria-expanded')).toBe(false);
    expect(getToasts().length).toBe(0);
  });

  it('加到桌面失敗：跳提示', async () => {
    shortcut.can.mockResolvedValue(true);
    shortcut.create.mockResolvedValue(false);
    render(<ProfilePage />);
    await waitFor(() => expect(tile()).toBeTruthy());
    await act(async () => {
      fireEvent.click(tile()!);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getToasts().map((x) => x.message)).toEqual(['無法加入桌面，請稍後再試']);
  });
});
