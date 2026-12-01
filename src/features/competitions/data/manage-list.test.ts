import { describe, expect, it } from 'vitest';
import { competition, NOW } from '../testing/screen-fixtures';
import { MANAGE_TABS, manageMeta, managePill, manageTabOf, sortManage, type ManageItem } from './manage-list';
import type { CompetitionDoc } from './types';

const DAY = 86_400_000;

function item(partial: Partial<CompetitionDoc>, via: ManageItem['via'] = 'host'): ManageItem {
  return { doc: competition(partial), via };
}

// 招募中：還沒截止；預熱：截止後首場前；進行中：首場後；已結束：endedAt 或整場取消。
const recruit = { regOpenAt: NOW - DAY, regCloseAt: NOW + DAY, firstMatchAt: NOW + 3 * DAY, lastMatchAt: NOW + 9 * DAY };
const warm = { regOpenAt: NOW - 5 * DAY, regCloseAt: NOW - DAY, firstMatchAt: NOW + 2 * DAY, lastMatchAt: NOW + 9 * DAY };
const live = { regOpenAt: NOW - 9 * DAY, regCloseAt: NOW - 5 * DAY, firstMatchAt: NOW - DAY, lastMatchAt: NOW + 9 * DAY };

describe('賽事管理清單（站長 11-30 第 6 項）', () => {
  it('分頁籤：全部／招募中／進行中／已結束／已下架，字用賽事字典既有的 key', () => {
    expect(MANAGE_TABS.map((t) => t.id)).toEqual(['all', 'recruit', 'running', 'done', 'hidden']);
    expect(MANAGE_TABS.map((t) => t.key)).toEqual(['filterAll', 'recruiting', 'phaseLive', 'phaseDone', 'moderateHidden']);
  });

  it('分頁：下架優先；預熱與進行中合在進行中；取消算已結束', () => {
    expect(manageTabOf(competition({ ...live, hidden: true }), NOW)).toBe('hidden');
    expect(manageTabOf(competition(recruit), NOW)).toBe('recruit');
    expect(manageTabOf(competition({ ...recruit, status: 'draft' }), NOW)).toBe('recruit');
    expect(manageTabOf(competition(warm), NOW)).toBe('running');
    expect(manageTabOf(competition(live), NOW)).toBe('running');
    expect(manageTabOf(competition({ ...recruit, status: 'cancelled' }), NOW)).toBe('done');
    expect(manageTabOf(competition({ ...live, endedAt: NOW - 1 }), NOW)).toBe('done');
  });

  it('膠囊：沿用活動管理 status-* 樣式', () => {
    const pill = (p: Partial<CompetitionDoc>) => managePill(competition(p), NOW);
    expect(pill({ ...live, hidden: true })).toEqual({ css: 'expired', key: 'moderateHidden' });
    expect(pill({ ...recruit, status: 'draft' })).toEqual({ css: 'scheduled', key: 'draft' });
    expect(pill({ ...recruit, status: 'cancelled' })).toEqual({ css: 'cancelled', key: 'cancelled' });
    expect(pill({ ...live, status: 'postponed' })).toEqual({ css: 'full', key: 'postponed' });
    expect(pill({ ...live, endedAt: NOW - 1 })).toEqual({ css: 'ended', key: 'phaseDone' });
    expect(pill(live)).toEqual({ css: 'active', key: 'phaseLive' });
    expect(pill(warm)).toEqual({ css: 'upcoming', key: 'statusWarm' });
    expect(pill({ ...recruit, regOpenAt: NOW + DAY, regCloseAt: NOW + 2 * DAY })).toEqual({ css: 'upcoming', key: 'statusSoon' });
    expect(pill(recruit)).toEqual({ css: 'open', key: 'recruiting' });
  });

  it('副標：場地・比賽期間；沒有場地只寫期間', () => {
    expect(manageMeta(competition(recruit))).toMatch(/^示範球場 ・ /);
    expect(manageMeta(competition({ ...recruit, venues: [] }))).not.toContain('・');
  });

  it('排序：以 cid 去重（先到的留下）；真的進行中先放，其餘首場新到舊，同時間照 cid', () => {
    const rows = sortManage([
      item({ id: 'b', ...recruit }),
      item({ id: 'live', ...live }),
      item({ id: 'a', ...recruit }),
      item({ id: 'late', ...recruit, firstMatchAt: NOW + 30 * DAY }),
      item({ id: 'a', ...recruit, name: '重複' }, 'club'),
    ], 'all', NOW);
    expect(rows.map((r) => r.doc.id)).toEqual(['live', 'late', 'a', 'b']);
    expect(rows.find((r) => r.doc.id === 'a')?.via).toBe('host');
  });

  it('階段分頁不含已下架；全部含已下架', () => {
    const list = [item({ id: 'h', ...recruit, hidden: true }), item({ id: 'r', ...recruit })];
    expect(sortManage(list, 'recruit', NOW).map((r) => r.doc.id)).toEqual(['r']);
    expect(sortManage(list, 'all', NOW).map((r) => r.doc.id).sort()).toEqual(['h', 'r']);
  });

  it('已下架分頁：照 hiddenAt 新到舊，缺 hiddenAt 排最後再照首場', () => {
    const rows = sortManage([
      item({ id: 'none_early', ...recruit, hidden: true, hiddenAt: null }),
      item({ id: 'old', ...recruit, hidden: true, hiddenAt: NOW - 5 * DAY }),
      item({ id: 'none_late', ...recruit, firstMatchAt: NOW + 20 * DAY, hidden: true, hiddenAt: null }),
      item({ id: 'new', ...recruit, hidden: true, hiddenAt: NOW - DAY }),
      item({ id: 'shown', ...recruit }),
    ], 'hidden', NOW);
    expect(rows.map((r) => r.doc.id)).toEqual(['new', 'old', 'none_late', 'none_early']);
  });
});
