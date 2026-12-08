// 成員搜尋與背號排序（站長 12-08）：純函式。
import { describe, expect, it } from 'vitest';
import type { TeamDoc, TeamRosterRow } from '../../data/types';
import { matchMemberQuery, normalizeMemberQuery, sortMemberRows } from './member-list-query';

function row(uid: string, name: string, missing = false): TeamRosterRow {
  return { uid, name, isMember: true, roles: [], user: { uid, teamIds: ['t'] } as never, labelKey: 'clubs.roster.member', isMissingName: missing };
}

const team: TeamDoc = {
  id: 't',
  _docId: 't',
  name: 'T',
  memberMatchData: {
    a: { jerseyNumber: '10', position: '前鋒' },
    b: { jerseyNumber: '7', position: '中場' },
    c: { jerseyNumber: '', position: '後衛' },
    d: { jerseyNumber: '07', position: 'GK' },
    e: { jerseyNumber: '100', position: '' },
    f: { jerseyNumber: '1', position: '' },
    g: { jerseyNumber: 'A', position: '' },
  },
} as TeamDoc;

const A = row('a', '王小明');
const B = row('b', 'Kevin Lee');
const C = row('c', '陳 大華');
const D = row('d', '林志豪');
const E = row('e', '張三');
const F = row('f', '李四');
const G = row('g', '周五');

describe('normalizeMemberQuery', () => {
  it('全形轉半形、轉小寫、去空白', () => {
    expect(normalizeMemberQuery(' ＫＥＶＩＮ　ｌｅｅ ')).toBe('kevinlee');
    expect(normalizeMemberQuery('１０')).toBe('10');
  });
});

describe('matchMemberQuery', () => {
  it('空字串全部符合', () => {
    expect(matchMemberQuery(team, A, '  ')).toBe(true);
  });
  it('暱稱部分相符、不分大小寫與全形、忽略空白', () => {
    expect(matchMemberQuery(team, A, '小明')).toBe(true);
    expect(matchMemberQuery(team, B, 'kev')).toBe(true);
    expect(matchMemberQuery(team, B, 'ＬＥＥ')).toBe(true);
    expect(matchMemberQuery(team, B, 'kevin lee')).toBe(true);
    expect(matchMemberQuery(team, C, '陳大華')).toBe(true);
  });
  it('位置部分相符；沒有位置不會被「-」比中', () => {
    expect(matchMemberQuery(team, A, '前')).toBe(true);
    expect(matchMemberQuery(team, D, 'gk')).toBe(true);
    expect(matchMemberQuery(team, E, '-')).toBe(false);
  });
  it('純數字比背號且完全相符：10 不中 1、100；07 等於 7；可帶 #、全形', () => {
    expect([A, B, C, D, E, F].filter((r) => matchMemberQuery(team, r, '10')).map((r) => r.uid)).toEqual(['a']);
    expect([A, B, C, D, E, F].filter((r) => matchMemberQuery(team, r, '7')).map((r) => r.uid)).toEqual(['b', 'd']);
    expect([A, B, D].filter((r) => matchMemberQuery(team, r, '07')).map((r) => r.uid)).toEqual(['b', 'd']);
    expect(matchMemberQuery(team, A, '#10')).toBe(true);
    expect(matchMemberQuery(team, A, '１０')).toBe(true);
  });
  it('沒有暱稱的成員不會被「未設定暱稱」比中', () => {
    expect(matchMemberQuery(team, row('x', '', true), '未設定')).toBe(false);
  });
});

describe('sortMemberRows', () => {
  const rows = [A, B, C, D, E, F, G];
  it('預設回原順序的新陣列', () => {
    const out = sortMemberRows(team, rows, 'default');
    expect(out).toEqual(rows);
    expect(out).not.toBe(rows);
  });
  it('背號小→大：數字依數值、同號維持原順序、非數字其後、沒有背號最後', () => {
    expect(sortMemberRows(team, rows, 'jerseyAsc').map((r) => r.uid)).toEqual(['f', 'b', 'd', 'a', 'e', 'g', 'c']);
  });
  it('背號大→小：沒有背號仍在最後、同號仍維持原順序', () => {
    expect(sortMemberRows(team, rows, 'jerseyDesc').map((r) => r.uid)).toEqual(['e', 'a', 'b', 'd', 'f', 'g', 'c']);
  });
});
