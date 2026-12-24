// 會員文件寫入 payload（照 A `FirebaseService.createOrUpdateUser`）與 Rules 對照守門；純函式，無 I/O。
// 由 user-doc-sync.ts 使用；A 對照測試 user-doc-payload.oracle.test.ts、Rules 對照測試 user-doc-payload.rules-parity.test.ts。

import { assertAllowedFields } from './write-guard';

/** 會員資料讀取強化：A 新會員文件欄位（順序照 A `userData`），私密欄位改寫私密子文件不落根；仍是 Rules `userRootCreateAllowedKeys()` 的子集合。 */
export const USER_DOC_CREATE_FIELDS = [
  'uid', 'lineUserId', 'displayName', 'pictureUrl',
  'role', 'exp', 'level',
  'gender', 'birthday', 'region', 'sports', 'teamId', 'teamName', 'titleBig', 'titleNormal',
  'totalGames', 'completedGames', 'attendanceRate', 'badgeCount',
  'createdAt', 'lastLogin',
] as const;

/** 會員資料讀取強化：四欄改寫私密子文件，本清單為更嚴的子集合；其餘逐字對照 FC firestore.rules `userRootCreateAllowedKeys()`（legacy 遷移是建立文件，受這份清單限制）。 */
export const USER_ROOT_CREATE_RULES_FIELDS = [
  'uid', 'lineUserId', 'displayName', 'photoURL', 'pictureUrl',
  'role', 'exp', 'level',
  'gender', 'birthday', 'region', 'sports',
  'teamId', 'teamName', 'teamIds', 'teamNames',
  'titleBig', 'titleNormal',
  'totalGames', 'completedGames', 'attendanceRate', 'badgeCount',
  'profileCompleted',
  'createdAt', 'lastLogin', 'updatedAt',
  'termsAcceptedAt', 'privacyAcceptedAt', 'termsVersion', 'privacyVersion', 'legalAcceptedSource',
  'favorites', 'socialLinks', 'lineNotify', 'stealth',
] as const;

/** 已存在文件的登入更新欄位；逐字對照 Rules `isSafeLoginUpdate()` 的 hasOnly。 */
export const USER_DOC_LOGIN_UPDATE_FIELDS = ['displayName', 'pictureUrl', 'lastLogin'] as const;

/** 照 A：距上次 lastLogin 超過 10 分鐘才更新。 */
export const LAST_LOGIN_REFRESH_MS = 10 * 60 * 1000;

export interface LineLoginProfile {
  userId: string;
  displayName: string | null;
  pictureUrl: string | null;
  email: string | null;
  /** 名稱頭像來源：getProfile＝LINE 回傳的真資料；idToken＝退回 ID token（名稱可能是預設值）。省略視為 getProfile。 */
  source?: 'getProfile' | 'idToken';
}

export class UserDocSyncError extends Error {
  readonly reason: string;
  readonly cause: unknown;
  constructor(reason: string, cause?: unknown) {
    super(`[user-doc-sync] ${reason}`);
    this.name = 'UserDocSyncError';
    this.reason = reason;
    this.cause = cause;
  }
}

type Data = Record<string, unknown>;

/** 照 A：LINE 名稱 trim 後為空就用 userId；pictureUrl／email 假值一律 null。 */
export function normalizeLineProfile(profile: LineLoginProfile): {
  displayName: string;
  pictureUrl: string | null;
  email: string | null;
} {
  const name = typeof profile.displayName === 'string' ? profile.displayName.trim() : '';
  return {
    displayName: name || profile.userId,
    pictureUrl: profile.pictureUrl || null,
    email: profile.email || null,
  };
}

/** A 新建分支的 payload（createdAt／lastLogin 為 serverTimestamp）。 */
export function buildNewUserDoc(uid: string, profile: LineLoginProfile, ts: unknown): Data {
  const n = normalizeLineProfile(profile);
  // 會員資料讀取強化：建檔 payload 不含私密欄位；LINE email 由 user-doc-sync 寫入私密子文件。
  return {
    uid, lineUserId: profile.userId,
    displayName: n.displayName, pictureUrl: n.pictureUrl,
    role: 'user', exp: 0, level: 1,
    gender: null, birthday: null, region: null, sports: null,
    teamId: null, teamName: null, titleBig: null, titleNormal: null,
    totalGames: 0, completedGames: 0, attendanceRate: 0, badgeCount: 0,
    createdAt: ts, lastLogin: ts,
  };
}

/** Apple 新會員的預設暱稱；首次登入視窗會請本人改掉。 */
export const APPLE_MEMBER_NAME = '新會員';

/** Apple 會員的新建 payload：同 buildNewUserDoc，但沒有 lineUserId 與 pictureUrl 這兩個欄位。 */
export function buildAppleUserDoc(uid: string, ts: unknown): Data {
  const doc = buildNewUserDoc(uid, { userId: uid, displayName: APPLE_MEMBER_NAME, pictureUrl: null, email: null }, ts);
  delete doc['lineUserId'];
  delete doc['pictureUrl'];
  return doc;
}

/**
 * 舊文件帶俱樂部（teamId 是非空字串，或 teamIds 是非空陣列）。Rules 建立條件要求 teamId 為 null、teamIds 為空，
 * 前端自動遷移不能丟掉俱樂部資料硬建，判定不可自動遷移（健檢 C1-03；帶俱樂部的由後端代遷另案）。
 */
export function legacyHasTeam(legacy: Data): boolean {
  return (typeof legacy.teamId === 'string' && legacy.teamId !== '')
    || (Array.isArray(legacy.teamIds) && legacy.teamIds.length > 0);
}

/**
 * A legacy 遷移分支的 payload（set merge）。
 * 與 A 的刻意差異（健檢 C1-03）：舊文件沒有俱樂部時（teamId 缺欄／null／空字串、teamIds 缺欄／null／空陣列）
 * 補 `teamId: null`、`teamIds: []`，符合 Rules 建立條件；帶俱樂部的值照抄，由守門（legacyHasTeam／assertUserRootCreate）擋下。
 */
export function buildLegacyMigration(legacy: Data, uid: string, profile: LineLoginProfile, ts: unknown): Data {
  const n = normalizeLineProfile(profile);
  const payload: Data = {
    ...legacy,
    uid, lineUserId: profile.userId,
    displayName: n.displayName || legacy.displayName || uid,
    pictureUrl: n.pictureUrl,
    lastLogin: ts,
  };
  // 會員資料讀取強化：遷移時私密欄位不寫回根文件，改由 user-doc-sync 寫入私密子文件。
  delete payload['email'];
  delete payload['phone'];
  delete payload['companions'];
  delete payload['eduChildren'];
  if (!legacy.createdAt) payload.createdAt = ts;
  if (legacy.teamId === undefined || legacy.teamId === null || legacy.teamId === '') payload.teamId = null;
  if (legacy.teamIds === undefined || legacy.teamIds === null
    || (Array.isArray(legacy.teamIds) && legacy.teamIds.length === 0)) payload.teamIds = [];
  return payload;
}

function toMillis(value: unknown): number {
  const fn = (value as { toMillis?: unknown } | null | undefined)?.toMillis;
  return typeof fn === 'function' ? Number((fn as () => number).call(value)) || 0 : 0;
}

/** A 已存在分支的 payload：displayName、pictureUrl 一律帶；lastLogin 超過 10 分鐘才帶。 */
export function buildLoginUpdate(existing: Data, profile: LineLoginProfile, nowMs: number, ts: unknown): Data {
  const n = normalizeLineProfile(profile);
  const updates: Data = { displayName: n.displayName, pictureUrl: n.pictureUrl };
  if (nowMs - toMillis(existing.lastLogin) > LAST_LOGIN_REFRESH_MS) updates.lastLogin = ts;
  return updates;
}

/**
 * B 已存在分支實際送出的更新（審查 P3-2，與 A 的刻意差異）：名稱頭像只用真的 getProfile 結果更新；
 * 退回 ID token（名稱可能是 'LINE User' 預設值）時只補 lastLogin；getProfile 名稱空白時保留既有名稱，不用 uid 覆寫。
 * 其餘照 A `buildLoginUpdate`。新建時的後備仍照 A。
 */
export function buildExistingLoginUpdate(existing: Data, profile: LineLoginProfile, nowMs: number, ts: unknown): Data {
  if (profile.source === 'idToken') return buildLastLoginUpdate(existing, nowMs, ts);
  const updates = buildLoginUpdate(existing, profile, nowMs, ts);
  if (!(typeof profile.displayName === 'string' && profile.displayName.trim())) delete updates.displayName;
  return updates;
}

/** 沒有 LINE profile 的進站（Auth 還原）：只補 lastLogin，條件同 A（超過 10 分鐘）。 */
export function buildLastLoginUpdate(existing: Data, nowMs: number, ts: unknown): Data {
  return nowMs - toMillis(existing.lastLogin) > LAST_LOGIN_REFRESH_MS ? { lastLogin: ts } : {};
}

/** A 這時仍會送一次內容相同的 update；B 省掉這次寫入（結果相同）。 */
export function isNoopLoginUpdate(existing: Data, updates: Data): boolean {
  return Object.keys(updates).every(
    (key) => key !== 'lastLogin' && Object.prototype.hasOwnProperty.call(existing, key) && existing[key] === updates[key],
  );
}

/**
 * 寫入前對照 Rules `isSafeUserRootCreate()`：欄位白名單＋值限制＋型別；不符就不送（避免必被拒的寫入）。
 * createdAt 必填且必須是本次 serverTimestamp（審查 P3-5）：文件若其實已存在（例如離線快取誤判不存在），
 * setDoc 會變成 update，而改動 createdAt 被所有 update 路徑拒絕（含 super_admin 的 isSafeSuperAdminUserUpdate），
 * 所以「只建立、不覆寫」由這條斷言明確保證，不靠呼叫端剛好帶了 createdAt。
 */
export function assertUserRootCreate(payload: Data, uid: string, ts: unknown, allowed: readonly string[]): void {
  try {
    assertAllowedFields('users.create', payload, allowed);
  } catch (err) {
    throw new UserDocSyncError('create-fields-not-allowed', err);
  }
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(payload, key);
  const bad: string[] = [];
  if (payload.uid !== uid) bad.push('uid');
  if (typeof payload.displayName !== 'string' || !payload.displayName) bad.push('displayName');
  if (has('lineUserId') && payload.lineUserId !== uid) bad.push('lineUserId');
  if (has('role') && payload.role !== 'user') bad.push('role');
  if (has('exp') && payload.exp !== 0) bad.push('exp');
  if (has('level') && payload.level !== 1) bad.push('level');
  if (payload.createdAt !== ts) bad.push('createdAt');
  // Rules `request.resource.data.teamId == null` 直接取欄位：缺欄也被拒，所以必填（值另由 CREATE_TYPE_RULES 檢查）。
  if (!has('teamId')) bad.push('teamId');
  for (const key of ['lastLogin', 'updatedAt']) {
    if (has(key) && payload[key] !== ts) bad.push(key);
  }
  if (bad.length > 0) throw new UserDocSyncError(`create-values-not-allowed:${bad.join(',')}`);
  const badTypes = findCreateTypeViolations(payload);
  if (badTypes.length > 0) throw new UserDocSyncError(`create-types-not-allowed:${badTypes.join(',')}`);
}

const isMap = (v: unknown): boolean =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const isStringOrNull = (v: unknown): boolean => v === null || typeof v === 'string';
const isListOrNull = (v: unknown): boolean => v === null || Array.isArray(v);

/**
 * 逐欄對照 Rules `isSafeUserRootCreate()` 的型別條件（欄位有出現才檢查，同 Rules 的 `!(k in data) || …`）。
 * teamId 只能是 null（缺欄另由 assertUserRootCreate 擋）、teamIds 只能是空陣列：對照 Rules `teamId == null`、`teamIds == []`
 * （取代原本的「字串或 null／list 或 null」，健檢 C1-03：Rules 已收緊、前端守門落後）。
 */
const CREATE_TYPE_RULES: Readonly<Record<string, (v: unknown) => boolean>> = {
  photoURL: isStringOrNull, pictureUrl: isStringOrNull, phone: isStringOrNull, email: isStringOrNull,
  gender: isStringOrNull, birthday: isStringOrNull, region: isStringOrNull, sports: isStringOrNull,
  teamId: (v) => v === null, teamName: isStringOrNull, titleBig: isStringOrNull, titleNormal: isStringOrNull,
  teamIds: (v) => Array.isArray(v) && v.length === 0,
  teamNames: isListOrNull, companions: isListOrNull, eduChildren: isListOrNull,
  totalGames: Number.isInteger, completedGames: Number.isInteger, badgeCount: Number.isInteger,
  attendanceRate: (v) => typeof v === 'number',
  profileCompleted: (v) => typeof v === 'boolean',
  stealth: (v) => v === null || typeof v === 'boolean',
  favorites: (v) => v === null || isMap(v) || Array.isArray(v),
  socialLinks: (v) => v === null || isMap(v),
  lineNotify: (v) => v === null || isMap(v),
};

/** payload 裡型別不符 Rules 建立條件的欄位（Flash 審查 P2-2）。 */
export function findCreateTypeViolations(payload: Data): string[] {
  return Object.keys(CREATE_TYPE_RULES).filter(
    (key) => Object.prototype.hasOwnProperty.call(payload, key) && !CREATE_TYPE_RULES[key]!(payload[key]),
  );
}
