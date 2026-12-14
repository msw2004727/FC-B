// 站台顯示設定頁：權限守門、讀取失敗可重試、三個開關切換即儲存並更新分頁快取、儲存失敗只退回該開關、無寫入權限時開關停用。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ data: undefined as Record<string, unknown> | undefined, readError: null as unknown, writeError: null as unknown, hold: null as Promise<void> | null }));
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
    if (store.hold) await store.hold;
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
vi.mock('@/features/seasonal/seasonal-gate', () => ({ applyXmas: vi.fn(async () => {}) }));
vi.mock('@/data/site-display', async (orig) => ({ ...(await orig<typeof import('@/data/site-display')>()), writeSiteDisplayCache: vi.fn() }));

import { setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { applyXmas } from '@/features/seasonal/seasonal-gate';
import { writeSiteDisplayCache } from '@/data/site-display';
import AdminAnnouncementsPage from './AdminAnnouncementsPage';

const viewer = (role: string, codes: string[]) => ({ uid: `U-${role}`, role, hasPermission: (c: string) => codes.includes(c) });
const toggle = (label: string): HTMLInputElement => screen.getByLabelText(label) as HTMLInputElement;

beforeAll(async () => {
  await setLocale('zh-TW');
});
beforeEach(() => {
  store.data = undefined;
  store.readError = null;
  store.writeError = null;
  store.hold = null;
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('AdminAnnouncementsPage（站台顯示設定）', () => {
  it('沒有 admin.announcements.entry 顯示權限不足', () => {
    state.viewer = viewer('admin', []);
    render(<AdminAnnouncementsPage />);
    expect(screen.getByText('權限不足')).toBeTruthy();
  });

  it('頁名＝站台顯示設定；三個開關照文件值，缺欄位＝聖誕關、光球開', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { contactFab: false };
    render(<AdminAnnouncementsPage />);
    expect(screen.getByRole('heading', { name: '站台顯示設定' })).toBeTruthy();
    await waitFor(() => expect(toggle('聖誕風格').checked).toBe(false));
    expect(toggle('首頁右下光球').checked).toBe(false);
    expect(toggle('首頁左下光球').checked).toBe(true);
  });

  it('聖誕切成關：只寫 xmas、更新快取、收起裝飾、提示已關閉', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { xmas: true };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('聖誕風格').checked).toBe(true));
    expect(applyXmas).toHaveBeenNthCalledWith(1, true, true);
    fireEvent.click(toggle('聖誕風格'));
    await waitFor(() => expect(sdk.setDoc).toHaveBeenCalledTimes(1));
    expect(sdk.setDoc.mock.calls[0]?.[0]).toEqual({ path: 'siteThemes/siteDisplay' });
    expect(sdk.setDoc.mock.calls[0]?.[1]).toEqual({ xmas: false, updatedAt: 'TS', updatedBy: 'U-super_admin' });
    await waitFor(() => expect(applyXmas).toHaveBeenLastCalledWith(false, true));
    expect(writeSiteDisplayCache).toHaveBeenLastCalledWith({ xmas: false, xmasSnow: true, contactFab: true, pwaFab: true });
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '聖誕風格已關閉' }));
  });

  it('右下光球切成關：只寫 contactFab、不動聖誕裝飾', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('首頁右下光球').checked).toBe(true));
    vi.mocked(applyXmas).mockClear();
    fireEvent.click(toggle('首頁右下光球'));
    await waitFor(() => expect(sdk.setDoc).toHaveBeenCalledTimes(1));
    expect(sdk.setDoc.mock.calls[0]?.[1]).toEqual({ contactFab: false, updatedAt: 'TS', updatedBy: 'U-super_admin' });
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '首頁右下光球已關閉' })));
    expect(writeSiteDisplayCache).toHaveBeenLastCalledWith({ xmas: false, xmasSnow: true, contactFab: false, pwaFab: true });
    expect(applyXmas).not.toHaveBeenCalled();
  });

  it('儲存中三個開關全部停用，另一個開關的切換不會寫入', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    let release = (): void => undefined;
    store.hold = new Promise<void>((r) => {
      release = r;
    });
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('首頁右下光球').checked).toBe(true));
    fireEvent.click(toggle('首頁右下光球'));
    await waitFor(() => expect(sdk.setDoc).toHaveBeenCalledTimes(1));
    for (const name of ['聖誕風格', '首頁右下光球', '首頁左下光球']) expect(toggle(name).disabled).toBe(true);
    fireEvent.click(toggle('首頁左下光球'));
    expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    expect(toggle('首頁左下光球').checked).toBe(true);
    release();
    store.hold = null;
    await waitFor(() => expect(toggle('首頁左下光球').disabled).toBe(false));
    expect(sdk.setDoc).toHaveBeenCalledTimes(1);
  });

  it('儲存失敗只退回該開關並提示，不寫快取', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.writeError = new Error('denied');
    store.data = { xmas: true, contactFab: false };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('首頁左下光球').checked).toBe(true));
    fireEvent.click(toggle('首頁左下光球'));
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '儲存失敗，請稍後再試' })));
    expect(toggle('聖誕風格').checked).toBe(true);
    expect(toggle('首頁右下光球').checked).toBe(false);
    expect(toggle('首頁左下光球').checked).toBe(true);
    // 只有進頁讀取時的同步那一次
    expect(writeSiteDisplayCache).toHaveBeenCalledTimes(1);
  });

  it('進頁讀到的值同步回本分頁快取與裝飾', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { xmas: true, pwaFab: false };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(applyXmas).toHaveBeenCalledWith(true, true));
    expect(writeSiteDisplayCache).toHaveBeenCalledWith({ xmas: true, xmasSnow: true, contactFab: true, pwaFab: false });
  });

  it('讀取失敗只給重新載入，按了再讀', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.readError = new Error('offline');
    render(<AdminAnnouncementsPage />);
    fireEvent.click(await screen.findByText('重新載入'));
    await waitFor(() => expect(toggle('聖誕風格')).toBeTruthy());
  });

  it('有入口但沒有寫入權限時三個開關都停用', async () => {
    state.viewer = viewer('coach', ['admin.announcements.entry']);
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('聖誕風格').disabled).toBe(true));
    expect(toggle('首頁右下光球').disabled).toBe(true);
    expect(toggle('首頁左下光球').disabled).toBe(true);
    expect(toggle('下雪效果').disabled).toBe(true);
  });

  it('下雪效果（聖誕子開關，站長 12-13）：缺欄位＝開；切成關只寫 xmasSnow、裝飾換成不下雪', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { xmas: true };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('下雪效果').checked).toBe(true));
    expect(toggle('下雪效果').disabled).toBe(false);
    fireEvent.click(toggle('下雪效果'));
    await waitFor(() => expect(sdk.setDoc).toHaveBeenCalledTimes(1));
    expect(sdk.setDoc.mock.calls[0]?.[1]).toEqual({ xmasSnow: false, updatedAt: 'TS', updatedBy: 'U-super_admin' });
    await waitFor(() => expect(applyXmas).toHaveBeenLastCalledWith(true, false));
    expect(writeSiteDisplayCache).toHaveBeenLastCalledWith({ xmas: true, xmasSnow: false, contactFab: true, pwaFab: true });
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '下雪效果已關閉' }));
  });

  it('聖誕風格關閉時下雪效果停用、保留原值，點了不寫入', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { xmas: false, xmasSnow: false };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('下雪效果').disabled).toBe(true));
    expect(toggle('下雪效果').checked).toBe(false);
    fireEvent.click(toggle('下雪效果'));
    expect(sdk.setDoc).not.toHaveBeenCalled();
    fireEvent.click(toggle('聖誕風格'));
    await waitFor(() => expect(toggle('下雪效果').disabled).toBe(false));
    expect(toggle('下雪效果').checked).toBe(false);
    await waitFor(() => expect(applyXmas).toHaveBeenLastCalledWith(true, false));
  });
});
