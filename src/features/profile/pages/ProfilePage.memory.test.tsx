import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 2026-12-03 站長：「為什麼每次點我的時，都會加載一下」。
// 本組鎖「同一次使用再進『我的』」：記憶體先畫、不轉圈；換帳號／登出清空；編輯後的新值；出席統計 60 秒 TTL；首次登入提示只看伺服器值。

const profileModel = vi.hoisted(() => ({
  loadOwnUserProfile: vi.fn(),
  loadOwnUserProfileFromCache: vi.fn(),
}));
const relatedActivities = vi.hoisted(() => ({
  loadRelatedActivities: vi.fn(),
  loadRelatedActivitiesFromCache: vi.fn(),
}));
const summarySpy = vi.hoisted(() => vi.fn());
const viewerState = vi.hoisted(() => ({ uid: 'U-me' }));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})),
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
}));
vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(async () => ({ db: {} })),
}));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: vi.fn(), query: {} }),
}));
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
vi.mock('../data/profile-model', () => ({
  loadOwnUserProfile: profileModel.loadOwnUserProfile,
  loadOwnUserProfileFromCache: profileModel.loadOwnUserProfileFromCache,
}));
vi.mock('../data/related-activities', () => ({
  loadRelatedActivities: relatedActivities.loadRelatedActivities,
  loadRelatedActivitiesFromCache: relatedActivities.loadRelatedActivitiesFromCache,
}));
vi.mock('../data/attendance-summary', () => ({
  loadUserAttendanceSummary: summarySpy,
}));
vi.mock('../components/legacy/LegacyProfileHeader', () => ({
  LegacyProfileTopSection: ({ profile }: { profile: { name?: string } | null }) => (
    <div id="stub-profile-name">{profile?.name ?? ''}</div>
  ),
}));
// 資料卡替身：顯示 name，按鈕模擬「寫入成功」交回 patch。
vi.mock('../components/legacy/LegacyProfileCards', () => ({
  LegacyProfileInfoCard: ({
    profile,
    onSaved,
  }: {
    profile: { name?: string };
    onSaved: (patch: Record<string, unknown>) => void;
  }) => (
    <div id="stub-info-card-name">
      {profile?.name ?? ''}
      <button type="button" id="stub-save" onClick={() => onSaved({ name: '改後名' })} />
    </div>
  ),
}));
vi.mock('../ui/editors', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ui/editors')>();
  return {
    ...actual,
    FirstLoginEditor: ({ onClose }: { onClose: () => void }) => (
      <div id="stub-first-login">
        <button type="button" id="stub-first-close" onClick={onClose} />
      </div>
    ),
  };
});
vi.mock('../components/legacy/LegacyIdentityCard', () => ({ LegacyIdentityCard: () => null }));
vi.mock('../components/legacy/LegacyLineNotifyCard', () => ({ LegacyLineNotifyCard: () => null }));
vi.mock('../components/legacy/LegacyFavoritesCard', () => ({ LegacyFavoritesCard: () => null }));
vi.mock('../components/legacy/LegacyCompanionsCard', () => ({ LegacyCompanionsCard: () => null }));
vi.mock('../components/legacy/LegacyApplicationsCard', () => ({
  LegacyApplicationsCard: () => null,
  useMyTeamApplications: () => null,
}));
vi.mock('../components/legacy/LegacyActivityRecordsCard', () => ({
  LegacyActivityRecordsCard: () => null,
}));

import { emit } from '@/core/events';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import { clearOwnProfileMemory, OWN_SUMMARY_TTL_MS } from '../data/own-profile-memory';
import ProfilePage from './ProfilePage';

interface FakeProfile {
  uid: string;
  name: string;
  displayName: string;
  gender?: string;
  birthday?: string;
  region?: string;
}

// 預設是填完首次登入三欄的資料，免得首次登入提示干擾。
function profileOf(name: string, uid = 'U-me', complete = true): FakeProfile {
  return complete
    ? { uid, name, displayName: name, gender: 'male', birthday: '2000-01-01', region: '台北市' }
    : { uid, name, displayName: name };
}

function summaryOf(): unknown {
  return {
    uid: 'U-me',
    exists: true,
    sourceVersion: 1,
    expectedCount: 0,
    attendedCount: 0,
    completedCount: 0,
    attendRate: 0,
    updatedAt: new Date(0),
  };
}

function relatedOf(registered: number): unknown {
  return {
    registered: Array.from({ length: registered }, (_, i) => ({ id: `e${i}` })),
    hosted: [],
  };
}

const never = (): Promise<never> => new Promise<never>(() => {});
const nameNode = (): string | null => document.getElementById('stub-profile-name')?.textContent ?? null;
const spinner = (): Element | null => document.querySelector('.ui-page-spinner');
const quickLabel = (key: string): string | null =>
  document.getElementById(`profile-quick-btn-${key}`)?.getAttribute('aria-label') ?? null;

async function firstVisit(name = '甲'): Promise<void> {
  profileModel.loadOwnUserProfile.mockResolvedValue(profileOf(name) as never);
  render(<ProfilePage />);
  await waitFor(() => expect(nameNode()).toBe(name));
  await waitFor(() => expect(quickLabel('reg')).toBe('我的報名，2 筆'));
  await settle();
  cleanup();
}

/** 讓畫面後的 effect（寫記憶體）跑完：真實使用時切頁不會快到同一個 frame。 */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve: (v: T) => void = () => {};
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('ProfilePage 同一次使用的記憶體快取', () => {
  beforeEach(async () => {
    _setDictLoaderForTest(null);
    localStorage.clear();
    await setLocale('zh-TW');
    clearOwnProfileMemory();
    profileModel.loadOwnUserProfile.mockReset();
    profileModel.loadOwnUserProfileFromCache.mockReset();
    relatedActivities.loadRelatedActivities.mockReset();
    relatedActivities.loadRelatedActivitiesFromCache.mockReset();
    summarySpy.mockReset();
    profileModel.loadOwnUserProfileFromCache.mockResolvedValue(null as never);
    relatedActivities.loadRelatedActivities.mockResolvedValue(relatedOf(2) as never);
    relatedActivities.loadRelatedActivitiesFromCache.mockResolvedValue(null as never);
    summarySpy.mockResolvedValue(summaryOf() as never);
    viewerState.uid = 'U-me';
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('第一次進來沒有記憶體：照舊轉圈', () => {
    profileModel.loadOwnUserProfile.mockReturnValue(never() as never);
    render(<ProfilePage />);
    expect(spinner()).not.toBeNull();
    expect(nameNode()).toBeNull();
  });

  it('再進來：第一畫就是上次的個人資料與報名數，不轉圈；背景仍讀伺服器並換新', async () => {
    await firstVisit('甲');
    expect(profileModel.loadOwnUserProfileFromCache).toHaveBeenCalledTimes(1);

    let resolveServer: (v: unknown) => void = () => {};
    profileModel.loadOwnUserProfile.mockReturnValue(new Promise((r) => { resolveServer = r; }) as never);
    relatedActivities.loadRelatedActivities.mockReturnValue(never() as never);
    render(<ProfilePage />);

    // 同步第一畫：沒有轉圈，直接是記憶體值。
    expect(spinner()).toBeNull();
    expect(nameNode()).toBe('甲');
    expect(quickLabel('reg')).toBe('我的報名，2 筆');
    // 個人資料與相關活動仍背景讀伺服器；記憶體有值就不讀本機持久化快取。
    await waitFor(() => expect(profileModel.loadOwnUserProfile).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(relatedActivities.loadRelatedActivities).toHaveBeenCalledTimes(2));
    expect(profileModel.loadOwnUserProfileFromCache).toHaveBeenCalledTimes(1);
    expect(relatedActivities.loadRelatedActivitiesFromCache).toHaveBeenCalledTimes(0);

    await act(async () => {
      resolveServer(profileOf('乙'));
      await Promise.resolve();
    });
    await waitFor(() => expect(nameNode()).toBe('乙'));
  });

  it('換帳號：新帳號不顯示前一人的資料（沒收到事件也一樣）', async () => {
    await firstVisit('甲');
    viewerState.uid = 'U-other';
    profileModel.loadOwnUserProfile.mockReturnValue(never() as never);
    render(<ProfilePage />);
    expect(spinner()).not.toBeNull();
    expect(nameNode()).toBeNull();
  });

  it('換帳號事件（QA 切換）後清空：切回原帳號也要重新轉圈', async () => {
    await firstVisit('甲');
    emit('auth:changed', { uid: 'U-other' });
    profileModel.loadOwnUserProfile.mockReturnValue(never() as never);
    render(<ProfilePage />);
    expect(spinner()).not.toBeNull();
    expect(nameNode()).toBeNull();
  });

  it('登出後清空', async () => {
    await firstVisit('甲');
    emit('auth:changed', { uid: null });
    profileModel.loadOwnUserProfile.mockReturnValue(never() as never);
    render(<ProfilePage />);
    expect(spinner()).not.toBeNull();
    expect(nameNode()).toBeNull();
  });

  it('競態：U1 的請求晚到（已切到 U2 並寫入記憶體）不清掉 U2、不搶回擁有者', async () => {
    const u1Profile = deferred<unknown>();
    const u1Related = deferred<unknown>();
    const u1Summary = deferred<unknown>();
    profileModel.loadOwnUserProfile.mockImplementation((uid: string) =>
      (uid === 'U-me' ? u1Profile.promise : Promise.resolve(profileOf('乙', 'U-other'))) as never);
    relatedActivities.loadRelatedActivities.mockImplementation((uid: string) =>
      (uid === 'U-me' ? u1Related.promise : Promise.resolve(relatedOf(3))) as never);
    summarySpy.mockImplementation((uid: string) =>
      (uid === 'U-me' ? u1Summary.promise : Promise.resolve(summaryOf())) as never);

    const { rerender } = render(<ProfilePage />);
    expect(spinner()).not.toBeNull();

    // 切到 U2：auth:changed 先到、viewer 換人，U2 成功寫入記憶體。
    emit('auth:changed', { uid: 'U-other' });
    viewerState.uid = 'U-other';
    rerender(<ProfilePage />);
    await waitFor(() => expect(nameNode()).toBe('乙'));
    await waitFor(() => expect(quickLabel('reg')).toBe('我的報名，3 筆'));
    await settle();

    // U1 的三個請求才回來。
    await act(async () => {
      u1Profile.resolve(profileOf('甲'));
      u1Related.resolve(relatedOf(2));
      u1Summary.resolve(summaryOf());
      await Promise.resolve();
    });
    await settle();
    // U2 畫面不受影響、沒有多轉圈。
    expect(nameNode()).toBe('乙');
    expect(spinner()).toBeNull();
    cleanup();

    // U2 的記憶體還在（擁有者仍是 U2）：再進來第一畫就是 U2 的資料。
    profileModel.loadOwnUserProfile.mockReturnValue(never() as never);
    relatedActivities.loadRelatedActivities.mockReturnValue(never() as never);
    render(<ProfilePage />);
    expect(spinner()).toBeNull();
    expect(nameNode()).toBe('乙');
    expect(quickLabel('reg')).toBe('我的報名，3 筆');
  });

  it('競態：登出後舊請求才回來，不取得擁有者、不寫入', async () => {
    const late = deferred<unknown>();
    const lateRelated = deferred<unknown>();
    const lateSummary = deferred<unknown>();
    profileModel.loadOwnUserProfile.mockReturnValue(late.promise as never);
    relatedActivities.loadRelatedActivities.mockReturnValue(lateRelated.promise as never);
    summarySpy.mockReturnValue(lateSummary.promise as never);
    render(<ProfilePage />);
    expect(spinner()).not.toBeNull();

    emit('auth:changed', { uid: null });
    cleanup();
    await act(async () => {
      late.resolve(profileOf('甲'));
      lateRelated.resolve(relatedOf(2));
      lateSummary.resolve(summaryOf());
      await Promise.resolve();
    });
    await settle();

    // 同一人再登入：記憶體是空的（晚到的值沒寫進去），照常轉圈、出席統計重讀。
    emit('auth:changed', { uid: 'U-me' });
    profileModel.loadOwnUserProfile.mockReturnValue(never() as never);
    relatedActivities.loadRelatedActivities.mockReturnValue(never() as never);
    render(<ProfilePage />);
    expect(spinner()).not.toBeNull();
    expect(nameNode()).toBeNull();
    await waitFor(() => expect(summarySpy).toHaveBeenCalledTimes(2));
  });

  it('同一帳號的 auth:changed（例如重新整理 token）不清記憶體', async () => {
    await firstVisit('甲');
    emit('auth:changed', { uid: 'U-me' });
    profileModel.loadOwnUserProfile.mockReturnValue(never() as never);
    render(<ProfilePage />);
    expect(nameNode()).toBe('甲');
  });

  it('編輯寫入成功後再進來：第一畫就是新值', async () => {
    profileModel.loadOwnUserProfile.mockResolvedValue(profileOf('甲') as never);
    render(<ProfilePage />);
    await waitFor(() => expect(nameNode()).toBe('甲'));
    await act(async () => {
      fireEvent.click(document.getElementById('profile-quick-btn-info') as HTMLButtonElement);
    });
    await waitFor(() => expect(document.getElementById('stub-save')).not.toBeNull());
    await act(async () => {
      fireEvent.click(document.getElementById('stub-save') as HTMLButtonElement);
    });
    await waitFor(() => expect(nameNode()).toBe('改後名'));
    cleanup();

    profileModel.loadOwnUserProfile.mockReturnValue(never() as never);
    render(<ProfilePage />);
    expect(spinner()).toBeNull();
    expect(nameNode()).toBe('改後名');
  });

  it('出席統計：60 秒內再進來不重讀，超過才重讀', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    await firstVisit('甲');
    expect(summarySpy).toHaveBeenCalledTimes(1);

    now += OWN_SUMMARY_TTL_MS - 1;
    profileModel.loadOwnUserProfile.mockResolvedValue(profileOf('甲') as never);
    render(<ProfilePage />);
    await waitFor(() => expect(profileModel.loadOwnUserProfile).toHaveBeenCalledTimes(2));
    expect(summarySpy).toHaveBeenCalledTimes(1);
    cleanup();

    now += OWN_SUMMARY_TTL_MS + 1;
    render(<ProfilePage />);
    await waitFor(() => expect(summarySpy).toHaveBeenCalledTimes(2));
  });

  it('首次登入提示：記憶體值缺欄位也不跳，等伺服器值決定', async () => {
    // 第一次：伺服器值缺欄位 → 跳提示；使用者關掉。
    profileModel.loadOwnUserProfile.mockResolvedValue(profileOf('甲', 'U-me', false) as never);
    render(<ProfilePage />);
    await waitFor(() => expect(document.getElementById('stub-first-login')).not.toBeNull());
    await act(async () => {
      fireEvent.click(document.getElementById('stub-first-close') as HTMLButtonElement);
    });
    expect(document.getElementById('stub-first-login')).toBeNull();
    cleanup();

    // 再進來：記憶體值仍缺欄位，但伺服器值還沒到 → 不跳。
    let resolveServer: (v: unknown) => void = () => {};
    profileModel.loadOwnUserProfile.mockReturnValue(new Promise((r) => { resolveServer = r; }) as never);
    render(<ProfilePage />);
    expect(nameNode()).toBe('甲');
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.getElementById('stub-first-login')).toBeNull();

    // 伺服器值已補齊（例如在別處填過）→ 仍不跳。
    await act(async () => {
      resolveServer(profileOf('甲'));
      await Promise.resolve();
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.getElementById('stub-first-login')).toBeNull();
  });
});
