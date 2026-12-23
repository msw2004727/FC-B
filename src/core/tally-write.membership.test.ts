import { describe, vi } from 'vitest';
import { runWriteCases } from '@/core/tally-write.test-fake';
vi.mock('firebase/firestore', async () => (await import('@/core/tally-write.test-fake')).fakeFirestore());
vi.mock('@/data/firebase', async () => (await import('@/core/tally-write.test-fake')).fakeFirebase());
vi.mock('@/core/tally', async () => (await import('@/core/tally-write.test-fake')).fakeTally());
// 建立／退出之後的通知、角色重算與操作日誌不是這兩個鍵要量的寫入。
vi.mock('@/data/callables', () => ({ callFn: vi.fn(async () => ({})) }));
vi.mock('@/data/inbox-delivery', () => ({ deliverInboxMessage: vi.fn(async () => undefined) }));
vi.mock('@/data/op-log', () => ({ writeOpLog: vi.fn(async () => undefined) }));
vi.mock('@/features/events/data/user-directory', () => ({
  verifyUserDirectorySelection: vi.fn(async (uids: string[]) => ({
    ok: true,
    users: uids.map((uid) => ({ uid, name: uid, displayName: uid })),
    missingUids: [],
    reason: '',
  })),
}));

import { leaveTeam } from '@/features/clubs/data/membership';
import { TW_REGIONS_WITH_OTHER } from '@/features/clubs/data/taiwan-regions';
import { submitCreateTeam } from '@/features/clubs/data/team-form-actions';

const self = { uid: 'u1', teamIds: ['team1'], teamNames: ['甲'], teamId: 'team1', teamName: '甲' };

/** 建立俱樂部把錯誤換成失敗結果回傳；轉成丟錯才能共用同一組案例。 */
async function createTeam(): Promise<void> {
  const result = await submitCreateTeam({
    viewer: { uid: 'u1', displayName: '甲', hasPermission: () => true },
    values: {
      type: 'education', sportTag: 'football', name: '測試俱樂部', nameEn: '', nationality: '台灣',
      region: TW_REGIONS_WITH_OTHER[0]!, founded: '2026', contact: '', bio: '', eduAccepting: false,
      contactLinksEnabled: false, contactLinkDrafts: [],
      captain: { uid: 'u1', name: '甲' }, leaders: [{ uid: 'u1', name: '甲' }], coaches: [],
      unresolvedLeaderNames: [], unresolvedCoachNames: [], unresolvedCaptainName: '',
    },
    images: {},
  } as Parameters<typeof submitCreateTeam>[0]);
  if (!result.ok) throw new Error(`${result.reason}：${result.message ?? ''}`);
}

describe('俱樂部建立與退出計次', () => {
  runWriteCases([
    { key: 'club_leave', docs: { 'users/u1': self }, call: () => leaveTeam({ team: { id: 'team1' }, self } as Parameters<typeof leaveTeam>[0]) },
    { key: 'club_create', rewraps: true, call: createTeam },
  ]);
});
