import { FRIENDS_ENABLED } from '@/core/hidden-features';
import { sortByFriendRank } from '@/core/friend-rank';
import { getCurrentUser } from '@/data/auth';
import { callFn } from '@/data/callables';
import type { MemberSearchScope } from '@/features/profile/data/member-search-scope';
import { getSettledViewerRole } from '@/features/profile/data/viewer';

export interface DirectoryUser {
  uid: string;
  name: string;
  displayName: string;
  pictureUrl: string;
  role: string;
}

export interface DirectoryVerification {
  ok: boolean;
  users: DirectoryUser[];
  missingUids: string[];
  reason: string;
}

let ownerUid = '';
let generation = 0;
let loaded = false;
let cache: DirectoryUser[] = [];
/** 照 A `_userDirectoryLoadPromise`＋`_userDirectoryLoadUid`：同一登入者的進行中請求共用。 */
let pending: { uid: string; promise: Promise<boolean> } | null = null;
/** 目前名單的範圍、是否超過上限、載入時的層級。 */
let cacheScope: MemberSearchScope | null = null;
let cacheTruncated = false;
let cacheRole: string | null = null;
/** 進行中的開關確認；回 true＝確認過目前名單仍可用。 */
let scopeCheck: { uid: string; promise: Promise<boolean> } | null = null;

/** 名單清掉、重抓成功或失敗時通知畫面重讀。 */
export type DirectoryChange = 'cleared' | 'loaded' | 'failed';
const listeners = new Set<(change: DirectoryChange) => void>();

export function onUserDirectoryChange(listener: (change: DirectoryChange) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify(change: DirectoryChange): void {
  for (const listener of [...listeners]) {
    try {
      listener(change);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[UserDirectory] listener failed:', err);
    }
  }
}

/** 清掉名單；清空前發出的請求回來一律丟棄。 */
function clearDirectory(): void {
  generation += 1;
  loaded = false;
  cache = [];
  pending = null;
  cacheScope = null;
  cacheTruncated = false;
  cacheRole = null;
  notify('cleared');
}

/** 照 A getAuthUser；切換帳號即隔離目錄。 */
async function currentOwner(): Promise<string> {
  const uid = String((await getCurrentUser())?.uid || '').trim();
  if (uid !== ownerUid) {
    ownerUid = uid;
    scopeCheck = null;
    clearDirectory();
  }
  return uid;
}

/** 照 A _normalizeUserDirectory。 */
function normalize(entries: readonly unknown[]): DirectoryUser[] {
  const seen = new Set<string>();
  const users: DirectoryUser[] = [];
  for (const entry of entries) {
    const source = entry && typeof entry === 'object'
      ? entry as Record<string, unknown>
      : {};
    const uid = String(source.uid || '').trim();
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const name = String(source.name || source.displayName || '').trim();
    const displayName = String(source.displayName || source.name || '').trim();
    users.push({
      uid,
      name: name || displayName || '未知',
      displayName,
      pictureUrl: typeof source.pictureUrl === 'string' ? source.pictureUrl.trim() : '',
      role: String(source.role || 'user').trim() || 'user',
    });
  }
  return users;
}

/** 有傳 uid 時，只回那個帳號自己載入的名單。 */
export function getUserDirectory(uid?: string | null): readonly DirectoryUser[] {
  // 換帳號時下一次 load／verify 會清空快取（currentOwner）；這裡只讀。
  return uid === undefined || uid === ownerUid ? cache : [];
}

/** 目前名單屬於哪個帳號。 */
export function getUserDirectoryOwner(): string {
  return ownerUid;
}

export function getUserDirectoryScope(): MemberSearchScope | null {
  return cacheScope;
}

export function isUserDirectoryTruncated(): boolean {
  return cacheTruncated;
}

/** 層級或開關和名單載入時不同就清空；同時多次只讀一次。 */
function checkScope(uid: string): Promise<boolean> {
  if (scopeCheck && scopeCheck.uid === uid) return scopeCheck.promise;
  const checkGeneration = generation;
  const role = getSettledViewerRole(uid);
  const run = (async (): Promise<boolean> => {
    if (!role || role !== cacheRole) {
      clearDirectory();
      return false;
    }
    let next: MemberSearchScope | null = null;
    try {
      // 用到才載入，不進首頁入口。
      const { readMemberSearchScope } = await import('@/features/profile/data/member-search-scope');
      next = await readMemberSearchScope(role);
    } catch {
      next = null;
    }
    if (generation !== checkGeneration) return false;
    if (next === cacheScope) return true;
    clearDirectory();
    return false;
  })();
  const entry = { uid, promise: run };
  scopeCheck = entry;
  const done = (): void => {
    if (scopeCheck === entry) scopeCheck = null;
  };
  run.then(done, done);
  return run;
}

/**
 * 照 A ensureUserDirectoryReady；同一登入者併發呼叫共用同一個進行中請求。
 * recheck：名單已載入時先確認層級與開關，不同就重抓。
 */
export async function loadUserDirectory(
  options: { force?: boolean; recheck?: boolean } = {},
): Promise<boolean> {
  const uid = await currentOwner();
  if (!uid) return false;
  // 找人好友優先：和名錄平行讀自己的好友 graph（工作階段 1 讀）；讀不到就照原排序。
  // 名錄回來時最多再等 graph 1.5 秒，避免第一次搜尋沒有好友排序與標記（Opus 審查 P2-1，取代原本完全不等）。
  const graphReady = FRIENDS_ENABLED
    ? import('@/features/profile/friends/friends-cache').then((m) => m.loadGraph(uid)).then(
        () => undefined,
        () => undefined,
      )
    : null;
  let confirmed = false;
  if (options.recheck && loaded) confirmed = await checkScope(uid);
  else if (scopeCheck && scopeCheck.uid === uid) await scopeCheck.promise;
  if (pending && pending.uid === uid) return pending.promise;
  if (!options.force && loaded) return true;
  const requestGeneration = generation;
  const requestRole = getSettledViewerRole(uid);

  // 失敗後下次一定重新請求；沒確認過仍可看全部的舊名單不沿用。
  const failed = (): boolean => {
    if (generation !== requestGeneration) return false;
    if (cacheScope === 'all' && !confirmed) clearDirectory();
    else loaded = false;
    notify('failed');
    return false;
  };

  const request = (async (): Promise<boolean> => {
    try {
      const response = await callFn('listUserDirectory', {});
      if ((await currentOwner()) !== uid || generation !== requestGeneration) return false;
      if (!Array.isArray(response?.users) || response.scopeUnavailable) return failed();
      cache = normalize(response.users);
      cacheScope = response.scope === 'connections' ? 'connections' : 'all';
      cacheTruncated = response.truncated === true;
      cacheRole = requestRole;
      loaded = true;
      if (graphReady) await Promise.race([graphReady, new Promise((resolve) => setTimeout(resolve, 1500))]);
      if (generation === requestGeneration) notify('loaded');
      return true;
    } catch {
      return failed();
    }
  })();

  const entry = { uid, promise: request };
  pending = entry;
  const clear = (): void => {
    if (pending === entry) pending = null;
  };
  request.then(clear, clear);
  return request;
}

/** 照 A verifyUserDirectorySelection；缺少者也從既有快取移除。 */
export async function verifyUserDirectorySelection(
  uids: string[],
): Promise<DirectoryVerification> {
  const requested = [...new Set(uids.map(uid => String(uid || '').trim()).filter(Boolean))];
  const fail = (reason: string): DirectoryVerification => ({
    ok: false,
    users: [],
    missingUids: [...requested],
    reason,
  });
  if (requested.length === 0) {
    return { ok: true, users: [], missingUids: [], reason: '' };
  }

  // ASSUMPTION: B 由 callFn 負責初始化；沒有 A 的 _initialized gate。
  const uid = await currentOwner();
  if (!uid) return fail('unauthenticated');
  const requestGeneration = generation;

  try {
    const response = await callFn('listUserDirectory', { verifyUids: requested });
    if ((await currentOwner()) !== uid || generation !== requestGeneration) return fail('stale-auth');
    const rawUsers: unknown = response?.users;
    if (!Array.isArray(rawUsers)) return fail('invalid-response');

    const requestedSet = new Set(requested);
    const responseUids = rawUsers.map((entry: unknown) => {
      const source = entry && typeof entry === 'object'
        ? entry as Record<string, unknown>
        : {};
      return String(source.uid || '').trim();
    });
    if (
      responseUids.some(value => !value || !requestedSet.has(value))
      || new Set(responseUids).size !== responseUids.length
    ) {
      return fail('invalid-response');
    }

    const users = normalize(rawUsers);
    if (users.length !== rawUsers.length) return fail('invalid-response');
    const returnedSet = new Set(users.map(user => user.uid));
    // 只更新原本就在名單裡的人；確認不會讓其他人變成搜得到。
    const known = new Set(cache.map(user => user.uid));
    cache = [...cache.filter(user => !requestedSet.has(user.uid)), ...users.filter(user => known.has(user.uid))];
    const missingUids = requested.filter(value => !returnedSet.has(value));
    return {
      ok: missingUids.length === 0,
      users,
      missingUids,
      reason: missingUids.length === 0 ? '' : 'missing-users',
    };
  } catch {
    return fail('unavailable');
  }
}

/** 照 A _eventDelegateMatchesDirectoryQuery／_searchDelegates。 */
export function searchUserDirectory(
  users: readonly DirectoryUser[],
  query: string,
  excludeUids: readonly string[],
): DirectoryUser[] {
  const normalizedQuery = query.trim().toLowerCase();
  const excluded = new Set(excludeUids);
  // 2026-12-08：先過濾，再依好友→關注→其他分組（組內原順序），最後才截 5 筆（plan-v2 §11.2）。
  return sortByFriendRank(users.filter(user =>
    !excluded.has(user.uid)
    && [user.displayName, user.name, user.uid]
      .some(value => value.toLowerCase().includes(normalizedQuery)),
  )).slice(0, 5);
}
