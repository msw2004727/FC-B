// 聖誕風格開關資料層：權限與 Rules 一致（admin／super_admin 或 admin.themes.entry）、只寫三個欄位（merge）、讀取失敗丟錯。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canEnterAnnouncements, canToggleXmas, loadXmasEnabled, saveXmasEnabled, SeasonalWriteError } from './seasonal-toggle';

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

describe('權限', () => {
  it('入口只看 admin.announcements.entry 且要有 uid', () => {
    expect(canEnterAnnouncements(actor('super_admin'))).toBe(true);
    expect(canEnterAnnouncements(actor('super_admin', []))).toBe(false);
    expect(canEnterAnnouncements(actor('super_admin', ['admin.announcements.entry'], null))).toBe(false);
  });
  it('切換＝Rules：admin／super_admin，或另有 admin.themes.entry', () => {
    expect(canToggleXmas(actor('super_admin'))).toBe(true);
    expect(canToggleXmas(actor('admin'))).toBe(true);
    expect(canToggleXmas(actor('coach'))).toBe(false);
    expect(canToggleXmas(actor('coach', ['admin.announcements.entry', 'admin.themes.entry']))).toBe(true);
    expect(canToggleXmas(actor('admin', ['admin.themes.entry']))).toBe(false);
  });
});

describe('loadXmasEnabled', () => {
  it('讀 siteThemes/xmasSeason；只有 enabled === true 才算開', async () => {
    expect(await loadXmasEnabled(deps)).toBe(false);
    expect(sdk.doc).toHaveBeenCalledWith({}, 'siteThemes', 'xmasSeason');
    store.data = { enabled: 'yes' };
    expect(await loadXmasEnabled(deps)).toBe(false);
    store.data = { enabled: true };
    expect(await loadXmasEnabled(deps)).toBe(true);
  });
  it('讀取失敗丟錯（不可當成關）', async () => {
    store.readError = new Error('offline');
    await expect(loadXmasEnabled(deps)).rejects.toThrow('offline');
  });
});

describe('saveXmasEnabled', () => {
  it('只寫 enabled／updatedAt／updatedBy，merge', async () => {
    await saveXmasEnabled(true, actor('super_admin'), deps);
    expect(sdk.setDoc).toHaveBeenCalledWith(
      { path: 'siteThemes/xmasSeason' },
      { enabled: true, updatedAt: 'TS', updatedBy: 'U1' },
      { merge: true },
    );
  });
  it('沒有寫入權限時不呼叫 setDoc', async () => {
    await expect(saveXmasEnabled(true, actor('coach'), deps)).rejects.toBeInstanceOf(SeasonalWriteError);
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });
  it('值不是 boolean 擋下', async () => {
    await expect(saveXmasEnabled('1' as never, actor('super_admin'), deps)).rejects.toMatchObject({ code: 'invalid-payload' });
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });
});
