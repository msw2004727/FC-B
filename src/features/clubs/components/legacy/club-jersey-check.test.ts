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

  it('撞到其他成員回正規化背號；"07" 撞 "007"', () => {
    expect(findClubJerseyConflict(team, '10', '', selfKeys)).toBe('10');
    expect(findClubJerseyConflict(team, '07', '', selfKeys)).toBe('7');
    expect(findClubJerseyConflict(team, '7', '', selfKeys)).toBe('7');
    expect(findClubJerseyConflict(team, 'A1', '', selfKeys)).toBe('A1');
  });

  it('本人兩種鍵都排除', () => {
    expect(findClubJerseyConflict(team, '23', '5', selfKeys)).toBeNull();
    expect(findClubJerseyConflict(team, '24', '5', selfKeys)).toBeNull();
    // 只排除一種鍵時，另一種鍵的舊值會被當成別人
    expect(findClubJerseyConflict(team, '24', '5', ['doc-self'])).toBe('24');
  });

  it('背號沒改（含 "07"→"7"）或清空不檢查', () => {
    expect(findClubJerseyConflict(team, '10', '10', selfKeys)).toBeNull();
    expect(findClubJerseyConflict(team, '7', '07', selfKeys)).toBeNull();
    expect(findClubJerseyConflict(team, '', '10', selfKeys)).toBeNull();
  });

  it('沒有 memberMatchData 或沒撞號回 null', () => {
    expect(findClubJerseyConflict({ id: 't' }, '10', '', [])).toBeNull();
    expect(findClubJerseyConflict(team, '11', '', selfKeys)).toBeNull();
  });
});
