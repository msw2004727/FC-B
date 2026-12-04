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
