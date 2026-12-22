import { describe, vi } from 'vitest';
import { runWriteCases } from '@/core/tally-write.test-fake';
vi.mock('firebase/firestore', async () => (await import('@/core/tally-write.test-fake')).fakeFirestore());
vi.mock('@/data/firebase', async () => (await import('@/core/tally-write.test-fake')).fakeFirebase());
vi.mock('@/core/tally', async () => (await import('@/core/tally-write.test-fake')).fakeTally());
vi.mock('@/data/op-log', () => ({ writeOpLog: vi.fn(async () => undefined) }));
vi.mock('@/data/callables', () => ({ callFn: vi.fn(async () => ({})) }));
vi.mock('@/data/storage', () => ({ getStorageUploadTargets: vi.fn(async () => []) }));
vi.mock('@/features/competitions/data/cp-firebase', () => ({ getCpFirebase: async () => ({ db: {} }) }));

import { commitAttendanceBatch, removeAttendance } from '@/features/checkin/data/attendance';
import {
  updateProfileFields,
  saveFirstLoginProfile,
  saveCompanions,
  saveSocialLink,
} from '@/features/profile/data/profile-writes';
import { saveLineNotify } from '@/features/profile/data/line-notify-settings';
import {
  createTeamSubgroup,
  renameTeamSubgroup,
  deleteTeamSubgroup,
  saveMemberSubgroups,
} from '@/features/clubs/data/subgroups';
import { saveTeamPinned } from '@/features/clubs/data/teams-admin-write';
import { createCheerPorts } from '@/features/competitions/data/cheer-repo';
import { saveTournamentCard, deleteTournamentCard } from '@/features/tournaments/data/cards-repo';

const adminActor = { uid: 'u1', role: 'super_admin', hasPermission: () => true };

const validCardWrite = {
  name: 'Test Card',
  type: 'cup',
  startDate: '2026-01-01',
  endDate: '2026-01-02',
  url: 'https://example.com',
  sport: 'basketball',
} as never;

describe('各資料層寫入計次', () => {
  runWriteCases([
    {
      key: 'attendance_save',
      call: () => commitAttendanceBatch('evtDoc1', [
        {
          id: 'att1',
          eventId: 'pubEvent1',
          uid: 'u1',
          userName: 'User',
          type: 'checkin',
          time: '2026/01/01 00:00',
        },
      ]),
    },
    {
      key: 'attendance_remove',
      call: () => removeAttendance('evtDoc1', 'rec1', 'op1'),
    },
    {
      key: 'profile_save',
      call: () => updateProfileFields('u1', { gender: '男' }),
    },
    {
      key: 'profile_first',
      call: () => saveFirstLoginProfile('u1', {
        gender: '男',
        birthday: '2000/01/01',
        region: '台北',
        legalConsent: true,
      }),
    },
    {
      key: 'companions_save',
      call: () => saveCompanions('u1', [{ name: 'A' }]),
    },
    {
      key: 'social_link_save',
      call: () => saveSocialLink('u1', 'line', 'myid'),
    },
    {
      key: 'line_notify_save',
      call: () => saveLineNotify('u1', { bound: true, settings: { activity: true } }),
    },
    {
      key: 'club_subgroup_save',
      label: '建立',
      call: () => createTeamSubgroup('team1', 'Group A', [], 'u1'),
    },
    {
      key: 'club_subgroup_save',
      label: '改名',
      call: () => renameTeamSubgroup('team1', 'sg01', 'New Name'),
    },
    {
      key: 'club_subgroup_delete',
      call: () => deleteTeamSubgroup('team1', 'sg01'),
    },
    {
      key: 'club_subgroup_members',
      call: () => saveMemberSubgroups(
        'team1',
        'u1',
        [{ id: 'sg01', gen: 1, name: 'G1', memberUids: [] }],
        new Set(['sg01']),
      ),
    },
    {
      key: 'club_settings',
      call: () => saveTeamPinned(
        { id: 'team1', _docId: 'team1', name: 'Team 1' },
        true,
        [],
        { uid: 'u1', displayName: 'Admin' },
      ),
    },
    {
      key: 'cp_cheer',
      call: () => createCheerPorts().toggle('comp1', 'u1', 'en1', 'add', true),
    },
    {
      key: 'card_save',
      label: '新增',
      call: () => saveTournamentCard(
        { existing: null, id: 'tc_1', write: validCardWrite, image: null },
        adminActor,
      ),
    },
    {
      key: 'card_save',
      label: '修改',
      call: () => saveTournamentCard(
        {
          existing: {
            id: 'tc_1',
            sport: 'basketball',
            image: 'https://example.com/old.png',
            imagePath: 'images/tournamentCards/tc_1/cover_1.webp',
          } as never,
          id: 'tc_1',
          write: validCardWrite,
          image: null,
        },
        adminActor,
      ),
    },
    {
      key: 'card_delete',
      call: () => deleteTournamentCard({ id: 'tc_1' }, adminActor),
    },
  ]);
});
