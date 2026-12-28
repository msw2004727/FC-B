/**
 * 後台「站台顯示設定」的開關讀寫（站長 12-09：畫面元素開關都放這頁，純手動）。
 * 資料契約見 `@/data/site-display`：文件 `siteThemes/siteDisplay`，欄位見 SITE_DISPLAY_FIELDS＋`updatedAt`／`updatedBy`。
 * Rules 寫入條件是 isAdmin() 或 admin.themes.entry；畫面能否切換與寫入函式放行用同一判斷（R-IAM-011）。
 */
import type { Firestore } from 'firebase/firestore';
import { tallyWrite } from '@/core/tally';
import { getFirebase as defaultGetFirebase } from '@/data/firebase';
import { loadFirestoreSdk, type FirestoreSdk } from '@/data/firestore-sdk';
import {
  parseSiteDisplay,
  siteDisplayPatch,
  SITE_DISPLAY_COLLECTION,
  SITE_DISPLAY_DOC_ID,
  SITE_DISPLAY_FIELDS,
  type SiteDisplay,
  type SiteDisplayField,
} from '@/data/site-display';
import { assertAllowedFields } from '@/data/write-guard';

/** 入口（選單與頁面同一判斷，照 A DRAWER_MENUS；權限碼沿用原「系統公告管理」，站長 12-09 只改名稱）。 */
export const ANNOUNCEMENTS_ENTRY_PERMISSION = 'admin.announcements.entry';
/** 寫入 siteThemes 的權限碼（Rules `match /siteThemes/{themeId}` 的另一條通道）。 */
export const THEMES_WRITE_PERMISSION = 'admin.themes.entry';

export interface SiteDisplayActor {
  uid: string | null;
  role: string;
  hasPermission(code: string): boolean;
}

function hasUid(actor: SiteDisplayActor | null | undefined): actor is SiteDisplayActor {
  return !!actor && typeof actor.uid === 'string' && actor.uid.length > 0;
}

export function canEnterSiteDisplay(actor: SiteDisplayActor | null | undefined): boolean {
  return hasUid(actor) && actor.hasPermission(ANNOUNCEMENTS_ENTRY_PERMISSION) === true;
}

/** 開關可否切換＝寫入函式是否放行（照 Rules：admin／super_admin 或 admin.themes.entry）。 */
export function canEditSiteDisplay(actor: SiteDisplayActor | null | undefined): boolean {
  if (!canEnterSiteDisplay(actor)) return false;
  return actor!.role === 'admin' || actor!.role === 'super_admin' || actor!.hasPermission(THEMES_WRITE_PERMISSION) === true;
}

export class SiteDisplayWriteError extends Error {
  readonly code: 'permission-denied' | 'invalid-payload';

  constructor(code: SiteDisplayWriteError['code'], message: string) {
    super(message);
    this.name = 'SiteDisplayWriteError';
    this.code = code;
  }
}

export interface SiteDisplayDeps {
  getFirebase?: () => Promise<{ db: Firestore }>;
  loadSdk?: () => Promise<FirestoreSdk>;
}

async function getContext(deps: SiteDisplayDeps): Promise<{ db: Firestore; sdk: FirestoreSdk }> {
  const [{ db }, sdk] = await Promise.all([
    (deps.getFirebase ?? defaultGetFirebase)(),
    (deps.loadSdk ?? loadFirestoreSdk)(),
  ]);
  return { db, sdk };
}

/** 後台讀最新值（不走首頁的分頁快取）。缺欄位用預設值（主題與效果關、光球開）；讀取失敗丟錯，不可當成預設值（否則會誤導站長）。 */
export async function loadSiteDisplay(deps: SiteDisplayDeps = {}): Promise<SiteDisplay> {
  const { db, sdk } = await getContext(deps);
  const snap = await sdk.getDoc(sdk.doc(db, SITE_DISPLAY_COLLECTION, SITE_DISPLAY_DOC_ID));
  return parseSiteDisplay(snap.exists() ? snap.data() : null);
}

/** 權限 → 驗值 → 欄位白名單 → `setDoc(merge)`；一次只切一個開關（開主題時另一個主題一起寫成關，見 siteDisplayPatch）。 */
export async function saveSiteDisplayField(
  field: SiteDisplayField,
  value: boolean,
  actor: SiteDisplayActor | null | undefined,
  deps: SiteDisplayDeps = {},
): Promise<void> {
  if (!canEditSiteDisplay(actor)) {
    throw new SiteDisplayWriteError('permission-denied', 'admin role or admin.themes.entry required');
  }
  if (!(SITE_DISPLAY_FIELDS as readonly string[]).includes(field)) {
    throw new SiteDisplayWriteError('invalid-payload', 'unknown field');
  }
  if (typeof value !== 'boolean') {
    throw new SiteDisplayWriteError('invalid-payload', 'value must be boolean');
  }
  const { db, sdk } = await getContext(deps);
  const payload: Record<string, unknown> = {
    ...siteDisplayPatch(field, value),
    updatedAt: sdk.serverTimestamp(),
    updatedBy: actor!.uid,
  };
  assertAllowedFields('siteDisplay.save', payload, [...SITE_DISPLAY_FIELDS, 'updatedAt', 'updatedBy']);
  await tallyWrite('admin_site_display', () => sdk.setDoc(sdk.doc(db, SITE_DISPLAY_COLLECTION, SITE_DISPLAY_DOC_ID), payload, { merge: true }));
}
