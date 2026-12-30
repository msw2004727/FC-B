const { mockGetDoc } = vi.hoisted(() => ({ mockGetDoc: vi.fn() }));

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/data/firebase', () => ({
  getFirebase: () => Promise.resolve({ db: {} }),
}));

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, collection: string, id: string) => ({ collection, id }),
  getDoc: mockGetDoc,
}));

import matrix from './signup-profile-matrix.fixture.json';
import { missingSignupProfile, type SignupGateData } from './signup-gate';
import { loadSignupProfile } from './signup-profile';

describe('loadSignupProfile', () => {
  beforeEach(() => {
    mockGetDoc.mockReset();
  });

  it('文件不存在回空值物件', async () => {
    mockGetDoc.mockResolvedValue({ exists: () => false, data: () => ({}) });
    expect(await loadSignupProfile('u1')).toEqual({
      gender: '', birthday: '', exp: 0, lineNotifyBound: false,
    });
  });

  it('讀 gender / birthday / exp / lineNotifyBound', async () => {
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({
        gender: '男',
        birthday: '1990/01/01',
        exp: 120,
        lineNotify: { bound: true },
      }),
    });
    expect(await loadSignupProfile('u1')).toEqual({
      gender: '男',
      birthday: '1990/01/01',
      exp: 120,
      lineNotifyBound: true,
      gate: { gender: '男', birthday: '1990/01/01' },
    });
  });

  it('非字串／非數字一律正規化為空值', async () => {
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ gender: 123, birthday: null, exp: 'abc', lineNotify: 'bad' }),
    });
    expect(await loadSignupProfile('u1')).toEqual({
      gender: '', birthday: '', exp: 0, lineNotifyBound: false, gate: { gender: 123, birthday: null },
    });
  });

  it('lineNotify 缺 bound 或非物件視為 false', async () => {
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ gender: '女', lineNotify: { bound: 'yes' } }),
    });
    expect((await loadSignupProfile('u1')).lineNotifyBound).toBe(false);
  });

  it('讀取失敗 reject（呼叫端視為 profile=null）', async () => {
    mockGetDoc.mockRejectedValue(new Error('permission-denied'));
    await expect(loadSignupProfile('u1')).rejects.toThrow('permission-denied');
  });
});

// signup-profile-matrix.fixture.json 與後端 repo 的矩陣逐字相同；預期值依規則手寫。改規則時兩邊一起換。
type Row = { user: string; self: Record<string, string[]>; companionOnly: string[] };
type Edge = { name: string; userData: SignupGateData | null; event: object | null; includesSelf: boolean; missing: string[] };
const users = matrix.users as Record<string, SignupGateData>;
const events = matrix.events as Record<string, object>;

describe('報名資料門檻：前後端共用矩陣', () => {
  it('矩陣完整：16 種會員 × 4 種活動', () => {
    expect((matrix.table as Row[]).map((row) => row.user).sort()).toEqual(Object.keys(users).sort());
    expect(Object.keys(users)).toHaveLength(16);
    expect(Object.keys(events)).toHaveLength(4);
    expect(matrix.edgeCases.length).toBeGreaterThanOrEqual(20);
  });

  it.each(matrix.table as Row[])('$user', ({ user, self, companionOnly }) => {
    for (const [name, event] of Object.entries(events)) {
      expect([name, missingSignupProfile(users[user], event)]).toEqual([name, self[name]]);
      expect([name, missingSignupProfile(users[user], event, false)]).toEqual([name, companionOnly]);
    }
  });

  it.each(matrix.edgeCases as Edge[])('$name', ({ userData, event, includesSelf, missing }) => {
    expect(missingSignupProfile(userData, event, includesSelf)).toEqual(missing);
  });

  it('沒帶活動只看基本門檻；文件不存在不擋（伺服器也不擋）', async () => {
    expect(missingSignupProfile({})).toEqual(['base']);
    mockGetDoc.mockResolvedValue({ exists: () => false, data: () => ({}) });
    expect((await loadSignupProfile('u1')).gate).toBeUndefined();
  });
});
