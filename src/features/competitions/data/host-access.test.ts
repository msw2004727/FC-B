// resolveHostAccess：管理員／staff host 直接放行（+0 讀）；staff 只有 coHost 時，沒有代表俱樂部就當純協辦，
// 有代表俱樂部要讀賽事算 clubRep（個人主辦改成俱樂部後，原主辦＝協辦＋現任代表不能被誤判）；其餘走代表分支。

import { describe, it, expect, vi } from 'vitest';
import { resolveHostAccess } from './host-access';
import type { CompetitionDoc } from './types';

function comp(partial: Partial<CompetitionDoc>): CompetitionDoc {
  return partial as unknown as CompetitionDoc;
}

describe('resolveHostAccess', () => {
  it('coHost、代表此俱樂部、賽事俱樂部主辦→clubRep:true、讀賽事 1 次', async () => {
    const c = comp({ hostType: 'club', hostTeamId: 'club_a' });
    const repo = { getCompetition: vi.fn(async () => c) };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: ['coHost'],
      repClubIds: ['club_a'],
      isAdmin: false,
    });
    expect(repo.getCompetition).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ allowed: true, clubRep: true, competition: c });
  });

  it('coHost、代表此俱樂部、賽事是別俱樂部→clubRep:false、allowed:true', async () => {
    const c = comp({ hostType: 'club', hostTeamId: 'club_b' });
    const repo = { getCompetition: vi.fn(async () => c) };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: ['coHost'],
      repClubIds: ['club_a'],
      isAdmin: false,
    });
    expect(repo.getCompetition).toHaveBeenCalledTimes(1);
    expect(r.allowed).toBe(true);
    expect(r.clubRep).toBe(false);
    expect(r.competition).toBe(c);
  });

  it('coHost、沒有代表俱樂部→不讀賽事、allowed:true、clubRep:false', async () => {
    const repo = { getCompetition: vi.fn() };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: ['coHost'],
      repClubIds: [],
      isAdmin: false,
    });
    expect(repo.getCompetition).not.toHaveBeenCalled();
    expect(r).toEqual({ allowed: true, clubRep: false, competition: null });
  });

  it('staff host（代表非空）→不讀賽事、allowed:true（回歸）', async () => {
    const repo = { getCompetition: vi.fn() };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: ['host'],
      repClubIds: ['club_a'],
      isAdmin: false,
    });
    expect(repo.getCompetition).not.toHaveBeenCalled();
    expect(r).toEqual({ allowed: true, clubRep: false, competition: null });
  });

  it('管理員→不讀賽事、allowed:true（回歸）', async () => {
    const repo = { getCompetition: vi.fn() };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: [],
      repClubIds: [],
      isAdmin: true,
    });
    expect(repo.getCompetition).not.toHaveBeenCalled();
    expect(r).toEqual({ allowed: true, clubRep: false, competition: null });
  });

  it('staff 空、代表俱樂部空→allowed:false、不讀', async () => {
    const repo = { getCompetition: vi.fn() };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: [],
      repClubIds: [],
      isAdmin: false,
    });
    expect(repo.getCompetition).not.toHaveBeenCalled();
    expect(r).toEqual({ allowed: false, clubRep: false, competition: null });
  });

  it('staff 空、代表此俱樂部、賽事俱樂部→allowed:true、clubRep:true（回歸）', async () => {
    const c = comp({ hostType: 'club', hostTeamId: 'club_a' });
    const repo = { getCompetition: vi.fn(async () => c) };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: [],
      repClubIds: ['club_a'],
      isAdmin: false,
    });
    expect(repo.getCompetition).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ allowed: true, clubRep: true, competition: c });
  });

  it('staff 空、代表此俱樂部、賽事是個人主辦→allowed:false', async () => {
    const c = comp({ hostType: 'personal', hostTeamId: null });
    const repo = { getCompetition: vi.fn(async () => c) };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: [],
      repClubIds: ['club_a'],
      isAdmin: false,
    });
    expect(r.allowed).toBe(false);
    expect(r.clubRep).toBe(false);
  });

  it('coHost 且 repClubIds 非空，但讀不到賽事→allowed:true、clubRep:false、competition:null', async () => {
    const repo = { getCompetition: vi.fn(async () => null) };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: ['coHost'],
      repClubIds: ['club_a'],
      isAdmin: false,
    });
    expect(repo.getCompetition).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ allowed: true, clubRep: false, competition: null });
  });

  it('coHost 且 repClubIds 非空，但讀賽事丟錯→退回 allowed:true、clubRep:false、competition:null（不丟錯）', async () => {
    const repo = { getCompetition: vi.fn(async () => { throw new Error('permission-denied'); }) };
    const r = await resolveHostAccess({
      repo,
      cid: 'c1',
      staffRoles: ['coHost'],
      repClubIds: ['club_a'],
      isAdmin: false,
    });
    expect(repo.getCompetition).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ allowed: true, clubRep: false, competition: null });
  });
});
