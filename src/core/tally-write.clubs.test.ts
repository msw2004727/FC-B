import { describe, vi } from 'vitest';
import { runWriteCases } from '@/core/tally-write.test-fake';
vi.mock('firebase/firestore', async () => ({
  ...(await import('@/core/tally-write.test-fake')).fakeFirestore(),
  FieldPath: class { parts: string[]; constructor(...parts: string[]) { this.parts = parts; } },
}));
vi.mock('@/data/firebase', async () => (await import('@/core/tally-write.test-fake')).fakeFirebase());
vi.mock('@/core/tally', async () => (await import('@/core/tally-write.test-fake')).fakeTally());

import {
  saveTeamAvatar,
  saveTeamCover,
  saveTeamMemberMatchData,
  saveTeamMemberNote,
  saveTeamRoleChange,
  saveTeamRoleUpdates,
  saveTeamSettingsPatch,
} from '@/features/clubs/data/teams-write';

const team = { id: 'team1', _docId: 'team1' };
const docs = { 'teams/team1': { id: 'team1', name: '甲', captainUid: 'cap', leaderUids: [], coachUids: [] } };
const updatedAt = '2026-01-01T00:00:00.000Z';

describe('俱樂部寫入計次', () => {
  runWriteCases([
    { key: 'club_avatar', call: () => saveTeamAvatar(team, 'https://example.com/a.png') },
    { key: 'club_cover', docs, call: () => saveTeamCover(team, 'https://example.com/c.png') },
    { key: 'club_settings', call: () => saveTeamSettingsPatch(team, { allowMemberInvite: true }) },
    {
      key: 'club_roles',
      label: '整批',
      call: () => saveTeamRoleUpdates(team, {
        leaderUids: [], leaders: [], leaderNames: [], leaderUid: null, leader: '',
        coachUids: ['u2'], coaches: ['乙'], coachNames: ['乙'],
      }),
    },
    { key: 'club_roles', label: '升降', docs, call: () => saveTeamRoleChange(team, 'u2', 'coach', '乙') },
    {
      key: 'club_match_data',
      call: () => saveTeamMemberMatchData(team, 'u2', { jerseyNumber: '7', position: '', notes: '', updatedAt }),
    },
    {
      key: 'club_member_note',
      label: '活動',
      call: () => saveTeamMemberNote(team, 'activity', 'u2', { notes: 'x', updatedAt }),
    },
    {
      key: 'club_member_note',
      label: '課程',
      call: () => saveTeamMemberNote(team, 'course', 'u2', { notes: 'x', updatedAt }),
    },
  ]);
});
