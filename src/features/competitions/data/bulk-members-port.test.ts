import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  loadTeam: vi.fn(),
  loadTeamMembers: vi.fn(),
}));

vi.mock('@/features/clubs/data/teams-repo', () => ({
  loadTeam: (...args: unknown[]) => h.loadTeam(...args),
  loadTeamMembers: (...args: unknown[]) => h.loadTeamMembers(...args),
}));

import { liveEntryUnits } from './entry-units';

const team = {
  id: 'tm_a',
  captainUid: 'u_cap',
  coachUids: ['u_coach'],
  leaderUids: ['u_leader'],
};

describe('liveEntryUnits.members', () => {
  beforeEach(() => {
    h.loadTeam.mockReset();
    h.loadTeamMembers.mockReset();
  });

  it('成功回 BulkMember（含幹部角色、lineDisplayName 優先）', async () => {
    h.loadTeam.mockResolvedValue(team);
    h.loadTeamMembers.mockResolvedValue([
      { uid: 'u_cap', lineDisplayName: '隊長LINE', name: '隊長' },
      { uid: 'u_coach', name: '教練' },
      { uid: 'u_leader', name: '領隊' },
    ]);

    const out = await liveEntryUnits.members!('tm_a');
    expect(out).not.toBeNull();
    expect(out).toHaveLength(3);
    expect(out!.find((m) => m.uid === 'u_cap')).toMatchObject({ role: 'staff', name: '隊長LINE' });
    expect(out!.find((m) => m.uid === 'u_coach')).toMatchObject({ role: 'coach', name: '教練' });
    expect(out!.find((m) => m.uid === 'u_leader')).toMatchObject({ role: 'staff', name: '領隊' });
    expect(h.loadTeam).toHaveBeenCalledWith('tm_a');
    expect(h.loadTeamMembers).toHaveBeenCalledWith(team);
  });

  it('loadTeam 回 null 就回 null，不讀成員', async () => {
    h.loadTeam.mockResolvedValue(null);
    await expect(liveEntryUnits.members!('tm_a')).resolves.toBeNull();
    expect(h.loadTeamMembers).not.toHaveBeenCalled();
  });

  it('loadTeamMembers 回 null 就回 null', async () => {
    h.loadTeam.mockResolvedValue(team);
    h.loadTeamMembers.mockResolvedValue(null);
    await expect(liveEntryUnits.members!('tm_a')).resolves.toBeNull();
  });

  it('loadTeamMembers 丟錯往外丟', async () => {
    h.loadTeam.mockResolvedValue(team);
    h.loadTeamMembers.mockRejectedValue(new Error('offline'));
    await expect(liveEntryUnits.members!('tm_a')).rejects.toThrow('offline');
  });
});
