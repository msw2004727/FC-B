// 第二期：clubCompStats 讀取（一頁一次 getDoc；墓碑視同不存在）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fs = vi.hoisted(() => ({
  doc: vi.fn((_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` })),
  getDoc: vi.fn(),
}));
vi.mock('firebase/firestore', () => fs);
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn(async () => ({ db: {} })) }));

const { loadClubCompStats } = await import('./club-comp-stats');

const snap = (data: unknown) => ({ exists: () => data !== undefined, data: () => data });

beforeEach(() => {
  fs.doc.mockClear();
  fs.getDoc.mockReset();
});

describe('loadClubCompStats', () => {
  it('讀 clubCompStats/{俱樂部文件 id}，只讀一次', async () => {
    fs.getDoc.mockResolvedValue(snap({ club: { mp: 2, w: 1 }, comps: [], active: [] }));
    const s = await loadClubCompStats('team-doc');
    expect(fs.doc).toHaveBeenCalledWith({}, 'clubCompStats', 'team-doc');
    expect(fs.getDoc).toHaveBeenCalledTimes(1);
    expect(s?.club).toEqual({ mp: 2, w: 1 });
  });

  it('文件不存在或墓碑回 null；空 id 不讀', async () => {
    fs.getDoc.mockResolvedValueOnce(snap(undefined));
    expect(await loadClubCompStats('a')).toBeNull();
    fs.getDoc.mockResolvedValueOnce(snap({ deleted: true, club: { mp: 9, w: 9 } }));
    expect(await loadClubCompStats('a')).toBeNull();
    expect(await loadClubCompStats('')).toBeNull();
    expect(fs.getDoc).toHaveBeenCalledTimes(2);
  });

  it('讀取失敗往外拋', async () => {
    fs.getDoc.mockRejectedValue(new Error('denied'));
    await expect(loadClubCompStats('a')).rejects.toThrow('denied');
  });
});
