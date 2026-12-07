/**
 * 俱樂部成員背號檢查（站長 12-06，顧問 §3.1323）：本人改背號的格式限制、同俱樂部重號判斷。
 * 只看已載入的 team.memberMatchData，不另讀資料；最後把關在 Callable（JERSEY_TAKEN）。
 */
import { parseJersey } from '@/features/competitions/data/jersey';
import type { TeamDoc } from '../../data/types';

export const JERSEY_FORMAT_ERROR = '背號請填 0～999';

export function jerseyTakenMessage(key: string): string {
  return `背號 ${key} 已有成員使用`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 比對用的背號鍵：空白或「-」回 ''；parseJersey 認得的（0～999、可帶 #、全形數字）回去前導零的數字字串；
 * 其他全數字字串去前導零；其餘回去頭尾空白的原字串。
 */
export function normalizeClubJerseyKey(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text || text === '-') return '';
  const parsed = parseJersey(text);
  if (parsed !== null) return String(parsed);
  if (/^[0-9]+$/.test(text)) return text.replace(/^0+(?=\d)/, '');
  return text;
}

/** 本人路徑的背號格式：空白＝不要背號；其他須 parseJersey 認得（0～999 整數）。 */
export function isSelfJerseyInputValid(raw: string): boolean {
  const text = String(raw ?? '').trim();
  return text === '' || parseJersey(text) !== null;
}

/** 本人路徑送出的背號：空白回 ''，否則回去前導零的數字字串（"07" → "7"）。格式不符回 null。 */
export function selfJerseyValueOf(raw: string): string | null {
  const text = String(raw ?? '').trim();
  if (text === '') return '';
  const parsed = parseJersey(text);
  return parsed === null ? null : String(parsed);
}

/** memberMatchData 單筆紀錄的背號（欄位順序同 getMemberMatchData：jerseyNumber → jerseyNo → shirtNumber → number）。 */
function recordJersey(rec: Record<string, unknown>): string {
  for (const field of ['jerseyNumber', 'jerseyNo', 'shirtNumber', 'number']) {
    const value = rec[field];
    if (value == null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return '';
}

/**
 * 新背號是否已被同俱樂部其他成員使用。
 * - 背號沒改（正規化後與原值相同）或清空：不檢查，回 null。
 * - excludeKeys：被編輯者本人的 memberMatchData 鍵（users 文件代號與 uid 欄位都要給）。
 * - currentKeys：現任成員（名單上每一列，含幹部）的所有鍵；不在其中的項目（已離隊成員留下的舊背號）略過（站長 12-06）。
 * - 俱樂部允許重複背號（allowDupJersey 缺值或 true）：不檢查，回 null。
 * 撞號回正規化後的背號（給紅字用），否則 null。
 */
export function findClubJerseyConflict(
  team: TeamDoc,
  nextRaw: string,
  initialRaw: string,
  excludeKeys: readonly string[],
  currentKeys: ReadonlySet<string>,
): string | null {
  if (team.allowDupJersey !== false) return null;
  const next = normalizeClubJerseyKey(nextRaw);
  if (!next || next === normalizeClubJerseyKey(initialRaw)) return null;
  const map = team.memberMatchData;
  if (!isRecord(map)) return null;
  const excluded = new Set(excludeKeys.map((key) => String(key ?? '').trim()).filter(Boolean));
  for (const [key, rec] of Object.entries(map)) {
    if (excluded.has(key) || !currentKeys.has(key) || !isRecord(rec)) continue;
    if (normalizeClubJerseyKey(recordJersey(rec)) === next) return next;
  }
  return null;
}
