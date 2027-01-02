// 站台顯示設定頁：權限守門、讀取失敗可重試、開關切換即儲存並更新分頁快取、儲存失敗只退回該開關、無寫入權限時開關停用。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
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
vi.mock('@/features/seasonal/seasonal-gate', () => ({ applySeasonal: vi.fn(async () => {}) }));
vi.mock('@/data/site-display', async (orig) => ({ ...(await orig<typeof import('@/data/site-display')>()), writeSiteDisplayCache: vi.fn() }));

import { setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { applySeasonal } from '@/features/seasonal/seasonal-gate';
import { writeSiteDisplayCache } from '@/data/site-display';
import AdminAnnouncementsPage from './AdminAnnouncementsPage';

const viewer = (role: string, codes: string[]) => ({ uid: `U-${role}`, role, hasPermission: (c: string) => codes.includes(c) });
const OFF = { xmas: false, newYear: false, snow: false, fireworks: false, contactFab: true, pwaFab: true, dailyAppPrompt: false };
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

  it('頁名＝站台顯示設定；開關照文件值，缺欄位＝聖誕關、光球開', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { contactFab: false };
    render(<AdminAnnouncementsPage />);
    expect(screen.getByRole('heading', { name: '站台顯示設定' })).toBeTruthy();
    await waitFor(() => expect(toggle('聖誕').checked).toBe(false));
    expect(toggle('首頁右下光球').checked).toBe(false);
    expect(toggle('首頁左下光球').checked).toBe(true);
  });

  it('聖誕切成關：只寫 xmas、更新快取、收起裝飾、提示已關閉', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { xmas: true };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('聖誕').checked).toBe(true));
    expect(applySeasonal).toHaveBeenNthCalledWith(1, { ...OFF, xmas: true });
    fireEvent.click(toggle('聖誕'));
    await waitFor(() => expect(sdk.setDoc).toHaveBeenCalledTimes(1));
    expect(sdk.setDoc.mock.calls[0]?.[0]).toEqual({ path: 'siteThemes/siteDisplay' });
    expect(sdk.setDoc.mock.calls[0]?.[1]).toEqual({ xmas: false, updatedAt: 'TS', updatedBy: 'U-super_admin' });
    await waitFor(() => expect(applySeasonal).toHaveBeenLastCalledWith(OFF));
    expect(writeSiteDisplayCache).toHaveBeenLastCalledWith(OFF);
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '聖誕已關閉' }));
  });

  it('每日提示預設關，獨立儲存，不變更光球或裝飾', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    render(<AdminAnnouncementsPage />);
    const prompt = await screen.findByLabelText('每日提示下載 App') as HTMLInputElement;
    expect(prompt.checked).toBe(false);
    vi.mocked(applySeasonal).mockClear();
    fireEvent.click(prompt);
    await waitFor(() => expect(writeSiteDisplayCache).toHaveBeenLastCalledWith({ ...OFF, dailyAppPrompt: true }));
    expect(sdk.setDoc.mock.calls[0]?.[1]).toEqual({ dailyAppPrompt: true, updatedAt: 'TS', updatedBy: 'U-super_admin' });
    expect(toggle('首頁左下光球').checked).toBe(true);
    expect(applySeasonal).not.toHaveBeenCalled();
  });

  it('右下光球切成關：只寫 contactFab、不動聖誕裝飾', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('首頁右下光球').checked).toBe(true));
    vi.mocked(applySeasonal).mockClear();
    fireEvent.click(toggle('首頁右下光球'));
    await waitFor(() => expect(sdk.setDoc).toHaveBeenCalledTimes(1));
    expect(sdk.setDoc.mock.calls[0]?.[1]).toEqual({ contactFab: false, updatedAt: 'TS', updatedBy: 'U-super_admin' });
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '首頁右下光球已關閉' })));
    expect(writeSiteDisplayCache).toHaveBeenLastCalledWith({ ...OFF, contactFab: false });
    expect(applySeasonal).not.toHaveBeenCalled();
  });

  it('儲存中開關全部停用，另一個開關的切換不會寫入', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    let release = (): void => undefined;
    store.hold = new Promise<void>((r) => {
      release = r;
    });
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('首頁右下光球').checked).toBe(true));
    fireEvent.click(toggle('首頁右下光球'));
    await waitFor(() => expect(sdk.setDoc).toHaveBeenCalledTimes(1));
    for (const name of ['聖誕', '首頁右下光球', '首頁左下光球']) expect(toggle(name).disabled).toBe(true);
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
    expect(toggle('聖誕').checked).toBe(true);
    expect(toggle('首頁右下光球').checked).toBe(false);
    expect(toggle('首頁左下光球').checked).toBe(true);
    // 只有進頁讀取時的同步那一次
    expect(writeSiteDisplayCache).toHaveBeenCalledTimes(1);
  });

  it('進頁讀到的值同步回本分頁快取與裝飾', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { xmas: true, pwaFab: false };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(applySeasonal).toHaveBeenCalledWith({ ...OFF, xmas: true, pwaFab: false }));
    expect(writeSiteDisplayCache).toHaveBeenCalledWith({ ...OFF, xmas: true, pwaFab: false });
  });

  it('讀取失敗只給重新載入，按了再讀', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.readError = new Error('offline');
    render(<AdminAnnouncementsPage />);
    fireEvent.click(await screen.findByText('重新載入'));
    await waitFor(() => expect(toggle('聖誕')).toBeTruthy());
  });

  it('有入口但沒有寫入權限時開關都停用', async () => {
    state.viewer = viewer('coach', ['admin.announcements.entry']);
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('聖誕').disabled).toBe(true));
    expect(toggle('首頁右下光球').disabled).toBe(true);
    expect(toggle('首頁左下光球').disabled).toBe(true);
    for (const name of ['跨年', '下雪', '煙火', '每日提示下載 App']) expect(toggle(name).disabled).toBe(true);
  });

  it('分成主題、效果、首頁三組；效果預設全關，沒開主題也能切', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    render(<AdminAnnouncementsPage />);
    const effect = await screen.findByRole('group', { name: '效果' });
    expect(within(screen.getByRole('group', { name: '主題' })).getAllByRole('checkbox').map((el) => el.id)).toEqual(['ann-xmas-toggle', 'ann-newyear-toggle']);
    expect(within(effect).getAllByRole('checkbox').map((el) => el.id)).toEqual(['ann-snow-toggle', 'ann-fireworks-toggle']);
    expect(within(screen.getByRole('group', { name: '首頁' })).getAllByRole('checkbox')).toHaveLength(3);
    for (const name of ['下雪', '煙火']) {
      expect(toggle(name).checked).toBe(false);
      expect(toggle(name).disabled).toBe(false);
    }
  });

  it('兩個效果可同時開：各只寫自己，不動主題', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('下雪')).toBeTruthy());
    fireEvent.click(toggle('下雪'));
    await waitFor(() => expect(applySeasonal).toHaveBeenLastCalledWith({ ...OFF, snow: true }));
    await waitFor(() => expect(toggle('煙火').disabled).toBe(false));
    fireEvent.click(toggle('煙火'));
    await waitFor(() => expect(applySeasonal).toHaveBeenLastCalledWith({ ...OFF, snow: true, fireworks: true }));
    expect(sdk.setDoc.mock.calls.map((c) => c[1])).toEqual([
      { snow: true, updatedAt: 'TS', updatedBy: 'U-super_admin' },
      { fireworks: true, updatedAt: 'TS', updatedBy: 'U-super_admin' },
    ]);
  });

  it('開跨年時聖誕同時關掉，效果維持原樣', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { xmas: true, snow: true };
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('聖誕').checked).toBe(true));
    fireEvent.click(toggle('跨年'));
    await waitFor(() => expect(applySeasonal).toHaveBeenLastCalledWith({ ...OFF, newYear: true, snow: true }));
    expect(sdk.setDoc.mock.calls[0]?.[1]).toEqual({ newYear: true, xmas: false, updatedAt: 'TS', updatedBy: 'U-super_admin' });
    expect(toggle('聖誕').checked).toBe(false);
    expect(toggle('跨年').checked).toBe(true);
    expect(toggle('下雪').checked).toBe(true);
  });

  it('開跨年儲存失敗：兩個主題都退回原本', async () => {
    state.viewer = viewer('super_admin', ['admin.announcements.entry']);
    store.data = { xmas: true };
    store.writeError = new Error('denied');
    render(<AdminAnnouncementsPage />);
    await waitFor(() => expect(toggle('聖誕').checked).toBe(true));
    fireEvent.click(toggle('跨年'));
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '儲存失敗，請稍後再試' })));
    expect(toggle('聖誕').checked).toBe(true);
    expect(toggle('跨年').checked).toBe(false);
    expect(applySeasonal).toHaveBeenCalledTimes(1);
  });
});
