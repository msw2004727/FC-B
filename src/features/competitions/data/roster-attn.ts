// 名單頁的補資料提醒（站長 12-09：批量新增照樣加入，名單列標出要補什麼；主辦審核看人數）。
// 只讀本隊私密欄已有的旗標；年齡數字、生日、真名內容都不進畫面。
import { BULK_ATTN_ORDER } from './bulk-roster';
import type { CpBulkAttn } from './cp-callables';
import type { RosterPrivateOfEntry } from './types';

/** 與後端 entry.ts BULK_SOURCES 一致：只有這三種來源能在名單內補真名與監護人同意。 */
const BULK_SOURCES: readonly string[] = ['bulk-club', 'bulk-group', 'manual-pick'];

export function isBulkSource(source: string | null | undefined): boolean {
  return !!source && BULK_SOURCES.includes(source);
}

function minorPending(row: RosterPrivateOfEntry): boolean {
  return !row.removed && isBulkSource(row.source) && row.isMinor === true && !row.ageUnknown && row.guardianConsent !== true;
}

/** 這位球員要留意的地方（順序同結果畫面）。年齡不符任何來源都標；其餘只標批量加入的列。 */
export function rosterAttnOf(row: RosterPrivateOfEntry | undefined, opts: { requireRealName: boolean }): CpBulkAttn[] {
  if (!row || row.removed) return [];
  const codes = new Set<CpBulkAttn>();
  const bulk = isBulkSource(row.source);
  if (bulk && row.ageUnknown) codes.add('birthdayMissing');
  if (minorPending(row)) codes.add('minor');
  if (row.ageEligible === false) codes.add('ageMismatch');
  if (bulk && opts.requireRealName && !row.hasRealName && !codes.has('minor')) codes.add('realName');
  return BULK_ATTN_ORDER.filter((code) => codes.has(code));
}

export interface RosterAttnCounts { ageMismatch: number; minorPending: number; realNameMissing: number }

/**
 * 主辦審核要看的人數：年齡不符、未成年待補監護人同意、待補真名（站長 12-10：要求真名的組別缺真名改只提醒）。
 * 待補真名不重算未成年待補同意的人（那些人本來就要補真名）；任何來源都算（確認名單原本對所有列檢查）。
 */
export function rosterAttnCounts(rows: readonly RosterPrivateOfEntry[], opts: { requireRealName: boolean }): RosterAttnCounts {
  return {
    ageMismatch: rows.filter((row) => !row.removed && row.ageEligible === false).length,
    minorPending: rows.filter(minorPending).length,
    realNameMissing: opts.requireRealName
      ? rows.filter((row) => !row.removed && row.hasRealName === false && !minorPending(row)).length
      : 0,
  };
}
