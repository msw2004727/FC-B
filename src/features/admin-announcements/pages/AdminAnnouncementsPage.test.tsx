// 系統公告管理頁：權限守門、讀取失敗可重試、切換即儲存並更新分頁快取、儲存失敗退回原值、無寫入權限時開關停用。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ data: undefined as Record<string, unknown> | undefined, readError: null as unknown, writeError: null as unknown }));
const sdk = vi.hoisted(() => ({
  doc: (_db: unknown, c: string, id: string) => ({ path: `${c}/${id}` }),
  getDoc: async () => {
    if (store.readError) {
      const e = store.readError;
      store.readError = null;
      throw e;
    }
    return { exists: () => store.data !== undefined, data: () => store.data };
  },
  setDoc: vi.fn(async (..._args: unknown[]) => {
    if (store.writeError) throw store.writeError;
  }),
  serverTimestamp: () => 'TS',
}));
vi.mock('@/data/firestore-sdk', () => ({ loadFirestoreSdk: async () => sdk }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }), getFirebaseCore: async () => ({ db: {} }) }));
const state = vi.hoisted(() => ({ viewer: null as unknown }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => null }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => vi.fn() }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('@/features/admin-users/data/viewer-ready', () => ({ isViewerPermissionsLoaded: () => true }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => state.viewer }));
vi.mock('@/features/seasonal/seasonal-gate', () => ({ applyXmas: vi.fn(async () => {}), writeSeasonalCache: vi.fn() }));

import { setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { applyXmas, writeSeasonalCache } from '@/features/seasonal/seasonal-gate';
import AdminAnnouncementsPage from './AdminAnnouncementsPage';

const viewer = (role: string, codes: string[]) => ({ uid: `U-${role}`, role, hasPermission: (c: string) => codes.includes(c) });
const toggle = (): HTMLInputElement => screen.getByLabelText('聖誕風格') as HTMLInputElement;

beforeAll(async () => {
  await setLocale('zh-TW');
});
beforeEach(() => {
  store.data = undefined;
  store.readError = null;
  store.writeError = null;
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('AdminAnnouncementsPage', () => {
  it('沒有 admin.announcements.entry 顯示權限不足', () => {
    state.viewer = viewer('admin', []);
    render(<AdminAnnouncementsPage />);
    expect(screen.getByText('權限不足')).toBeTruthy();
  });

  it('讀到開啟；切成關閉＝寫 false、更新快取、收起裝飾、提示已關閉', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { enabled: true };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle().checked).toBe(true));
    fireEvent.click(toggle());
    await waitFor(() => expect(sdk.setDoc).toHaveBeenCalledTimes(1));
    expect(sdk.setDoc.mock.calls[0]?.[1]).toMatchObject({ enabled: false });
    expect(applyXmas).toHaveBeenNthCalledWith(1, true);
    await waitFor(() => expect(applyXmas).toHaveBeenCalledWith(false));
    expect(writeSeasonalCache).toHaveBeenCalledWith(false);
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '聖誕風格已關閉' }));
  });

  it('儲存失敗退回原值並提示', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.writeError = new Error('denied');
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle().checked).toBe(false));
    fireEvent.click(toggle());
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '儲存失敗，請稍後再試' })));
    expect(toggle().checked).toBe(false);
    // 只有進頁讀取時的同步那一次，儲存失敗不寫快取
    expect(writeSeasonalCache).toHaveBeenCalledTimes(1);
    expect(writeSeasonalCache).toHaveBeenCalledWith(false);
  });

  it('進頁讀到的值同步回本分頁快取與裝飾', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { enabled: true };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(applyXmas).toHaveBeenCalledWith(true));
    expect(writeSeasonalCache).toHaveBeenCalledWith(true);
  });

  it('讀取失敗只給重新載入，按了再讀', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.readError = new Error('offline');
    render(<AdminAnnouncementsPage />);
    fireEvent.click(await screen.findByText('重新載入'));
    await waitFor(() => expect(toggle()).toBeTruthy());
  });

  it('有入口但沒有寫入權限時開關停用', async () => {
    state.viewer = viewer('coach', ['admin.announcements.entry']);
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle().disabled).toBe(true));
  });
});
