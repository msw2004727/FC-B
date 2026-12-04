/** 名單文件的背號：0～999 整數才收，其餘（含 null、小數、負數、1000 以上、非數字）一律當沒有背號。 */
export function rosterNumberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 999 ? value : null;
}

/** 背號顯示字串：null 顯示「—」。 */
export function jerseyText(number: number | null): string {
  return number == null ? '—' : String(number);
}

/** 有名字或有背號才算指定了球員。 */
export function hasWho(number: number | null, name: string): boolean {
  return number != null || name !== '';
}

/** 球員顯示：有背號「7 王小明」、沒背號只有名字「王小明」。 */
export function whoLabel(number: number | null, name: string): string {
  return number == null ? name : `${number} ${name}`;
}

/** 背號欄位輸入（設計書 6.3，與後端 callable 同規則）：空白＝null；只收 1～3 位數字（0～999）；其他回 'bad'，不送出。 */
export function jerseyInputOf(raw: string): number | null | 'bad' {
  const s = raw.trim();
  if (s === '') return null;
  if (!/^[0-9]{1,3}$/.test(s)) return 'bad';
  return parseInt(s, 10);
}

/** 俱樂部背號字串解析（設計書 6.1，與後端 functions-cp jersey.ts parseJersey 同規格）。 */
export function parseJersey(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= 999 ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.normalize('NFKC').trim();
  if (s.startsWith('#')) s = s.slice(1).trim();
  if (!/^[0-9]{1,3}$/.test(s)) return null;
  return parseInt(s, 10);
}

/**
 * 俱樂部背號（與後端 functions-cp main-profile.ts clubJerseyOf 同規則）：
 * teams 文件 memberMatchData，鍵依序 users.uid 欄位 → users 文件 id；命中第一個物件就停；
 * 欄位依序 jerseyNumber → jerseyNo → shirtNumber → number，第一個非空值解析失敗即 null。
 */
export function clubJerseyOf(teamData: Record<string, unknown> | null, uidField: string | null, docId: string): number | null {
  const map = teamData?.memberMatchData;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  const keys = [uidField, docId].filter((k, i, a): k is string => typeof k === 'string' && k.length > 0 && a.indexOf(k) === i);
  for (const k of keys) {
    const rec = (map as Record<string, unknown>)[k];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
    for (const f of ['jerseyNumber', 'jerseyNo', 'shirtNumber', 'number']) {
      const v = (rec as Record<string, unknown>)[f];
      if (v == null || String(v).trim() === '') continue;
      return parseJersey(v);
    }
    return null;
  }
  return null;
}
