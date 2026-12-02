// 主辦卡進度列（籤位模型 S0，顧問 §3.1111）：四項判斷、記分員覆蓋、顯示與另讀條件、畫面。
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StaffAssignment } from '../data/types';
import { HostProgress, HostProgressTip, hostProgressNeedsStaff, hostProgressOf, hostProgressShown, scorersCover } from './host-progress';

afterEach(() => cleanup());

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

describe('HostProgress 畫面', () => {
  it('完成畫打勾、未完成畫空圈；看得到短字，讀屏讀隱藏的「全名：狀態」', () => {
    const label = (k: string) => ({
      progAria: '準備進度', progDone: '已完成', progTodo: '尚未完成',
      prog_info: '資料封面', prog_info_full: '賽事資料＋封面',
      prog_teams: '組別隊數', prog_teams_full: '組別與隊數',
    } as Record<string, string>)[k] ?? k;
    render(<HostProgress items={[{ key: 'info', done: true }, { key: 'teams', done: false }]} label={label} open="teams" onPick={() => {}} />);
    expect(document.querySelector('ol.d2-prog')?.getAttribute('aria-label')).toBe('準備進度');
    const rows = [...document.querySelectorAll('ol.d2-prog > li')];
    expect(rows.map((li) => li.querySelector('span[aria-hidden="true"]')?.textContent)).toEqual(['資料封面', '組別隊數']);
    expect(rows.map((li) => li.querySelector('.d2-prog__sr')?.textContent)).toEqual(['賽事資料＋封面：已完成', '組別與隊數：尚未完成']);
    expect(rows.every((li) => !li.hasAttribute('aria-label'))).toBe(true);
    expect(rows[0]?.classList.contains('is-done')).toBe(true);
    expect(rows[0]?.querySelector('svg path')).not.toBeNull();
    expect(rows[1]?.querySelector('svg path')).toBeNull();
    expect(rows.map((li) => li.querySelector('button.d2-prog__btn')?.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
  });
});

describe('HostProgressTip 點外面', () => {
  it('點進度列的項目不算外面（交給按鈕自己切換；真機監聽器之間會先重繪，先關會讓同一項又打開）；點氣泡裡面不關；點其他地方關', async () => {
    const onClose = vi.fn();
    const label = (k: string) => k;
    render(
      <nav>
        <HostProgress items={[{ key: 'info', done: false }]} label={label} open="info" onPick={() => {}} />
        <HostProgressTip itemKey="info" label={label} onClose={onClose} />
      </nav>,
    );
    await new Promise((r) => setTimeout(r, 30)); // 等 document 監聽掛上
    fireEvent.click(document.querySelector('ol.d2-prog .d2-prog__btn')!);
    fireEvent.click(document.querySelector('.d2-prog__tip p')!);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
