// 名單頁的補資料提醒（站長 12-09）：從本隊私密欄算出每位球員要留意什麼，以及主辦審核要看的人數。
import { describe, expect, it } from 'vitest';
import type { RosterPrivateOfEntry } from './types';
import { rosterAttnCounts, rosterAttnOf } from './roster-attn';

function priv(over: Partial<RosterPrivateOfEntry> = {}): RosterPrivateOfEntry {
  return {
    id: 'pl_1', uid: 'u1', note: null,
    isMinor: false, guardianConsent: null, hasRealName: false, ageEligible: null, ageUnknown: false, source: 'bulk-club',
    ...over,
  };
}

describe('rosterAttnOf', () => {
  it('讀不到私密欄或已去識別就沒有提醒', () => {
    expect(rosterAttnOf(undefined, { requireRealName: true })).toEqual([]);
    expect(rosterAttnOf(priv({ removed: true, ageEligible: false, isMinor: true, guardianConsent: false }), { requireRealName: true })).toEqual([]);
  });

  it('批量加入的未成年、還沒勾監護人同意 → minor；勾了就沒有', () => {
    expect(rosterAttnOf(priv({ isMinor: true, guardianConsent: false }), { requireRealName: false })).toEqual(['minor']);
    expect(rosterAttnOf(priv({ isMinor: true, guardianConsent: true, hasRealName: true }), { requireRealName: true })).toEqual([]);
  });

  it('生日不明 → birthdayMissing，不另標 minor', () => {
    expect(rosterAttnOf(priv({ isMinor: true, guardianConsent: false, ageUnknown: true }), { requireRealName: false })).toEqual(['birthdayMissing']);
  });

  it('年齡不符任何來源都標；要求真名而沒填 → realName（未成年待補時不重複）', () => {
    expect(rosterAttnOf(priv({ source: 'proxy', ageEligible: false }), { requireRealName: false })).toEqual(['ageMismatch']);
    expect(rosterAttnOf(priv({ ageEligible: false }), { requireRealName: true })).toEqual(['ageMismatch', 'realName']);
    expect(rosterAttnOf(priv({ isMinor: true, guardianConsent: false }), { requireRealName: true })).toEqual(['minor']);
  });

  it('不是批量加入的列只看年齡不符（其他由既有流程處理）', () => {
    expect(rosterAttnOf(priv({ source: 'self', isMinor: true, guardianConsent: null }), { requireRealName: true })).toEqual([]);
    expect(rosterAttnOf(priv({ source: null, ageUnknown: true }), { requireRealName: false })).toEqual([]);
  });
});

describe('rosterAttnCounts', () => {
  it('數年齡不符與未成年待補同意（生日不明不算未成年）', () => {
    const rows = [
      priv({ id: 'a', ageEligible: false }),
      priv({ id: 'b', isMinor: true, guardianConsent: false }),
      priv({ id: 'c', isMinor: true, guardianConsent: false, ageEligible: false }),
      priv({ id: 'd', isMinor: true, guardianConsent: false, ageUnknown: true }),
      priv({ id: 'e', isMinor: true, guardianConsent: true }),
      priv({ id: 'f', removed: true, ageEligible: false, isMinor: true, guardianConsent: false }),
    ];
    expect(rosterAttnCounts(rows, { requireRealName: false })).toEqual({ ageMismatch: 2, minorPending: 2, realNameMissing: 0 });
  });
  it('要求真名的組別另數待補真名：任何來源都算，不重算未成年待補同意的人，已移除不算', () => {
    const rows = [
      priv({ id: 'a', hasRealName: false }),
      priv({ id: 'b', hasRealName: false, source: 'self' }),
      priv({ id: 'c', hasRealName: false, isMinor: true, guardianConsent: false }),
      priv({ id: 'd', hasRealName: true }),
      priv({ id: 'e', hasRealName: false, removed: true }),
    ];
    expect(rosterAttnCounts(rows, { requireRealName: true }).realNameMissing).toBe(2);
    expect(rosterAttnCounts(rows, { requireRealName: false }).realNameMissing).toBe(0);
  });
});
