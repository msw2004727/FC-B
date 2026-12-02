// 俱樂部小組讀寫層：代號、名稱、建立欄位、貼標只寫有變動的小組（arrayUnion／arrayRemove）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(async () => ({ db: { __db: true } })),
}));

const batchUpdate = vi.fn();
const batchCommit = vi.fn(async () => undefined);

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  setDoc: vi.fn(async () => undefined),
  updateDoc: vi.fn(async () => undefined),
  deleteDoc: vi.fn(async () => undefined),
  writeBatch: vi.fn(() => ({ update: batchUpdate, commit: batchCommit })),
  serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
  arrayUnion: vi.fn((v: string) => ({ __union: v })),
  arrayRemove: vi.fn((v: string) => ({ __remove: v })),
}));

const fs = await import('firebase/firestore');
const {
  createTeamSubgroup,
  deleteTeamSubgroup,
  isSubgroupId,
  loadTeamSubgroups,
  nextFreeSubgroupId,
  normalizeSubgroupName,
  renameTeamSubgroup,
  saveMemberSubgroups,
  SubgroupWriteError,
  subgroupTeamDocId,
} = await import('./subgroups');

const g = (id: string, memberUids: string[] = [], name = id): { id: string; gen: number; name: string; memberUids: string[] } =>
  ({ id, gen: 1, name, memberUids });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('代號與名稱', () => {
  it('只認 sg01～sg20', () => {
    expect(['sg01', 'sg09', 'sg10', 'sg19', 'sg20'].every(isSubgroupId)).toBe(true);
    expect(['sg00', 'sg21', 'sg1', 'sg001', 'SG01', 'groups', ''].some(isSubgroupId)).toBe(false);
  });

  it('取第一個空代號，20 個用完回 null', () => {
    expect(nextFreeSubgroupId([])).toBe('sg01');
    expect(nextFreeSubgroupId(['sg01', 'sg03'])).toBe('sg02');
    const all = Array.from({ length: 20 }, (_, i) => `sg${String(i + 1).padStart(2, '0')}`);
    expect(nextFreeSubgroupId(all)).toBeNull();
  });

  it('名稱去頭尾空白，空白或超過 20 字回 null', () => {
    expect(normalizeSubgroupName('  A 隊 ')).toBe('A 隊');
    expect(normalizeSubgroupName('   ')).toBeNull();
    expect(normalizeSubgroupName('一'.repeat(20))).toBe('一'.repeat(20));
    expect(normalizeSubgroupName('一'.repeat(21))).toBeNull();
  });

  it('路徑用俱樂部文件代號，缺少時用 id', () => {
    expect(subgroupTeamDocId({ _docId: 'doc-1', id: 'legacy' })).toBe('doc-1');
    expect(subgroupTeamDocId({ id: 'tm_1' })).toBe('tm_1');
  });
});

describe('讀取', () => {
  it('依代號排序、略過代號或名稱不合格的文件、gen 轉毫秒', async () => {
    const docs = [
      { id: 'sg02', data: () => ({ name: 'B', memberUids: ['u1', 7], gen: { toMillis: () => 222 } }) },
      { id: 'sg01', data: () => ({ name: ' A ', memberUids: [], gen: { toMillis: () => 111 } }) },
      { id: 'other', data: () => ({ name: 'X' }) },
      { id: 'sg03', data: () => ({ name: '  ' }) },
    ];
    vi.mocked(fs.getDocs).mockResolvedValue({ forEach: (cb: (d: unknown) => void) => docs.forEach(cb) } as never);
    const { groups: list, takenIds } = await loadTeamSubgroups('doc-1');
    expect(vi.mocked(fs.collection).mock.calls[0]?.slice(1)).toEqual(['teams', 'doc-1', 'subgroups']);
    expect(takenIds.sort()).toEqual(['other', 'sg01', 'sg02', 'sg03']);
    expect(list).toEqual([
      { id: 'sg01', gen: 111, name: 'A', memberUids: [] },
      { id: 'sg02', gen: 222, name: 'B', memberUids: ['u1'] },
    ]);
  });

  it('讀取失敗往外拋，不回空陣列', async () => {
    vi.mocked(fs.getDocs).mockRejectedValue(new Error('permission-denied'));
    await expect(loadTeamSubgroups('doc-1')).rejects.toThrow('permission-denied');
  });
});

describe('寫入', () => {
  it('建立：解析失敗被濾掉的既有文件代號也避開，不會撞號', async () => {
    const docs = [
      { id: 'sg01', data: () => ({ name: 'A', memberUids: [], gen: { toMillis: () => 1 } }) },
      { id: 'sg02', data: () => ({ name: '   ' }) },
    ];
    vi.mocked(fs.getDocs).mockResolvedValue({ forEach: (cb: (d: unknown) => void) => docs.forEach(cb) } as never);
    vi.mocked(fs.getDoc).mockResolvedValue({ data: () => ({ name: 'C', memberUids: [], gen: { toMillis: () => 3 } }) } as never);
    const { groups, takenIds } = await loadTeamSubgroups('doc-1');
    expect(groups.map((x) => x.id)).toEqual(['sg01']);
    const created = await createTeamSubgroup('doc-1', 'C', takenIds, 'me');
    expect(created.id).toBe('sg03');
    expect(vi.mocked(fs.setDoc).mock.calls[0]?.[0]).toEqual({ path: 'teams/doc-1/subgroups/sg03' });
  });

  it('建立：第一個空代號、空成員、gen／createdAt／updatedAt 都是伺服器時間，寫完讀回取得 gen', async () => {
    vi.mocked(fs.getDoc).mockResolvedValue({ data: () => ({ name: 'C 隊', memberUids: [], gen: { toMillis: () => 999 } }) } as never);
    const created = await createTeamSubgroup('doc-1', ' C 隊 ', ['sg01', 'sg02'], 'me');
    expect(vi.mocked(fs.setDoc).mock.calls[0]?.[0]).toEqual({ path: 'teams/doc-1/subgroups/sg03' });
    expect(vi.mocked(fs.setDoc).mock.calls[0]?.[1]).toEqual({
      name: 'C 隊',
      memberUids: [],
      gen: { __serverTimestamp: true },
      createdByUid: 'me',
      createdAt: { __serverTimestamp: true },
      updatedAt: { __serverTimestamp: true },
    });
    expect(created).toEqual({ id: 'sg03', gen: 999, name: 'C 隊', memberUids: [] });
  });

  it('建立：20 個已滿或名稱不合格就不寫入', async () => {
    const all = Array.from({ length: 20 }, (_, i) => `sg${String(i + 1).padStart(2, '0')}`);
    await expect(createTeamSubgroup('doc-1', 'X', all, 'me')).rejects.toMatchObject({ code: 'full' });
    await expect(createTeamSubgroup('doc-1', '  ', [], 'me')).rejects.toBeInstanceOf(SubgroupWriteError);
    expect(fs.setDoc).not.toHaveBeenCalled();
  });

  it('改名只動 name／updatedAt；刪除只刪該代號', async () => {
    await renameTeamSubgroup('doc-1', 'sg02', ' 乙隊 ');
    expect(vi.mocked(fs.updateDoc).mock.calls[0]?.[1]).toEqual({ name: '乙隊', updatedAt: { __serverTimestamp: true } });
    await deleteTeamSubgroup('doc-1', 'sg02');
    expect(vi.mocked(fs.deleteDoc).mock.calls[0]?.[0]).toEqual({ path: 'teams/doc-1/subgroups/sg02' });
    await expect(deleteTeamSubgroup('doc-1', 'sg21')).rejects.toThrow();
  });

  it('貼標：只寫有變動的小組，加入用 arrayUnion、移出用 arrayRemove，同一個 batch', async () => {
    const groups = [g('sg01', ['u1']), g('sg02', []), g('sg03', ['u1', 'u2'])];
    const next = await saveMemberSubgroups('doc-1', 'u1', groups, new Set(['sg02', 'sg03']));
    expect(batchUpdate).toHaveBeenCalledTimes(2);
    expect(batchUpdate).toHaveBeenCalledWith({ path: 'teams/doc-1/subgroups/sg01' }, { memberUids: { __remove: 'u1' }, updatedAt: { __serverTimestamp: true } });
    expect(batchUpdate).toHaveBeenCalledWith({ path: 'teams/doc-1/subgroups/sg02' }, { memberUids: { __union: 'u1' }, updatedAt: { __serverTimestamp: true } });
    expect(batchCommit).toHaveBeenCalledTimes(1);
    expect(next.map((x) => x.memberUids)).toEqual([[], ['u1'], ['u1', 'u2']]);
  });

  it('貼標：沒有變動不寫入；加入已滿 200 人的小組被擋', async () => {
    await saveMemberSubgroups('doc-1', 'u1', [g('sg01', ['u1'])], new Set(['sg01']));
    expect(fs.writeBatch).not.toHaveBeenCalled();
    const full = g('sg01', Array.from({ length: 200 }, (_, i) => `m${i}`));
    await expect(saveMemberSubgroups('doc-1', 'u1', [full], new Set(['sg01']))).rejects.toMatchObject({ code: 'member-full' });
    expect(fs.writeBatch).not.toHaveBeenCalled();
  });
});
