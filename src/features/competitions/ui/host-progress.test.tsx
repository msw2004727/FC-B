// 主辦卡開賽前四步（籤位模型 S0，顧問 §3.1111；站長 12-09 改成號碼圓圈填滿）：四項判斷與缺項、記分員覆蓋、顯示與另讀條件。
import { describe, expect, it } from 'vitest';
import type { StaffAssignment } from '../data/types';
import { hostProgressNeedsStaff, hostProgressOf, hostProgressShown, scorersCover, STEP4_NEEDS_PUBLISH } from './host-progress';

const COVER = { url: 'https://example.test/c.jpg', thumb: 'https://example.test/t.jpg' };
const VENUE = { name: '示範球場' } as never;
const comp = (over: Record<string, unknown> = {}) => ({
  status: 'published' as const, cover: COVER, venues: [VENUE], rostersLockedAt: null, ...over,
});
const dv = (over: Record<string, unknown> = {}) => ({
  maxTeams: 8, approvedCount: 8, entryCount: 8, scheduledMatches: 0, ...over,
});
const scorer = (matchIds: string[], roles: StaffAssignment['roles'] = ['scorer']): StaffAssignment =>
  ({ uid: `u_${roles.join('')}_${matchIds.length}`, roles, matchIds, expiresAt: null });
const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);
const ms = (list: string[], cancelled: string[] = []) => [...list.map((id) => ({ id, st: 'scheduled' })), ...cancelled.map((id) => ({ id, st: 'cancelled' }))];
const NOW = 1_000_000;
const done = (items: ReturnType<typeof hostProgressOf>) => Object.fromEntries(items.map((i) => [i.key, i.done]));

describe('hostProgressOf', () => {
  it('四項依序、全部未完成：沒封面、隊數未滿、未排未鎖、草稿', () => {
    const items = hostProgressOf({ competition: comp({ cover: null, status: 'draft' }), divisions: [dv({ approvedCount: 6, entryCount: 6 })], staff: null, matches: null, now: NOW });
    expect(items.map((i) => i.key)).toEqual(['info', 'teams', 'schedule', 'publish']);
    expect(items.every((i) => !i.done)).toBe(true);
  });

  it('資料封面：要有封面且至少一個場地', () => {
    expect(done(hostProgressOf({ competition: comp(), divisions: [dv()], staff: null, matches: null, now: NOW })).info).toBe(true);
    expect(done(hostProgressOf({ competition: comp({ venues: [] }), divisions: [dv()], staff: null, matches: null, now: NOW })).info).toBe(false);
  });

  it('組別隊數：每組核准＝上限且沒有待審；任一組不符就未完成；沒有組別未完成；已鎖定一律完成', () => {
    const t = (divisions: ReturnType<typeof dv>[], over = {}) => done(hostProgressOf({ competition: comp(over), divisions, staff: null, matches: null, now: NOW })).teams;
    expect(t([dv(), dv({ maxTeams: 4, approvedCount: 4, entryCount: 4 })])).toBe(true);
    expect(t([dv(), dv({ approvedCount: 7, entryCount: 7 })])).toBe(false);
    expect(t([dv({ entryCount: 9 })])).toBe(false); // 額滿但還有 1 隊待審
    expect(t([])).toBe(false);
    expect(t([dv({ approvedCount: 6, entryCount: 6 })], { rostersLockedAt: 1 })).toBe(true);
  });

  it('賽程鎖定：要已鎖定且每組都有賽程', () => {
    const s = (divisions: ReturnType<typeof dv>[], locked: boolean) =>
      done(hostProgressOf({ competition: comp({ rostersLockedAt: locked ? 1 : null }), divisions, staff: null, matches: null, now: NOW })).schedule;
    expect(s([dv({ scheduledMatches: 28 }), dv({ scheduledMatches: 6 })], true)).toBe(true);
    expect(s([dv({ scheduledMatches: 28 }), dv({ scheduledMatches: 0 })], true)).toBe(false);
    expect(s([dv({ scheduledMatches: 28 })], false)).toBe(false);
    expect(s([], true)).toBe(false);
  });

  it('賽程鎖定（籤位模型 S2，顧問 §3.1133）：任一組待抽籤（slot 模式、沒有 draw）就不打勾；已補位與舊賽程照常', () => {
    const s = (divisions: ReturnType<typeof dv>[]) =>
      done(hostProgressOf({ competition: comp({ rostersLockedAt: 1 }), divisions, staff: null, matches: null, now: NOW })).schedule;
    expect(s([dv({ scheduledMatches: 28, slotMode: true, slotDrawn: true }), dv({ scheduledMatches: 6, slotMode: true, slotDrawn: false })])).toBe(false);
    expect(s([dv({ scheduledMatches: 28, slotMode: true, slotDrawn: true }), dv({ scheduledMatches: 6, slotMode: true, slotDrawn: true })])).toBe(true);
    // 舊賽程（沒有 schedule.mode）視為已補位
    expect(s([dv({ scheduledMatches: 28 }), dv({ scheduledMatches: 6, slotMode: true, slotDrawn: true })])).toBe(true);
  });

  it('記分發布：不是草稿且記分員涵蓋目前全部場次', () => {
    const divisions = [dv({ scheduledMatches: 3 }), dv({ scheduledMatches: 2 })];
    const matches = ms(['a0', 'a1', 'a2', 'b0', 'b1']);
    const full = [scorer(['a0', 'a1']), scorer(['a2', 'b0', 'b1'])];
    const p = (status: 'draft' | 'published', staff: StaffAssignment[] | null, list = matches) =>
      done(hostProgressOf({ competition: comp({ status }), divisions, staff, matches: list, now: NOW })).publish;
    expect(p('published', full)).toBe(true);
    expect(p('draft', full)).toBe(false);
    expect(p('published', [scorer(['a0', 'a1'])])).toBe(false);
    expect(p('published', null)).toBe(false);
    expect(p('published', full, null as never)).toBe(false); // 摘要讀不到：不能打勾
  });

  it('④ 另一種對法（needsPublish=false）：只看每場都有記分員，草稿也算完成（顧問 §3.1466 C）', () => {
    const divisions = [dv({ scheduledMatches: 1 })];
    const p = (needsPublish?: boolean) =>
      hostProgressOf({ competition: comp({ status: 'draft' }), divisions, staff: [scorer(['a0'])], matches: ms(['a0']), now: NOW, needsPublish })[3];
    expect(STEP4_NEEDS_PUBLISH).toBe(true);
    expect(p()).toEqual({ key: 'publish', done: false, needs: [{ key: 'hostNeedPublish' }] });
    expect(p(false)).toEqual({ key: 'publish', done: true, needs: [] });
  });
});

describe('缺項（未完成的列畫「還差：…」，顧問 §3.1466 B1）', () => {
  const needs = (over: Record<string, unknown>, divisions: ReturnType<typeof dv>[], staff: StaffAssignment[] | null = null, matches: ReturnType<typeof ms> | null = null) =>
    Object.fromEntries(hostProgressOf({ competition: comp(over), divisions, staff, matches, now: NOW }).map((i) => [i.key, i.needs.map((n) => n.params ? `${n.key}:${n.params.n}` : n.key)]));
  it('完成的項目沒有缺項；① 只列缺的（場地、封面）', () => {
    expect(needs({}, [dv()]).info).toEqual([]);
    expect(needs({ venues: [] }, [dv()]).info).toEqual(['hostNeedVenue']);
    expect(needs({ cover: null }, [dv()]).info).toEqual(['hostNeedCover']);
    expect(needs({ venues: [], cover: null }, [dv()]).info).toEqual(['hostNeedVenue', 'hostNeedCover']);
  });
  it('② 有待審寫待審隊數（各組合計），沒有待審寫補滿上限', () => {
    expect(needs({}, [dv({ entryCount: 9 }), dv({ approvedCount: 2, entryCount: 4 })]).teams).toEqual(['hostNeedPending:3']);
    expect(needs({}, [dv({ approvedCount: 6, entryCount: 6 })]).teams).toEqual(['hostNeedSlots']);
    expect(needs({}, []).teams).toEqual(['hostNeedSlots']);
  });
  it('③ 未鎖定＋未排列兩項；已鎖未排只列產生賽程；待抽籤只寫抽籤', () => {
    expect(needs({}, [dv()]).schedule).toEqual(['hostNeedLock', 'hostNeedSchedule']);
    expect(needs({}, [dv({ scheduledMatches: 3 })]).schedule).toEqual(['hostNeedLock']);
    expect(needs({ rostersLockedAt: 1 }, [dv(), dv({ scheduledMatches: 3 })]).schedule).toEqual(['hostNeedSchedule']);
    expect(needs({ rostersLockedAt: 1 }, [dv({ scheduledMatches: 3, slotMode: true, slotDrawn: false })]).schedule).toEqual(['hostNeedDraw']);
  });
  it('④ 記分員沒排滿寫排記分員（草稿也一樣，不先提發布）；排滿但草稿寫發布', () => {
    const divisions = [dv({ scheduledMatches: 1 })];
    expect(needs({ status: 'draft' }, divisions, null, ms(['a0'])).publish).toEqual(['hostNeedScorers']);
    expect(needs({ status: 'draft' }, divisions, [scorer(['a0'])], ms(['a0'])).publish).toEqual(['hostNeedPublish']);
    expect(needs({}, divisions, [scorer(['a0'])], ms(['a0'])).publish).toEqual([]);
  });
});

describe('scorersCover', () => {
  it('只算 scorer 角色；裁判、主辦的 matchIds 不算；重複指派不影響', () => {
    expect(scorersCover([scorer(ids('m', 4), ['referee'])], ms(ids('m', 4)), NOW)).toBe(false);
    expect(scorersCover([scorer(ids('m', 4), ['host'])], ms(ids('m', 4)), NOW)).toBe(false);
    expect(scorersCover([scorer(['m0', 'm1']), scorer(['m1', 'm0'])], ms(ids('m', 3)), NOW)).toBe(false);
    expect(scorersCover([scorer(['m0', 'm1']), scorer(['m2'], ['scorer', 'referee'])], ms(ids('m', 3)), NOW)).toBe(true);
  });

  it('用場次 id 比對：舊賽程留下的 matchIds 數量再多也不算（重新產生賽程後）', () => {
    expect(scorersCover([scorer(ids('old', 10))], ms(['n0', 'n1']), NOW)).toBe(false);
    expect(scorersCover([scorer([...ids('old', 10), 'n0'])], ms(['n0', 'n1']), NOW)).toBe(false);
    expect(scorersCover([scorer([...ids('old', 10), 'n0', 'n1'])], ms(['n0', 'n1']), NOW)).toBe(true);
  });

  it('已取消的場次不需要記分員；全部取消算沒有場次', () => {
    expect(scorersCover([scorer(['m0'])], ms(['m0'], ['m1']), NOW)).toBe(true);
    expect(scorersCover([scorer(['m0'])], ms([], ['m0']), NOW)).toBe(false);
  });

  it('已過期的指派不算；到期時間在未來照算', () => {
    const exp = (at: number): StaffAssignment => ({ ...scorer(['m0']), expiresAt: at });
    expect(scorersCover([exp(NOW)], ms(['m0']), NOW)).toBe(false);
    expect(scorersCover([exp(NOW + 1)], ms(['m0']), NOW)).toBe(true);
  });

  it('staff 或場次沒讀到、或沒有場次：未完成', () => {
    expect(scorersCover(null, ms(['m0']), NOW)).toBe(false);
    expect(scorersCover([scorer(['m0'])], null, NOW)).toBe(false);
    expect(scorersCover([scorer(['m0'])], [], NOW)).toBe(false);
  });
});

describe('顯示與另讀條件', () => {
  it('只畫給主辦，只在招募、預熱', () => {
    expect(hostProgressShown({ canHost: true, phase: 'recruit' })).toBe(true);
    expect(hostProgressShown({ canHost: true, phase: 'warm' })).toBe(true);
    expect(hostProgressShown({ canHost: true, phase: 'live' })).toBe(false);
    expect(hostProgressShown({ canHost: true, phase: 'done' })).toBe(false);
    expect(hostProgressShown({ canHost: false, phase: 'recruit' })).toBe(false);
  });

  it('另讀 staff：要會畫、而且至少一組有賽程', () => {
    const withSched = [dv({ scheduledMatches: 0 }), dv({ scheduledMatches: 6 })];
    expect(hostProgressNeedsStaff({ canHost: true, phase: 'warm', divisions: withSched })).toBe(true);
    expect(hostProgressNeedsStaff({ canHost: true, phase: 'warm', divisions: [dv()] })).toBe(false);
    expect(hostProgressNeedsStaff({ canHost: false, phase: 'warm', divisions: withSched })).toBe(false);
    expect(hostProgressNeedsStaff({ canHost: true, phase: 'live', divisions: withSched })).toBe(false);
  });
});
