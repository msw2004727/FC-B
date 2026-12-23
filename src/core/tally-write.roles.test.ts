import { describe, vi } from 'vitest';
import { runWriteCases } from '@/core/tally-write.test-fake';
vi.mock('firebase/firestore', async () => (await import('@/core/tally-write.test-fake')).fakeFirestore());
vi.mock('@/data/firebase', async () => (await import('@/core/tally-write.test-fake')).fakeFirebase());
vi.mock('@/core/tally', async () => (await import('@/core/tally-write.test-fake')).fakeTally());
vi.mock('@/data/op-log', () => ({ writeOpLog: vi.fn(async () => undefined) }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => 'u1' }));
vi.mock('@/features/profile/data/viewer', () => ({
  loadViewer: async () => ({ uid: 'u1', role: 'super_admin', displayName: '測試操作者' }),
  requestViewerRefresh: vi.fn(),
}));

import { saveRolePermissions } from '@/features/roles/data/role-admin-writes';
import { prepareRoleChange } from '@/features/roles/data/role-model';
import { rolesFixture } from '@/features/roles/data/role-test-fixtures';
import { prepareUserGrantChange } from '@/features/roles/data/user-grant-model';
import { toggleUserGrantEnabled } from '@/features/roles/data/user-grant-writes';

const data = rolesFixture();
const role = prepareRoleChange(data, 'coach', { kind: 'toggle', code: 'event.publish' }, 'u1');
const grantDoc = { uid: 't1', permissions: ['event.create'], enabled: true, updatedAt: { seconds: 1 } };
const original = { uid: 't1', targetName: '合成用戶', document: grantDoc };
const grant = prepareUserGrantChange(original, { kind: 'update_enabled' }, 'u1');

describe('權限寫入計次', () => {
  runWriteCases([
    {
      key: 'admin_role',
      docs: role.before ? { 'rolePermissions/coach': role.before } : {},
      call: () => saveRolePermissions(data, role, role.fingerprint),
    },
    {
      key: 'admin_user_grant',
      docs: { 'userPermissionGrants/t1': grantDoc },
      call: () => toggleUserGrantEnabled(original, grant, grant.fingerprint),
    },
  ]);
});
