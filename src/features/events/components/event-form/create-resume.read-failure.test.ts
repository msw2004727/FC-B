import { describe, expect, it, vi } from 'vitest';

// 證明：一般用戶的開關文件讀取失敗時 disabledCodes 是 null；文件不存在時則省略。
const fail = vi.hoisted(() => ({ paths: new Set<string>() }));
vi.mock('@/data/firebase', async (original) => ({
  ...(await original<typeof import('@/data/firebase')>()),
  getFirebase: async () => ({ db: {} }),
}));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  getDoc: async (path: string) => {
    if (fail.paths.has(path)) throw new Error('denied');
    const data = path === 'users/u1' ? { role: (globalThis as { __role?: string }).__role ?? 'user' } : undefined;
    return { exists: () => data !== undefined, data: () => data, metadata: { fromCache: false } };
  },
  collection: () => 'c',
  query: () => 'q',
  where: () => 'w',
  getDocs: async () => ({ docs: [] }),
}));

import { loadViewer } from '@/features/profile/data/viewer';

describe('權限讀取失敗與沒權限可分辨', () => {
  it('一般用戶：讀取失敗 null、文件不存在省略', async () => {
    fail.paths = new Set();
    expect((await loadViewer('u1')).permissionSources?.disabledCodes).toBeUndefined();
    fail.paths = new Set(['roleActivityCapabilities/user']);
    expect((await loadViewer('u1')).permissionSources?.disabledCodes).toBeNull();
  });

  it('內建非一般角色：角色文件讀取失敗也是 null', async () => {
    (globalThis as { __role?: string }).__role = 'coach';
    fail.paths = new Set(['rolePermissions/coach']);
    expect((await loadViewer('u1')).permissionSources?.disabledCodes).toBeNull();
    delete (globalThis as { __role?: string }).__role;
  });
});
