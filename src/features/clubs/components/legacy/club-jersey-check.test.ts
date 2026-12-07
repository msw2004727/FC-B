import { describe, expect, it } from 'vitest';
import type { TeamDoc } from '../../data/types';
import {
  findClubJerseyConflict,
  isSelfJerseyInputValid,
  normalizeClubJerseyKey,
  selfJerseyValueOf,
} from './club-jersey-check';

const team: TeamDoc = {
  id: 'team-1',
  allowDupJersey: false,
  memberMatchData: {
    other: { jerseyNumber: '10', position: '前鋒' },
    legacy: { jerseyNo: '007' },
    staffFree: { jerseyNumber: ' A1 ' },
    // 本人：users 文件代號與 uid 欄位兩種鍵都可能存在
    'doc-self': { jerseyNumber: '23' },
    'uid-self': { jerseyNumber: '24' },
    broken: 'x',
  },
};

describe('normalizeClubJerseyKey', () => {
  it('全數字去前導零，"07" 與 "7" 相同；空白與「-」為空', () => {
    expect(normalizeClubJerseyKey('07')).toBe('7');
    expect(normalizeClubJerseyKey('7')).toBe('7');
    expect(normalizeClubJerseyKey('000')).toBe('0');
    expect(normalizeClubJerseyKey('0007')).toBe('7');
    expect(normalizeClubJerseyKey('  ')).toBe('');
    expect(normalizeClubJerseyKey('-')).toBe('');
    expect(normalizeClubJerseyKey(' A1 ')).toBe('A1');
  });
});

describe('本人背號格式（parseJersey 規則）', () => {
  it('只收 0～999 整數或空白', () => {
    expect(isSelfJerseyInputValid('')).toBe(true);
    expect(isSelfJerseyInputValid('0')).toBe(true);
    expect(isSelfJerseyInputValid('999')).toBe(true);
    expect(isSelfJerseyInputValid('07')).toBe(true);
    expect(isSelfJerseyInputValid('1000')).toBe(false);
    expect(isSelfJerseyInputValid('abc')).toBe(false);
    expect(isSelfJerseyInputValid('-1')).toBe(false);
    expect(isSelfJerseyInputValid('1.5')).toBe(false);
  });

  it('送出值去前導零；空白送空字串；格式不符回 null', () => {
    expect(selfJerseyValueOf('07')).toBe('7');
    expect(selfJerseyValueOf(' ')).toBe('');
    expect(selfJerseyValueOf('1000')).toBeNull();
  });
});

describe('findClubJerseyConflict', () => {
  const selfKeys = ['doc-self', 'uid-self'];
  const current = new Set(['other', 'legacy', 'staffFree', 'doc-self', 'uid-self', 'broken']);

  it('撞到其他成員回正規化背號；"07" 撞 "007"', () => {
    expect(findClubJerseyConflict(team, '10', '', selfKeys, current)).toBe('10');
    expect(findClubJerseyConflict(team, '07', '', selfKeys, current)).toBe('7');
    expect(findClubJerseyConflict(team, '7', '', selfKeys, current)).toBe('7');
    expect(findClubJerseyConflict(team, 'A1', '', selfKeys, current)).toBe('A1');
  });

  it('本人兩種鍵都排除', () => {
    expect(findClubJerseyConflict(team, '23', '5', selfKeys, current)).toBeNull();
    expect(findClubJerseyConflict(team, '24', '5', selfKeys, current)).toBeNull();
    // 只排除一種鍵時，另一種鍵的舊值會被當成別人
    expect(findClubJerseyConflict(team, '24', '5', ['doc-self'], current)).toBe('24');
  });

  it('背號沒改（含 "07"→"7"）或清空不檢查', () => {
    expect(findClubJerseyConflict(team, '10', '10', selfKeys, current)).toBeNull();
    expect(findClubJerseyConflict(team, '7', '07', selfKeys, current)).toBeNull();
    expect(findClubJerseyConflict(team, '', '10', selfKeys, current)).toBeNull();
  });

  it('只比對現任成員：離隊成員的舊號不擋，現任成員同號仍擋', () => {
    const withLeft: TeamDoc = { ...team, memberMatchData: { ...(team.memberMatchData as object), left: { jerseyNumber: '99' } } };
    expect(findClubJerseyConflict(withLeft, '99', '', selfKeys, current)).toBeNull();
    expect(findClubJerseyConflict(withLeft, '99', '', selfKeys, new Set([...current, 'left']))).toBe('99');
    expect(findClubJerseyConflict(withLeft, '10', '', selfKeys, current)).toBe('10');
  });

  it('沒有 memberMatchData 或沒撞號回 null', () => {
    // 補 allowDupJersey:false，才會走到「沒有 memberMatchData」那條路，不被缺值＝允許提早回 null（Opus 審查 P3-5）。
    expect(findClubJerseyConflict({ id: 't', allowDupJersey: false }, '10', '', [], current)).toBeNull();
    expect(findClubJerseyConflict(team, '11', '', selfKeys, current)).toBeNull();
  });

  it('allowDupJersey 缺值或 true 不檢查；false 才檢查', () => {
    const allowMissing: TeamDoc = { ...team, allowDupJersey: undefined };
    expect(findClubJerseyConflict(allowMissing, '10', '', selfKeys, current)).toBeNull();
    const allowed: TeamDoc = { ...team, allowDupJersey: true };
    expect(findClubJerseyConflict(allowed, '10', '', selfKeys, current)).toBeNull();
    expect(findClubJerseyConflict(team, '10', '', selfKeys, current)).toBe('10');
  });
});
