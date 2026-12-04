import type { StaffAssignment } from './types';
import type { StaffViewerKind } from './staff-assign';

export const COHOST_MAX = 5;

export interface CoHostItem { uid: string; name: string; self: boolean }

/** roles 含 'coHost' 的人；依 list 原順序（呼叫端已排序）；名字取 names.get(uid)，沒有就用 fallback。self = uid === selfUid。 */
export function coHostList(
  list: readonly StaffAssignment[],
  names: ReadonlyMap<string, string>,
  selfUid: string,
  fallback: string,
): CoHostItem[] {
  const out: CoHostItem[] = [];
  for (const row of list) {
    if (!row.roles.includes('coHost')) continue;
    out.push({
      uid: row.uid,
      name: names.get(row.uid) ?? fallback,
      self: row.uid === selfUid,
    });
  }
  return out;
}

/** 主辦才能增減：viewer === 'host' 且 staffOpen 且 endedAt == null。 */
export function canManageCoHosts(input: {
  viewer: StaffViewerKind | null;
  staffOpen: boolean;
  endedAt: number | null;
}): boolean {
  return input.viewer === 'host' && input.staffOpen && input.endedAt == null;
}

/** 選人要排除的 uid：自己＋名單中 roles 含 'host' 或 'coHost' 的人；去重、保持順序。 */
export function pickerExclude(selfUid: string, list: readonly StaffAssignment[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (uid: string): void => {
    if (!uid || seen.has(uid)) return;
    seen.add(uid);
    out.push(uid);
  };
  push(selfUid);
  for (const row of list) {
    if (row.roles.includes('host') || row.roles.includes('coHost')) push(row.uid);
  }
  return out;
}

/** 還能加幾位：Math.max(0, max - count)。 */
export function coHostRemaining(count: number, max: number = COHOST_MAX): number {
  return Math.max(0, max - count);
}
