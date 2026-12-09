// 主辦卡開賽前四步（籤位模型 S0，顧問 §3.1111；站長 12-09 改成號碼圓圈填滿）：四項判斷與缺項、記分員覆蓋、顯示與另讀條件。
import { describe, expect, it } from 'vitest';
import type { StaffAssignment } from '../data/types';
import { hostProgressNeedsStaff, hostProgressOf, hostProgressShown, scorersCover, STEP4_NEEDS_PUBLISH } from './host-progress';

const COVER = { url: 'https://example.test/c.jpg', thumb: 'https://example.test/t.jpg' };
const VENUE = { name: '示範球場' } as never;
const comp = (over: Record<string, unknown> = {}) => ({
  status: 'published' as const, cover: COVER, venues: [VENUE], rostersLockedAt: null, ...over,
});
let dvSeq = 0;
const dv = (over: Record<string, unknown> = {}) => ({
  dvId: `dv${dvSeq++}`, name: '組別', maxTeams: 8, approvedCount: 8, entryCount: 8, scheduledMatches: 0, ...over,
});
const scorer = (matchIds: string[], roles: StaffAssignment['roles'] = ['scorer']): StaffAssignment =>
  ({ uid: `u_${roles.join('')}_${matchIds.length}`, roles, matchIds, expiresAt: null });
const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);
const ms = (list: string[], cancelled: string[] = []) => [...list.map((id) => ({ id, st: 'scheduled' })), ...cancelled.map((id) => ({ id, st: 'cancelled' }))];
const NOW = 1_000_000;
const done = (items: ReturnType<typeof hostProgressOf>) => Object.fromEntries(items.map((i) => [i.key, i.done]));

describe('hostProgressOf', () => {
  it('四項依序、全部未完成：沒封面、草稿、沒賽程、沒記分員', () => {
    const items = hostProgressOf({ competition: comp({ cover: null, status: 'draft' }), divisions: [dv({ approvedCount: 6, entryCount: 6 })], staff: null, matches: null, now: NOW });
    expect(items.map((i) => i.key)).toEqual(['info', 'teams', 'schedule', 'publish']);
    expect(items.every((i) => !i.done)).toBe(true);
  });

  it('資料封面：要有封面且至少一個場地', () => {
    expect(done(hostProgressOf({ competition: comp(), divisions: [dv()], staff: null, matches: null, now: NOW })).info).toBe(true);
    expect(done(hostProgressOf({ competition: comp({ venues: [] }), divisions: [dv()], staff: null, matches: null, now: NOW })).info).toBe(false);
  });

  it('② 報隊管理（站長 12-09 第 1 題）：完成＝已鎖定而且沒有組待抽籤；未鎖定一律未完成', () => {
    const t = (divisions: ReturnType<typeof dv>[], over = {}) => done(hostProgressOf({ competition: comp(over), divisions, staff: null, matches: null, now: NOW })).teams;
    expect(t([dv(), dv({ maxTeams: 4, approvedCount: 4, entryCount: 4 })])).toBe(false); // 額滿但未鎖定
    expect(t([dv()], { rostersLockedAt: 1 })).toBe(true);
    expect(t([dv({ approvedCount: 6, entryCount: 6 })], { rostersLockedAt: 1 })).toBe(true); // 鎖定後不再看隊數
    expect(t([dv({ scheduledMatches: 6, slotMode: true, slotDrawn: false })], { rostersLockedAt: 1 })).toBe(false);
    expect(t([dv({ scheduledMatches: 6, slotMode: true, slotDrawn: true })], { rostersLockedAt: 1 })).toBe(true);
    // 舊賽程（沒有 schedule.mode）視為已補位
    expect(t([dv({ scheduledMatches: 6 })], { rostersLockedAt: 1 })).toBe(true);
    // 草稿：就算已鎖定也未完成（發布是 ② 第一項）
    expect(t([dv()], { rostersLockedAt: 1, status: 'draft' })).toBe(false);
  });

  it('③ 排賽程：只看每組都有賽程，不看鎖定與抽籤；空組（核准 0、沒有賽程）跳過；沒有組或全是空組未完成', () => {
    const s = (divisions: ReturnType<typeof dv>[], locked = false) =>
      done(hostProgressOf({ competition: comp({ rostersLockedAt: locked ? 1 : null }), divisions, staff: null, matches: null, now: NOW })).schedule;
    expect(s([dv({ scheduledMatches: 28 }), dv({ scheduledMatches: 6 })])).toBe(true); // 未鎖定也算
    expect(s([dv({ scheduledMatches: 28 }), dv({ scheduledMatches: 0 })], true)).toBe(false);
    expect(s([dv({ scheduledMatches: 6, slotMode: true, slotDrawn: false })], true)).toBe(true); // 待抽籤歸 ②
    expect(s([dv({ scheduledMatches: 28 }), dv({ approvedCount: 0, entryCount: 0 })], true)).toBe(true);
    expect(s([dv({ approvedCount: 0, entryCount: 0 })], true)).toBe(false);
    expect(s([], true)).toBe(false);
  });

  it('④ 指派工作人員：只看記分員涵蓋目前全部場次，草稿也算完成（站長 12-09 第 2 題）', () => {
    const divisions = [dv({ scheduledMatches: 3 }), dv({ scheduledMatches: 2 })];
    const matches = ms(['a0', 'a1', 'a2', 'b0', 'b1']);
    const full = [scorer(['a0', 'a1']), scorer(['a2', 'b0', 'b1'])];
    const p = (status: 'draft' | 'published', staff: StaffAssignment[] | null, list = matches) =>
      done(hostProgressOf({ competition: comp({ status }), divisions, staff, matches: list, now: NOW })).publish;
    expect(p('published', full)).toBe(true);
    expect(p('draft', full)).toBe(true);
    expect(p('published', [scorer(['a0', 'a1'])])).toBe(false);
    expect(p('published', null)).toBe(false);
    expect(p('published', full, null as never)).toBe(false); // 摘要讀不到：不能打勾
  });

  it('④ 另一種對法（needsPublish=true）：記分員排滿但草稿仍未完成（保留 §3.1466 C 的開關）', () => {
    const divisions = [dv({ scheduledMatches: 1 })];
    const p = (needsPublish?: boolean) =>
      hostProgressOf({ competition: comp({ status: 'draft' }), divisions, staff: [scorer(['a0'])], matches: ms(['a0']), now: NOW, needsPublish })[3];
    expect(STEP4_NEEDS_PUBLISH).toBe(false);
    expect(p()).toEqual({ key: 'publish', done: true, needs: [] });
    expect(p(true)).toEqual({ key: 'publish', done: false, needs: [{ key: 'hostNeedPublish' }] });
  });
});

describe('缺項（未完成的列畫「還差：…」，顧問 §3.1466 B1；站長 12-09 三題）', () => {
  const needs = (over: Record<string, unknown>, divisions: ReturnType<typeof dv>[], staff: StaffAssignment[] | null = null, matches: ReturnType<typeof ms> | null = null, canPublish?: boolean) =>
    Object.fromEntries(hostProgressOf({ competition: comp(over), divisions, staff, matches, now: NOW, canPublish }).map((i) => [i.key, i.needs.map((n) => n.params ? `${n.key}:${n.params.n}` : n.key)]));
  it('完成的項目沒有缺項；① 只列缺的（場地、封面）', () => {
    expect(needs({}, [dv()]).info).toEqual([]);
    expect(needs({ venues: [] }, [dv()]).info).toEqual(['hostNeedVenue']);
    expect(needs({ cover: null }, [dv()]).info).toEqual(['hostNeedCover']);
    expect(needs({ venues: [], cover: null }, [dv()]).info).toEqual(['hostNeedVenue', 'hostNeedCover']);
  });
  it('② 只列下一步，依序：（草稿）發布 → 待審 N 隊 → 補滿上限 → 鎖定名單 → 抽籤', () => {
    expect(needs({ status: 'draft' }, [dv({ entryCount: 9 })]).teams).toEqual(['hostNeedPublish']);
    expect(needs({}, [dv({ entryCount: 9 }), dv({ approvedCount: 2, entryCount: 4 })]).teams).toEqual(['hostNeedPending:3']);
    expect(needs({}, [dv({ approvedCount: 6, entryCount: 6 })]).teams).toEqual(['hostNeedSlots']);
    expect(needs({}, []).teams).toEqual(['hostNeedSlots']);
    expect(needs({}, [dv()]).teams).toEqual(['hostNeedLock']);
    expect(needs({ rostersLockedAt: 1 }, [dv({ scheduledMatches: 3, slotMode: true, slotDrawn: false })]).teams).toEqual(['hostNeedDraw']);
    expect(needs({ rostersLockedAt: 1 }, [dv({ scheduledMatches: 3, slotMode: true, slotDrawn: true })]).teams).toEqual([]);
  });
  it('② 空組（核准 0、沒有賽程）不擋鎖定；全部都是空組仍要補滿', () => {
    expect(needs({}, [dv(), dv({ approvedCount: 0, entryCount: 0 })]).teams).toEqual(['hostNeedLock']);
    expect(needs({}, [dv({ approvedCount: 0, entryCount: 0 })]).teams).toEqual(['hostNeedSlots']);
  });
  it('② 上方沒有發布鈕（canPublish=false：下架、退賽處理中）就不列發布，改列下一步', () => {
    expect(needs({ status: 'draft' }, [dv()], null, null, false).teams).toEqual(['hostNeedLock']);
    expect(needs({ status: 'draft' }, [dv()], null, null, true).teams).toEqual(['hostNeedPublish']);
  });
  it('③ 只列產生賽程（不再列鎖定、抽籤）', () => {
    expect(needs({}, [dv()]).schedule).toEqual(['hostNeedSchedule']);
    expect(needs({}, [dv({ scheduledMatches: 3 })]).schedule).toEqual([]);
    expect(needs({ rostersLockedAt: 1 }, [dv({ scheduledMatches: 3, slotMode: true, slotDrawn: false })]).schedule).toEqual([]);
  });
  it('④ 只列排記分員；排滿就算完成，草稿不再寫發布', () => {
    const divisions = [dv({ scheduledMatches: 1 })];
    expect(needs({ status: 'draft' }, divisions, null, ms(['a0'])).publish).toEqual(['hostNeedScorers']);
    expect(needs({ status: 'draft' }, divisions, [scorer(['a0'])], ms(['a0'])).publish).toEqual([]);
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
