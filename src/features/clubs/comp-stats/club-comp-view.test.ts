// 第二期：俱樂部層級賽事數據解析、勝率、個人榜（計畫書 v2.1 §5.1、§5.2）。
import { describe, expect, it } from 'vitest';
import { buildLeaders, clubWinRate, hasCompRecord, parseClubCompStats } from './club-comp-view';

describe('parseClubCompStats', () => {
  it('墓碑（deleted===true）、不存在、壞形狀一律回 null', () => {
    expect(parseClubCompStats({ deleted: true, club: { mp: 3, w: 1 }, comps: [{ cid: 'c', name: 'x' }] })).toBeNull();
    expect(parseClubCompStats(null)).toBeNull();
    expect(parseClubCompStats(undefined)).toBeNull();
    expect(parseClubCompStats([])).toBeNull();
    expect(parseClubCompStats('x')).toBeNull();
  });

  it('只留有限數字；卡片缺 cid 的略過；st 只有 active／ended；incomplete 只認 1', () => {
    const s = parseClubCompStats({
      club: { mp: 4, w: 2, bad: 'x', nan: Number.NaN, inf: Infinity },
      comps: [
        { cid: 'c1', name: '盃', st: 'active', rank: 2, champ: 1, mp: 2, w: 1, d: 1, l: 0, gf: 3, ga: 1, endedMs: null },
        { name: '缺 cid' },
        { cid: 'c2', st: 'weird', rank: 'x', champ: 2, mp: 'x' },
        'junk',
      ],
      active: [{ cid: 'c1', name: '盃' }, { name: '缺 cid' }],
      incomplete: true,
    });
    expect(s).not.toBeNull();
    expect(s?.club).toEqual({ mp: 4, w: 2 });
    expect(s?.comps.map((c) => c.cid)).toEqual(['c1', 'c2']);
    expect(s?.comps[1]).toMatchObject({ st: 'ended', rank: null, champ: 0, mp: 0, name: '' });
    expect(s?.active).toEqual([{ cid: 'c1', name: '盃' }]);
    expect(s?.incomplete).toBe(false);
    expect(parseClubCompStats({ incomplete: 1 })?.incomplete).toBe(true);
  });
});

describe('hasCompRecord / clubWinRate', () => {
  it('沒有卡片也沒有參賽數＝沒有紀錄', () => {
    expect(hasCompRecord(null)).toBe(false);
    expect(hasCompRecord(parseClubCompStats({ club: {} }))).toBe(false);
    expect(hasCompRecord(parseClubCompStats({ club: { comps: 1 } }))).toBe(true);
  });

  it('勝率＝w÷mp 四捨五入；mp=0 回 null', () => {
    expect(clubWinRate(parseClubCompStats({ club: { mp: 12, w: 7 } }))).toBe(58);
    expect(clubWinRate(parseClubCompStats({ club: { mp: 0, w: 0 } }))).toBeNull();
    expect(clubWinRate(null)).toBeNull();
  });

  it('壞值防護：負數丟棄、勝率上限 100、只有 mp 也算有紀錄', () => {
    const s = parseClubCompStats({
      club: { mp: 5, w: -3, gf: -1 },
      comps: [{ cid: 'c1', mp: -2, rank: 0, endedMs: Number.NaN }],
    });
    expect(s?.club.w).toBeUndefined();
    expect(s?.club.gf).toBeUndefined();
    expect(s?.comps[0]).toMatchObject({ mp: 0, rank: null, endedMs: null });
    expect(clubWinRate(s)).toBe(0);
    expect(clubWinRate(parseClubCompStats({ club: { mp: 5, w: 10 } }))).toBe(100);
    expect(hasCompRecord(parseClubCompStats({ club: { mp: 3, w: 2 } }))).toBe(true);
  });
});

describe('buildLeaders', () => {
  it('前 3 名、0 不列、同分依名字、缺代號當 0', () => {
    const rows = [
      { name: '丙', stats: { g: 2 } },
      { name: '甲', stats: { g: 5 } },
      { name: '乙', stats: { g: 2 } },
      { name: '丁', stats: { g: 0 } },
      { name: '戊', stats: {} },
      { name: '己', stats: { g: 1 } },
    ];
    expect(buildLeaders(rows, 'g')).toEqual([
      { name: '甲', value: 5 },
      { name: '乙', value: 2 },
      { name: '丙', value: 2 },
    ]);
    expect(buildLeaders(rows, 'reg')).toEqual([]);
  });
});
