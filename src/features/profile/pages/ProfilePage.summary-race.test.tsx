import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// T-048 F1：個人頁（ProfilePage）＋真實的報名紀錄卡。掛載時的 summary 讀取比「卡片刷新」晚完成時，
// 舊值不得蓋掉頁首剛更新的新數字（卡片與個人頁共用同一套發出序號保護）。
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
vi.mock('../data/viewer', () => ({
  useViewer: () => ({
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
vi.mock('@/data/callables', () => ({ callFn: vi.fn() }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('../components/legacy/ProfileInfoButton', () => ({
  ProfileInfoButton: () => <button type="button">?</button>,
}));
vi.mock('../data/activity-records', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/activity-records')>();
  return { ...actual, loadUserStats: vi.fn() };
});
vi.mock('../data/attendance-summary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/attendance-summary')>();
  return { ...actual, loadUserAttendanceSummary: vi.fn() };
});

// 頁首換成只顯示「完成場次」的替身，直接證明 ProfilePage 傳下去的 summary 是哪一個。
vi.mock('../components/legacy/LegacyProfileHeader', () => ({
  LegacyProfileTopSection: ({ summary }: { summary: { completedCount: number } | null }) => (
    <div id="stub-header-done">{summary ? String(summary.completedCount) : '--'}</div>
  ),
}));
// 測試同步更新：11-06 個人頁改版，頁面改用 useRelatedActivitiesData／useMyTeamApplications 讀資料給圖示列。
vi.mock('../components/legacy/LegacyProfileSocialAndRelated', () => ({
  LegacyRelatedActivities: () => null,
  LegacySocialGrid: () => null,
  useRelatedActivitiesData: () => ({ state: { status: 'loading' }, retry: () => {}, reload: () => {} }),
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

import { callFn } from '@/data/callables';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import { loadUserStats } from '../data/activity-records';
import { loadUserAttendanceSummary, type UserAttendanceSummary } from '../data/attendance-summary';
import ProfilePage from './ProfilePage';
import { clearOwnProfileMemory } from '../data/own-profile-memory';

// 「我的」頁記憶體快取是模組層狀態：每個測試從空的開始。
beforeEach(() => clearOwnProfileMemory());

const mockedLoadSummary = vi.mocked(loadUserAttendanceSummary);
const mockedLoadUserStats = vi.mocked(loadUserStats);
const mockedCallFn = vi.mocked(callFn);

function summaryOf(completedCount: number, updatedAt: Date): UserAttendanceSummary {
  return {
    uid: 'U-me',
    exists: true,
    sourceVersion: 1,
    expectedCount: 26,
    attendedCount: 22,
    completedCount,
    attendRate: 85,
    updatedAt,
  };
}

function existingDoc() {
  return {
    exists: () => true,
    id: 'U-me',
    data: () => ({
      uid: 'U-me', displayName: '王小明', gender: '男', birthday: '2000/01/02', region: '台北市',
    }),
  };
}

const headerDone = (): string | null => document.getElementById('stub-header-done')?.textContent ?? null;
const refreshBtn = (): HTMLButtonElement =>
  document.getElementById('my-records-refresh') as HTMLButtonElement;

describe('ProfilePage + 報名紀錄卡：頁首 summary 競態（T-048 F1）', () => {
  beforeEach(async () => {
    _setDictLoaderForTest(null);
    localStorage.clear();
    await setLocale('zh-TW');
    vi.clearAllMocks();
    firestore.getDoc.mockReset();
    firestore.getDocs.mockReset();
    firestore.getDoc.mockResolvedValue(existingDoc());
    firestore.getDocs.mockResolvedValue({ docs: [] });
    mockedLoadUserStats.mockResolvedValue({ uid: 'U-me', activityRecords: [], attendanceRecords: [] });
    mockedCallFn.mockResolvedValue({ success: true, created: 0, updated: 0 } as never);
  });

  afterEach(() => {
    cleanup();
  });

  // 讓慢的那次讀取完成，並等它的 .then 處理與 Preact render 都做完（不靠固定時間）：
  // 在 act 內 resolve／reject 後再 await 同一個 Promise——先登記的 .then（個人頁、卡片）會先於這個 await 的後續執行，
  // act 結束時再刷新 render，之後的斷言才不是「舊值還沒處理就先通過」。
  async function settle(slow: Promise<unknown>, finish: () => void): Promise<void> {
    await act(async () => {
      finish();
      await slow.catch(() => undefined);
    });
  }

  // 個人頁與卡片的掛載 effect 都跑過（各發一次掛載讀取）才按：真實使用者的 Callable 要數百毫秒，effect 早就跑完了。
  async function renderAndWaitMountEffects(): Promise<void> {
    render(<ProfilePage />);
    // 站長 12-08：報名紀錄卡搬進「報名」頁籤，打開報名頁籤才掛載。
    await waitFor(() => expect(document.getElementById('profile-quick-btn-reg')).toBeTruthy());
    fireEvent.click(document.getElementById('profile-quick-btn-reg') as HTMLButtonElement);
    await waitFor(() => expect(refreshBtn()).toBeTruthy());
    // PROFILE-SPEED：卡片沿用頁面的 summaryTask，掛載後只讀一次（原本頁面＋卡片各一次）；頁面那次在 render 時就發出，
    // 不能再拿「第 2 次呼叫」判斷掛載 effect 跑過。Preact 的 useEffect 排在下一個畫格（requestAnimationFrame 後的 setTimeout），
    // 在 act 內等過這一格，個人頁與卡片的掛載 effect 就都跑完了。
    await waitFor(() => expect(mockedLoadSummary).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    });
    expect(mockedLoadSummary).toHaveBeenCalledTimes(1);
  }

  function slowMountRead(): {
    slow: Promise<UserAttendanceSummary | null>;
    resolve: (v: UserAttendanceSummary | null) => void;
    reject: (e: unknown) => void;
  } {
    let resolve: (v: UserAttendanceSummary | null) => void = () => {};
    let reject: (e: unknown) => void = () => {};
    const slow = new Promise<UserAttendanceSummary | null>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    mockedLoadSummary.mockImplementation((_uid: string, opts?: { fresh?: boolean }) =>
      opts?.fresh
        ? Promise.resolve(summaryOf(16, new Date(2026, 5, 1, 12, 0, 0)))
        : slow,
    );
    return { slow, resolve, reject };
  }

  it.each([
    ['舊值', summaryOf(14, new Date(2026, 0, 1, 8, 0, 0))],
    ['讀取失敗（null）', null],
  ])('掛載時的讀取很慢、卡片刷新後的新 summary 先到——慢的晚到（%s）不可把頁首退回舊數字', async (_label, late) => {
    const mount = slowMountRead();
    await renderAndWaitMountEffects();
    expect(headerDone()).toBe('--');

    fireEvent.click(refreshBtn());
    await waitFor(() => expect(headerDone()).toBe('16'));

    // 掛載時那次讀取現在才完成：頁首與卡片的「資料更新」都必須維持刷新後的新值
    await settle(mount.slow, () => mount.resolve(late));
    expect(headerDone()).toBe('16');
    expect(document.getElementById('my-records-updated-at')?.textContent).toBe('資料更新 2026/06/01 12:00');
  });

  it('掛載時的讀取失敗（reject）：頁首維持 --、不報錯；之後刷新仍能更新頁首', async () => {
    const mount = slowMountRead();
    await renderAndWaitMountEffects();

    await settle(mount.slow, () => mount.reject(new Error('network')));
    expect(headerDone()).toBe('--');

    fireEvent.click(refreshBtn());
    await waitFor(() => expect(headerDone()).toBe('16'));
  });

  // 站長 12-08：報名紀錄卡搬進「報名」頁籤。讀取次數（改前→改後）：
  // 統計讀成功時頁面 1 次、紀錄 0 次（不變）；統計讀失敗時改前卡片掛在頁底會再補讀 1 次（共 3 次），改後沒開報名頁籤就是 2 次。
  it('切推播／資料／開團／夥伴不讀報名紀錄；打開報名頁籤也不讀，展開紀錄卡才讀一次', async () => {
    mockedLoadSummary.mockResolvedValue(summaryOf(14, new Date(2026, 0, 1, 8, 0, 0)));
    render(<ProfilePage />);
    await waitFor(() => expect(headerDone()).toBe('14'));
    for (const key of ['info', 'line', 'host', 'mate']) {
      fireEvent.click(document.getElementById(`profile-quick-btn-${key}`) as HTMLButtonElement);
    }
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    });
    expect(refreshBtn()).toBeNull();
    expect(mockedLoadUserStats).toHaveBeenCalledTimes(0);
    expect(mockedLoadSummary).toHaveBeenCalledTimes(1);

    fireEvent.click(document.getElementById('profile-quick-btn-reg') as HTMLButtonElement);
    await waitFor(() => expect(refreshBtn()).toBeTruthy());
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    });
    expect(mockedLoadUserStats).toHaveBeenCalledTimes(0);
    expect(mockedLoadSummary).toHaveBeenCalledTimes(1);

    // 展開紀錄卡：讀紀錄一次（統計 60 秒內沿用，不重讀）。
    fireEvent.click(document.querySelector('#profile-activity-records .profile-collapse-toggle') as HTMLElement);
    await waitFor(() => expect(mockedLoadUserStats).toHaveBeenCalledTimes(1));
    expect(mockedLoadSummary).toHaveBeenCalledTimes(1);
  });

  it('統計讀取失敗時，沒打開報名頁籤不會由紀錄卡再補讀（改前 3 次 → 改後 2 次）', async () => {
    mockedLoadSummary.mockResolvedValue(null);
    render(<ProfilePage />);
    await waitFor(() => expect(document.getElementById('profile-quick-btn-line')).toBeTruthy());
    await waitFor(() => expect(mockedLoadSummary).toHaveBeenCalledTimes(2));
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    });
    expect(mockedLoadSummary).toHaveBeenCalledTimes(2);
    expect(mockedLoadUserStats).toHaveBeenCalledTimes(0);
  });

  it('沒有刷新時，掛載讀取完成後頁首正常顯示（序號保護不擋第一次套用）', async () => {
    mockedLoadSummary.mockResolvedValue(summaryOf(14, new Date(2026, 0, 1, 8, 0, 0)));

    render(<ProfilePage />);

    await waitFor(() => expect(headerDone()).toBe('14'));
  });
});
