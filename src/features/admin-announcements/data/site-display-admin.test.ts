// 站台顯示設定資料層：權限與 Rules 一致（admin／super_admin 或 admin.themes.entry）、一次只寫一個開關（merge）、讀取失敗丟錯。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canEditSiteDisplay,
  canEnterSiteDisplay,
  loadSiteDisplay,
  saveSiteDisplayField,
  SiteDisplayWriteError,
} from './site-display-admin';

const store = { data: undefined as Record<string, unknown> | undefined, readError: null as unknown };
const sdk = {
  doc: vi.fn((_db: unknown, c: string, id: string) => ({ path: `${c}/${id}` })),
  getDoc: vi.fn(async () => {
    if (store.readError) throw store.readError;
    return { exists: () => store.data !== undefined, data: () => store.data };
  }),
  setDoc: vi.fn(async () => {}),
  serverTimestamp: vi.fn(() => 'TS'),
};
const deps = { getFirebase: async () => ({ db: {} as never }), loadSdk: async () => sdk as never };
const actor = (role: string, codes: string[] = ['admin.announcements.entry'], uid: string | null = 'U1') => ({
  uid,
  role,
  hasPermission: (c: string) => codes.includes(c),
});

beforeEach(() => {
  store.data = undefined;
  store.readError = null;
  vi.clearAllMocks();
});

const OFF = { xmas: false, newYear: false, snow: false, fireworks: false, contactFab: true, pwaFab: true, dailyAppPrompt: false };

describe('權限', () => {
  it('入口只看 admin.announcements.entry 且要有 uid', () => {
    expect(canEnterSiteDisplay(actor('super_admin'))).toBe(true);
    expect(canEnterSiteDisplay(actor('super_admin', []))).toBe(false);
    expect(canEnterSiteDisplay(actor('super_admin', ['admin.announcements.entry'], null))).toBe(false);
  });
  it('切換＝Rules：admin／super_admin，或另有 admin.themes.entry', () => {
    expect(canEditSiteDisplay(actor('super_admin'))).toBe(true);
    expect(canEditSiteDisplay(actor('admin'))).toBe(true);
    expect(canEditSiteDisplay(actor('coach'))).toBe(false);
    expect(canEditSiteDisplay(actor('coach', ['admin.announcements.entry', 'admin.themes.entry']))).toBe(true);
    expect(canEditSiteDisplay(actor('admin', ['admin.themes.entry']))).toBe(false);
  });
});

describe('loadSiteDisplay', () => {
  it('讀 siteThemes/siteDisplay；缺文件＝主題與效果關、光球開；非 boolean 用預設', async () => {
    expect(await loadSiteDisplay(deps)).toEqual(OFF);
    expect(sdk.doc).toHaveBeenCalledWith({}, 'siteThemes', 'siteDisplay');
    store.data = { xmas: 'yes', snow: 1, contactFab: 0 };
    expect(await loadSiteDisplay(deps)).toEqual(OFF);
    store.data = { xmas: true, contactFab: false, pwaFab: false };
    expect(await loadSiteDisplay(deps)).toEqual({ ...OFF, xmas: true, contactFab: false, pwaFab: false });
    store.data = { newYear: true, snow: true, fireworks: true };
    expect(await loadSiteDisplay(deps)).toEqual({ ...OFF, newYear: true, snow: true, fireworks: true });
  });
  it('讀取失敗丟錯（不可當成預設值）', async () => {
    store.readError = new Error('offline');
    await expect(loadSiteDisplay(deps)).rejects.toThrow('offline');
  });
});

describe('saveSiteDisplayField', () => {
  it.each(['xmas', 'newYear', 'snow', 'fireworks', 'contactFab', 'pwaFab', 'dailyAppPrompt'] as const)('%s 切成關：只寫該欄位＋updatedAt／updatedBy，merge', async (field) => {
    await saveSiteDisplayField(field, false, actor('super_admin'), deps);
    expect(sdk.setDoc).toHaveBeenCalledWith(
      { path: 'siteThemes/siteDisplay' },
      { [field]: false, updatedAt: 'TS', updatedBy: 'U1' },
      { merge: true },
    );
  });
  it.each([['newYear', 'xmas'], ['xmas', 'newYear']] as const)('開 %s 主題：同一次寫入把 %s 關掉', async (on, off) => {
    await saveSiteDisplayField(on, true, actor('super_admin'), deps);
    expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    expect(sdk.setDoc).toHaveBeenCalledWith({ path: 'siteThemes/siteDisplay' }, { [on]: true, [off]: false, updatedAt: 'TS', updatedBy: 'U1' }, { merge: true });
  });
  it('沒有寫入權限時不呼叫 setDoc', async () => {
    await expect(saveSiteDisplayField('xmas', true, actor('coach'), deps)).rejects.toBeInstanceOf(SiteDisplayWriteError);
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });
  it('值不是 boolean、欄位不在清單：擋下', async () => {
    await expect(saveSiteDisplayField('xmas', '1' as never, actor('super_admin'), deps)).rejects.toMatchObject({ code: 'invalid-payload' });
    await expect(saveSiteDisplayField('enabled' as never, true, actor('super_admin'), deps)).rejects.toMatchObject({ code: 'invalid-payload' });
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });
});
