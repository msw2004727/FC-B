// 賽程管理籤位區（站長 12-09）：slotBoardOf／applySlotTeams 純函式。
import { describe, expect, it } from 'vitest';
import type { DivisionDoc, EntryDoc, MatchDoc } from './types';
import { applySlotTeams, slotBoardOf, slotOfEntry } from './slot-board';

const team = (i: number, over: Partial<EntryDoc> = {}): EntryDoc => ({
  id: `en_${i}`, dvId: 'dv_a', teamId: `club_${i}`, name: `隊${i}`, status: 'approved', rosterCount: 0, rosterConfirmed: false, teamLogo: null, ...over,
});
const TEAMS = [1, 2, 3, 4].map((i) => team(i));

type Dv = Parameters<typeof slotBoardOf>[0];
const dv = (over: Partial<DivisionDoc> = {}): Dv => ({ dvId: 'dv_a', maxTeams: 4, approvedCount: 4, slotMode: true, ...over });

function match(id: string, status: MatchDoc['status'], a: number, b: number, drawn: boolean): MatchDoc {
  const side = (n: number) => (drawn ? { teamId: `en_${n}`, name: `隊${n}`, slot: n } : { teamId: null, name: '', slot: n });
  return { id, divisionId: 'dv_a', status, home: side(a), away: side(b), teamIds: drawn ? [`en_${a}`, `en_${b}`] : [] } as unknown as MatchDoc;
}

describe('slotBoardOf', () => {
  it('鎖定前：照 preSlots 放；不在本組核准、超出範圍、重複、非整數鍵都當空位；有核准隊才能抽', () => {
    const b = slotBoardOf(dv({ preSlots: { '1': 'en_1', '3': 'en_2', '4': 'en_x', '9': 'en_3', '2': 'en_1', '1.5': 'en_4' } }), [...TEAMS, team(5, { dvId: 'dv_b' })], [], { locked: false, started: false })!;
    expect(b.phase).toBe('pre');
    expect(b.cells.map((c) => c.entry?.id ?? null)).toEqual(['en_1', null, 'en_2', null]);
    expect(b.canShuffle).toBe(true);
    expect(slotOfEntry(b, 'en_2')).toBe(3);
    expect(slotOfEntry(b, 'en_4')).toBeNull();
    expect(slotBoardOf(dv(), [], [], { locked: false, started: false })!.canShuffle).toBe(false);
  });

  it('不畫：不是籤位模式、籤位數不在 2～16、刪組中、鎖定前已開賽、鎖定但還沒補位', () => {
    const open = { locked: false, started: false };
    expect(slotBoardOf(dv({ slotMode: false }), TEAMS, [], open)).toBeNull();
    expect(slotBoardOf(dv({ maxTeams: 17 }), TEAMS, [], open)).toBeNull();
    expect(slotBoardOf(dv({ maxTeams: 1 }), TEAMS, [], open)).toBeNull();
    expect(slotBoardOf(dv({ removingAt: true }), TEAMS, [], open)).toBeNull();
    expect(slotBoardOf(dv(), TEAMS, [], { locked: false, started: true })).toBeNull();
    expect(slotBoardOf(dv({ slotDrawn: false }), TEAMS, [], { locked: true, started: false })).toBeNull();
    expect(slotBoardOf(dv({ slotDrawn: true, drawSlots: ['en_1', 'en_2'] }), TEAMS, [], { locked: true, started: false })).toBeNull();
  });

  it('鎖定後：照 draw；有結果或進行中的場次，兩邊籤位都鎖住、不能抽；只有未賽／延期時能抽', () => {
    const d = dv({ slotDrawn: true, drawSlots: ['en_2', 'en_1', 'en_4', 'en_3'] });
    const fresh = slotBoardOf(d, TEAMS, [match('m1', 'scheduled', 1, 2, true), match('m2', 'postponed', 3, 4, true)], { locked: true, started: true })!;
    expect(fresh.phase).toBe('drawn');
    expect(fresh.cells.map((c) => c.entry?.id)).toEqual(['en_2', 'en_1', 'en_4', 'en_3']);
    expect(fresh.cells.every((c) => !c.locked)).toBe(true);
    expect(fresh.canShuffle).toBe(true);
    for (const status of ['live', 'finished', 'confirmed', 'walkover', 'cancelled'] as const) {
      const b = slotBoardOf(d, TEAMS, [match('m1', status, 1, 2, true), match('m2', 'scheduled', 3, 4, true)], { locked: true, started: true })!;
      expect(b.cells.map((c) => c.locked)).toEqual([true, true, false, false]);
      expect(b.canShuffle).toBe(false);
    }
    // 別組的結果不影響
    const other = { ...match('m9', 'confirmed', 1, 2, true), divisionId: 'dv_b' } as MatchDoc;
    expect(slotBoardOf(d, TEAMS, [other], { locked: true, started: true })!.canShuffle).toBe(true);
  });
});

describe('applySlotTeams', () => {
  it('只換本組、有對到籤位的那一側，主客與籤位不動；teamIds 跟著換', () => {
    const ms = [match('m1', 'scheduled', 1, 2, true), match('m2', 'scheduled', 3, 4, true), { ...match('m3', 'scheduled', 1, 3, true), divisionId: 'dv_b' } as MatchDoc];
    const out = applySlotTeams(ms, 'dv_a', new Map([[1, TEAMS[2]!], [3, TEAMS[0]!]]));
    expect(out[0]!.home).toEqual({ teamId: 'en_3', name: '隊3', slot: 1 });
    expect(out[0]!.away).toBe(ms[0]!.away);
    expect(out[0]!.teamIds).toEqual(['en_3', 'en_2']);
    expect(out[1]!.home).toEqual({ teamId: 'en_1', name: '隊1', slot: 3 });
    expect(out[2]).toBe(ms[2]);
  });
});
