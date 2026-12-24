import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 退修 2 P2-1：這組測試走「真的 loadUserProfile」——它會吞掉 getDoc／getDocs 的 I/O 錯誤並回 null
// （profile-model.ts），所以網路暫時失敗時畫面拿到的是 null，不是 status==='error'。
// 因此只 mock Firestore 與 Firebase 入口，不 mock loadUserProfile，也不用 mockRejectedValue 把「loader 會丟錯」鎖進測試。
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
const viewerState = vi.hoisted(() => ({ uid: 'U-me' as string | null }));
vi.mock('../data/viewer', () => ({
  useViewer: () => ({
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
vi.mock('../data/attendance-summary', () => ({
  loadUserAttendanceSummary: vi.fn(async () => null),
}));

// 資料讀到之後才會渲染的各張卡，各自有獨立測試，這裡換成空元件。
vi.mock('../components/legacy/LegacyProfileHeader', () => ({
  LegacyProfileTopSection: () => <div id="stub-header" />,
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
vi.mock('../components/legacy/LegacyActivityRecordsCard', () => ({ LegacyActivityRecordsCard: () => null }));

import { emit } from '@/core/events';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import ProfilePage from './ProfilePage';

const UNAVAILABLE = '找不到資料，或此資料未公開。';
const LOAD_ERROR = '目前無法載入資料，請再試一次。';
const RETRY = '重新嘗試';

function existingDoc() {
  return {
    exists: () => true,
    id: 'U-me',
    data: () => ({
      uid: 'U-me', displayName: '王小明', gender: '男', birthday: '2000/01/02', region: '台北市',
    }),
  };
}

const missingDoc = { exists: () => false, id: 'U-me', data: () => undefined };
const emptyQuery = { docs: [] };

describe('ProfilePage：個人資料讀取失敗／查無資料（真的 loadUserProfile）', () => {
  beforeEach(async () => {
    _setDictLoaderForTest(null);
    localStorage.clear();
    await setLocale('zh-TW');
    firestore.getDoc.mockReset();
    firestore.getDocs.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  // 會員資料讀取強化：本人頁的私密子文件改用嚴格讀取，網路失敗時整個載入失敗，
  // 顯示既有「無法載入」＋重試，不拿根文件的過期值頂替（同行者整份覆寫會蓋掉資料，顧問 §3.220 P1）。
  it('網路暫時失敗（私密子文件讀取也丟錯）：顯示「無法載入」＋重試，不顯示個人頁', async () => {
    firestore.getDoc.mockRejectedValue(new Error('offline'));
    firestore.getDocs.mockRejectedValue(new Error('offline'));
    render(<ProfilePage />);

    expect(await screen.findByText(LOAD_ERROR)).toBeTruthy();
    expect(screen.getByRole('button', { name: RETRY })).toBeTruthy();
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    expect(document.getElementById('profile-content')).toBeNull();
  });

  it('點重試會再呼叫載入；這次讀得到就顯示個人頁（不再是找不到資料）', async () => {
    firestore.getDoc.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(existingDoc());
    firestore.getDocs.mockRejectedValue(new Error('offline'));
    render(<ProfilePage />);

    fireEvent.click(await screen.findByRole('button', { name: RETRY }));
    await waitFor(() => expect(document.getElementById('profile-content')).toBeTruthy());
    // 會員資料讀取強化：每次載入＝根文件＋私密子文件各一次 getDoc；重試一次共 4 次。
    expect(firestore.getDoc).toHaveBeenCalledTimes(4);
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    expect(screen.queryByRole('button', { name: RETRY })).toBeNull();
  });

  it('真的查無此人（文件不存在、欄位查詢也沒有）：同樣是單一區塊＋重試鈕', async () => {
    firestore.getDoc.mockResolvedValue(missingDoc);
    firestore.getDocs.mockResolvedValue(emptyQuery);
    render(<ProfilePage />);

    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy();
    expect(screen.getByRole('button', { name: RETRY })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.querySelectorAll('.profile-state')).toHaveLength(1);

    const callsBefore = firestore.getDoc.mock.calls.length;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: RETRY }));
    });
    await waitFor(() => expect(firestore.getDoc.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it('剛登入會員文件還在建立：查無資料時收到 viewer:refresh（建檔完成）自動重讀，顯示個人頁', async () => {
    firestore.getDoc.mockResolvedValueOnce(missingDoc).mockResolvedValue(existingDoc());
    firestore.getDocs.mockResolvedValue(emptyQuery);
    render(<ProfilePage />);

    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy();
    // preact 的 useEffect 在下一幀（rAF，保底 100ms）才執行：先等訂閱掛上，再發事件。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    await act(async () => {
      emit('viewer:refresh', {});
    });
    await waitFor(() => expect(document.getElementById('profile-content')).toBeTruthy());
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
  });

  it('已顯示個人頁時 viewer:refresh 不會重讀個人資料', async () => {
    firestore.getDoc.mockResolvedValue(existingDoc());
    render(<ProfilePage />);
    await waitFor(() => expect(document.getElementById('profile-content')).toBeTruthy());
    const callsBefore = firestore.getDoc.mock.calls.length;
    await act(async () => {
      emit('viewer:refresh', {});
    });
    expect(firestore.getDoc.mock.calls.length).toBe(callsBefore);
  });
});

it('登入後不重整就變會員：個人頁讀自己的會員資料並出現內容', async () => {
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
  firestore.getDoc.mockReset().mockResolvedValue(existingDoc());
  firestore.getDocs.mockReset().mockResolvedValue(emptyQuery);
  viewerState.uid = null;
  const view = render(<ProfilePage />);
  expect(document.getElementById('profile-content')).toBeNull();
  viewerState.uid = 'U-me';
  view.rerender(<ProfilePage />);
  await waitFor(() => expect(document.getElementById('stub-header')).toBeTruthy());
  cleanup();
});
