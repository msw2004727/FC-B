/**
 * 權限管理頁的讀寫。寫入只走 Callable savePermissionConfig（後端重驗層級、比對內容、寫歷史），前端不直接寫權限文件。
 */
import {
  collection, doc, getCountFromServer, getDocFromServer, getDocsFromServer, limit, orderBy, query, startAfter, where,
  type Query, type QueryDocumentSnapshot,
} from 'firebase/firestore';

import { withSubmitting } from '@/core/submit-guard';
import { CallableError, callFn } from '@/data/callables';
import type { PermissionRoleChange } from '@/data/contract/callables';
import { getFirebase } from '@/data/firebase';
import { EDITABLE_ROLES, ROLES, viewRoleDoc, type GrantView, type RoleDocs, type RoleView } from './perm-model';

// ── 讀 ──

export interface RolesLoad { docs: RoleDocs; /** 不在清單內的層級文件（reviewer 除外）。 */ strangers: string[] }

/** 進頁一次讀完；不開監聽、不吃舊快取。 */
export async function loadRoles(): Promise<RolesLoad> {
  const { db } = await getFirebase();
  const [roles, user] = await Promise.all([
    getDocsFromServer(collection(db, 'rolePermissions')),
    getDocFromServer(doc(db, 'roleActivityCapabilities', 'user')),
  ]);
  const byId = new Map(roles.docs.map(item => [item.id, item.data()]));
  const known = new Set<string>([...ROLES.map(r => r.key), 'reviewer']);
  return {
    docs: Object.fromEntries(EDITABLE_ROLES.map(role =>
      [role, viewRoleDoc(role, role === 'user' ? user.data() : byId.get(role))])),
    strangers: [...byId.keys()].filter(id => !known.has(id)),
  };
}

/**
 * 各層級人數（只用聚合計數，不下載會員）。
 * 沒有 role 欄位的會員算一般用戶：總數減掉有這個欄位的；空值另外補上。
 */
export async function loadRoleCounts(): Promise<Record<string, number>> {
  const { db } = await getFirebase();
  const users = collection(db, 'users');
  const count = async (q: Query): Promise<number> => (await getCountFromServer(q)).data().count;
  const [total, withRole, counts, empty] = await Promise.all([
    count(users), count(query(users, orderBy('role'))),
    Promise.all(ROLES.map(async ({ key }) => [key, await count(query(users, where('role', '==', key)))] as const)),
    Promise.all([null, '', false, 0].map(value => count(query(users, where('role', '==', value))))),
  ]);
  if (total < withRole) throw new Error('roles-count-changed');
  const result: Record<string, number> = Object.fromEntries(counts);
  result.user = (result.user ?? 0) + total - withRole + empty.reduce((sum, n) => sum + n, 0);
  return result;
}

export async function countCustomRoles(): Promise<number> {
  const { db } = await getFirebase();
  return (await getCountFromServer(collection(db, 'customRoles'))).data().count;
}

export interface GrantsLoad { items: GrantView[]; more: boolean; catalog: string[] }
/** 用後端時間判斷到期，手機時鐘不準也不會標錯。 */
let clockOffset = 0;
export const serverNow = (): number => Date.now() + clockOffset;

export async function loadGrants(uid?: string): Promise<GrantsLoad> {
  const res = await callFn('savePermissionConfig', { action: 'listGrants', ...(uid ? { uid } : {}) });
  if (typeof res.now === 'number') clockOffset = res.now - Date.now();
  return { items: res.items ?? [], more: res.more === true, catalog: res.catalog ?? [] };
}

// ── 紀錄 ──

const LOG_PAGE = 30;
const GRANT_LOG_PEOPLE = 10;
const GRANT_LOG_EACH = 20;

export interface LogEntry {
  id: string; kind: 'role' | 'grant';
  /** 層級代號，或會員 uid。 */
  target: string; name: string; actorUid: string; at: number; reason: string; data: Record<string, unknown>;
}
export interface LogCursor { roles: QueryDocumentSnapshot | null; grants: QueryDocumentSnapshot | null }
export interface LogPage { entries: LogEntry[]; next: LogCursor | null }

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const millis = (value: unknown): number => {
  const at = (value as { toMillis?: () => number } | null)?.toMillis?.();
  return typeof at === 'number' ? at : 0;
};
const toEntry = (kind: LogEntry['kind'], target: string, name: string, snap: QueryDocumentSnapshot): LogEntry => {
  const data = snap.data();
  return { id: snap.id, kind, target, name, actorUid: text(data.actorUid), at: millis(data.at), reason: text(data.reason), data };
};

/** 層級紀錄依時間分頁；個別授權先找最近改過的人，再讀每人最近幾筆。cursor 某一邊是 null 表示那邊讀完了。 */
export async function loadLog(cursor?: LogCursor): Promise<LogPage> {
  const { db } = await getFirebase();
  const history = collection(db, 'permissionConfigHistory');
  const grants = collection(db, 'userPermissionGrants');
  const [roleSnap, grantSnap] = await Promise.all([
    cursor && !cursor.roles ? null : getDocsFromServer(query(history, orderBy('at', 'desc'),
      ...(cursor?.roles ? [startAfter(cursor.roles)] : []), limit(LOG_PAGE))),
    cursor && !cursor.grants ? null : getDocsFromServer(query(grants, orderBy('updatedAt', 'desc'),
      ...(cursor?.grants ? [startAfter(cursor.grants)] : []), limit(GRANT_LOG_PEOPLE))),
  ]);
  const people = await Promise.all((grantSnap?.docs ?? []).map(async person => {
    const snap = await getDocsFromServer(query(
      collection(db, 'userPermissionGrantAudit', person.id, 'entries'), orderBy('at', 'desc'), limit(GRANT_LOG_EACH)));
    return snap.docs.map(item => toEntry('grant', person.id, text(item.data().targetName), item));
  }));
  const lastRole = roleSnap && roleSnap.docs.length === LOG_PAGE ? roleSnap.docs[LOG_PAGE - 1]! : null;
  const lastGrant = grantSnap && grantSnap.docs.length === GRANT_LOG_PEOPLE ? grantSnap.docs[GRANT_LOG_PEOPLE - 1]! : null;
  return {
    entries: [...(roleSnap?.docs ?? []).map(item => toEntry('role', text(item.data().role), '', item)), ...people.flat()],
    next: lastRole || lastGrant ? { roles: lastRole, grants: lastGrant } : null,
  };
}

const names = new Map<string, Promise<string>>();
/** 操作者名稱；查不到回空字串。文件 ID 不一定等於 uid，所以再用欄位找一次。 */
export function loadUserName(uid: string): Promise<string> {
  const cached = names.get(uid);
  if (cached) return cached;
  const load = (async () => {
    const { db } = await getFirebase();
    const direct = await getDocFromServer(doc(db, 'users', uid));
    const data = direct.data()
      ?? (await getDocsFromServer(query(collection(db, 'users'), where('uid', '==', uid), limit(1)))).docs[0]?.data();
    return text(data?.displayName) || text(data?.name);
  })();
  names.set(uid, load);
  load.catch(() => names.delete(uid));
  return load;
}

// ── 查權限 ──

export interface Duties {
  clubs: { name: string; duty: '主席' | '經理' | '教練' }[];
  events: string[];
  /** 筆數碰到上限，可能還有沒列出的。 */
  more: boolean;
}
const DUTY_LIMIT = 5;
const DUTIES = [
  ['captainUid', '==', '主席'], ['leaderUid', '==', '經理'], ['leaderUids', 'array-contains', '經理'], ['coachUids', 'array-contains', '教練'],
] as const;

/** 俱樂部職務與活動委託：每條查詢最多 5 筆，合計最多 25 讀。 */
export async function loadDuties(uid: string): Promise<Duties> {
  const { db } = await getFirebase();
  const [events, ...teams] = await Promise.all([
    getDocsFromServer(query(collection(db, 'events'), where('delegateUids', 'array-contains', uid), limit(DUTY_LIMIT))),
    ...DUTIES.map(([field, op]) =>
      getDocsFromServer(query(collection(db, 'teams'), where(field, op, uid), limit(DUTY_LIMIT)))),
  ]);
  const clubs = new Map<string, Duties['clubs'][number]>();
  teams.forEach((snap, index) => snap.docs.forEach(item => {
    if (!clubs.has(item.id)) clubs.set(item.id, { name: text(item.data().name) || '俱樂部', duty: DUTIES[index]![2] });
  }));
  return {
    clubs: [...clubs.values()],
    events: events!.docs.filter(item => !['ended', 'cancelled'].includes(text(item.data().status))).map(item => text(item.data().title) || '活動'),
    more: [events!, ...teams].some(snap => snap.docs.length === DUTY_LIMIT),
  };
}

// ── 寫 ──

export const newRequestId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
};

export interface RoleSave {
  requestId: string; changes: PermissionRoleChange[]; confirmed: { role: string; code: string }[]; reason?: string; restoredFrom?: string;
}
/** 回傳存好後的層級內容；重送時後端不重做也不回內容，由呼叫端重讀。 */
export async function saveRoles(input: RoleSave): Promise<Record<string, RoleView> | null> {
  const res = await withSubmitting('permission-save', () => callFn('savePermissionConfig', { action: 'saveRoles', ...input }));
  if (res.duplicate || !res.roles) return null;
  return Object.fromEntries(res.roles.map(({ role, ...view }) => [role, view]));
}

export interface GrantSave {
  requestId: string; uid: string; before: Pick<GrantView, 'codes' | 'enabled' | 'expiry'>;
  enable?: string[]; disable?: string[]; renew?: string[]; days?: 1 | 7 | 30 | null; setEnabled?: boolean;
  confirmed: string[]; reason?: string; restoredFrom?: string;
}
export async function saveGrant(input: GrantSave): Promise<Pick<GrantView, 'codes' | 'enabled' | 'expiry'> | null> {
  const { codes, enabled, expiry } = input.before;
  const res = await withSubmitting('permission-save', () =>
    callFn('savePermissionConfig', { action: 'saveGrant', ...input, before: { codes, enabled, expiry } }));
  if (res.duplicate || !res.codes) return null;
  return { codes: res.codes, enabled: res.enabled !== false, expiry: res.expiry ?? {} };
}

// ── 錯誤 ──

export const CHANGED = '內容已經不同，已更新，請再看一次';
const ERRORS: Record<string, string> = {
  STALE: CHANGED, REQUEST_ID_REUSED: CHANGED, ROLE_DOC_MISSING: CHANGED, ROLE_DOC_EXISTS: CHANGED,
  SUPER_ADMIN_REQUIRED: '只有總管可以調整',
  NO_CHANGES: '內容已經相同，不用儲存',
  HIGH_RISK_UNCONFIRMED: '還有高風險項目沒勾選',
  RESTORE_EXPIRED: '有項目剛到期，請再按一次還原',
  RESTORE_SOURCE_INVALID: '這筆紀錄沒辦法還原',
  RENEW_NOT_LIMITED: '期限剛有變動，請再試一次',
  TARGET_NOT_FOUND: '找不到這位會員',
  TARGET_DELETING: '這位會員正在刪除帳號',
  TARGET_CLOSE_ONLY: '申請刪除帳號中，只能收回',
  TARGET_RESERVED: '這個帳號不能調整',
};
/** 內容已經和畫面不同，要重讀再讓人確認一次。 */
const STALE = new Set(['STALE', 'REQUEST_ID_REUSED', 'ROLE_DOC_MISSING', 'ROLE_DOC_EXISTS', 'RENEW_NOT_LIMITED', 'RESTORE_EXPIRED', 'NO_CHANGES']);
export const isStale = (error: unknown): boolean => error instanceof CallableError && STALE.has(error.message);
/** 伺服器明確拒絕的錯誤之外，都不確定有沒有存到。 */
const REFUSED = new Set(['invalid-argument', 'failed-precondition', 'permission-denied', 'unauthenticated', 'not-found', 'resource-exhausted']);
export const isUnsure = (error: unknown): boolean =>
  !(error instanceof CallableError) || !REFUSED.has(error.code.replace('functions/', ''));
export function errorText(error: unknown): string {
  if (!(error instanceof CallableError)) return '沒有存成功，請再試一次';
  return ERRORS[error.message]
    ?? (['CODE_UNKNOWN', 'CODE_NOT_ENABLEABLE', 'CODE_NOT_GRANTABLE'].includes(error.message) ? '前後端版本不同，請重新整理' : '沒有存成功，請再試一次');
}
