/**
 * 後台「系統公告管理」的聖誕風格開關（站長 12-09：純手動，不做日期自動）。
 * 資料契約見 `@/features/seasonal/seasonal-config`：文件 `siteThemes/xmasSeason`，只寫 `enabled`、`updatedAt`、`updatedBy`。
 * Rules 寫入條件是 isAdmin() 或 admin.themes.entry；畫面能否切換與寫入函式放行用同一判斷（R-IAM-011）。
 */
import type { Firestore } from 'firebase/firestore';
import { getFirebase as defaultGetFirebase } from '@/data/firebase';
import { loadFirestoreSdk, type FirestoreSdk } from '@/data/firestore-sdk';
import { assertAllowedFields } from '@/data/write-guard';
import { SEASONAL_COLLECTION, SEASONAL_DOC_ID, SEASONAL_FIELD } from '@/features/seasonal/seasonal-config';

/** 入口（選單與頁面同一判斷，照 A DRAWER_MENUS）。 */
export const ANNOUNCEMENTS_ENTRY_PERMISSION = 'admin.announcements.entry';
/** 寫入 siteThemes 的權限碼（Rules `match /siteThemes/{themeId}` 的另一條通道）。 */
export const THEMES_WRITE_PERMISSION = 'admin.themes.entry';

export interface SeasonalActor {
  uid: string | null;
  role: string;
  hasPermission(code: string): boolean;
}

function hasUid(actor: SeasonalActor | null | undefined): actor is SeasonalActor {
  return !!actor && typeof actor.uid === 'string' && actor.uid.length > 0;
}

export function canEnterAnnouncements(actor: SeasonalActor | null | undefined): boolean {
  return hasUid(actor) && actor.hasPermission(ANNOUNCEMENTS_ENTRY_PERMISSION) === true;
}

/** 開關可否切換＝寫入函式是否放行（照 Rules：admin／super_admin 或 admin.themes.entry）。 */
export function canToggleXmas(actor: SeasonalActor | null | undefined): boolean {
  if (!canEnterAnnouncements(actor)) return false;
  return actor!.role === 'admin' || actor!.role === 'super_admin' || actor!.hasPermission(THEMES_WRITE_PERMISSION) === true;
}

export class SeasonalWriteError extends Error {
  readonly code: 'permission-denied' | 'invalid-payload';

  constructor(code: SeasonalWriteError['code'], message: string) {
    super(message);
    this.name = 'SeasonalWriteError';
    this.code = code;
  }
}

export interface SeasonalDeps {
  getFirebase?: () => Promise<{ db: Firestore }>;
  loadSdk?: () => Promise<FirestoreSdk>;
}

async function getContext(deps: SeasonalDeps): Promise<{ db: Firestore; sdk: FirestoreSdk }> {
  const [{ db }, sdk] = await Promise.all([
    (deps.getFirebase ?? defaultGetFirebase)(),
    (deps.loadSdk ?? loadFirestoreSdk)(),
  ]);
  return { db, sdk };
}

/** 後台讀最新值（不走首頁的分頁快取）。文件不存在或欄位不是 true＝關；讀取失敗丟錯，不可當成關（否則會誤導站長）。 */
export async function loadXmasEnabled(deps: SeasonalDeps = {}): Promise<boolean> {
  const { db, sdk } = await getContext(deps);
  const snap = await sdk.getDoc(sdk.doc(db, SEASONAL_COLLECTION, SEASONAL_DOC_ID));
  return snap.exists() && (snap.data() as Record<string, unknown>)[SEASONAL_FIELD] === true;
}

/** 權限 → 驗值 → 欄位白名單 → `setDoc(merge)`。 */
export async function saveXmasEnabled(
  enabled: boolean,
  actor: SeasonalActor | null | undefined,
  deps: SeasonalDeps = {},
): Promise<void> {
  if (!canToggleXmas(actor)) {
    throw new SeasonalWriteError('permission-denied', 'admin role or admin.themes.entry required');
  }
  if (typeof enabled !== 'boolean') {
    throw new SeasonalWriteError('invalid-payload', 'enabled must be boolean');
  }
  const { db, sdk } = await getContext(deps);
  const payload: Record<string, unknown> = {
    [SEASONAL_FIELD]: enabled,
    updatedAt: sdk.serverTimestamp(),
    updatedBy: actor!.uid,
  };
  assertAllowedFields('seasonal.save', payload, [SEASONAL_FIELD, 'updatedAt', 'updatedBy']);
  await sdk.setDoc(sdk.doc(db, SEASONAL_COLLECTION, SEASONAL_DOC_ID), payload, { merge: true });
}
