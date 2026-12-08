import type { TeamRosterRow } from '@/features/clubs/data/types';
import type { CpBulkAddRosterInput, CpBulkAddRosterResult, CpBulkSource } from './cp-callables';

/** 單次呼叫上限（與後端 BULK_MAX 相同）。 */
export const BULK_MAX = 100;

export type BulkMemberRole = 'staff' | 'coach' | 'member';

export interface BulkMember {
  uid: string;
  name: string;
  role: BulkMemberRole;
  joinedAtMs: number | null;
}

export type BulkFilter = 'all' | 'staff' | 'coach' | 'member' | 'inRoster';
export type BulkSort = 'nickname' | 'joinedAt' | 'role';

export const BULK_FILTERS: readonly BulkFilter[] = ['all', 'staff', 'coach', 'member', 'inRoster'];
export const BULK_SORTS: readonly BulkSort[] = ['nickname', 'joinedAt', 'role'];

/** 名單上沒名字時的佔位（不是語言字串）。 */
export const BULK_UNKNOWN_NAME = '—';

const ROLE_CAPTAIN = 'clubs.role.captain';
const ROLE_LEADER = 'clubs.role.leader';
const ROLE_COACH = 'clubs.role.coach';

const JOIN_FIELDS = ['teamJoinedAt', 'memberJoinedAt', 'joinedAt', 'joinAt', 'memberSince'] as const;

function validMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function toMs(value: unknown): number | null {
  if (typeof value === 'number') {
    const n = validMs(value);
    if (n == null) return null;
    return n < 1e11 ? n * 1000 : n;
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    if (Number.isNaN(ms) || ms <= 0) return null;
    return ms;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const toMillis = obj.toMillis;
    if (typeof toMillis === 'function') {
      try {
        const ms = toMillis.call(obj);
        const n = validMs(ms);
        if (n != null) return n;
      } catch {
        // 轉換失敗就換下一個欄位。
      }
    }
    const seconds = obj.seconds;
    if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) {
      return seconds * 1000;
    }
  }
  return null;
}

/** 依序看 joined 相關欄位，第一個能轉成毫秒的就回；不看 createdAt。 */
export function joinedAtMsOf(user: Record<string, unknown> | null | undefined): number | null {
  if (!user || typeof user !== 'object') return null;
  for (const field of JOIN_FIELDS) {
    const ms = toMs(user[field]);
    if (ms != null) return ms;
  }
  return null;
}

function nameOf(row: TeamRosterRow): string {
  const lineName = typeof row.user?.lineDisplayName === 'string' ? row.user.lineDisplayName.trim() : '';
  if (lineName) return lineName;
  const fallback = String(row.name ?? '').trim();
  return fallback || BULK_UNKNOWN_NAME;
}

function roleOf(row: TeamRosterRow): BulkMemberRole {
  const roles = row.roles;
  if (roles.includes(ROLE_CAPTAIN) || roles.includes(ROLE_LEADER)) return 'staff';
  if (roles.includes(ROLE_COACH)) return 'coach';
  return 'member';
}

/** 只收成員列；uid 重複只留第一列；保持輸入順序。 */
export function toBulkMembers(rows: readonly TeamRosterRow[]): BulkMember[] {
  const out: BulkMember[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.isMember !== true) continue;
    const uid = String(row.uid ?? '').trim();
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    out.push({
      uid,
      name: nameOf(row),
      role: roleOf(row),
      joinedAtMs: joinedAtMsOf((row.user ?? null) as Record<string, unknown> | null),
    });
  }
  return out;
}

/** 只留 uid 在 memberUids 的成員，順序照 members。 */
export function bulkMembersOfGroup(
  members: readonly BulkMember[],
  memberUids: readonly string[],
): BulkMember[] {
  const wanted = new Set(memberUids);
  return members.filter((member) => wanted.has(member.uid));
}

/** 依篩選條件回新陣列。 */
export function filterBulkMembers(
  members: readonly BulkMember[],
  filter: BulkFilter,
  inRoster: ReadonlySet<string>,
): BulkMember[] {
  if (filter === 'all') return [...members];
  if (filter === 'inRoster') return members.filter((member) => inRoster.has(member.uid));
  return members.filter((member) => member.role === filter);
}

function roleRank(role: BulkMemberRole): number {
  if (role === 'staff') return 0;
  if (role === 'coach') return 1;
  return 2;
}

/** 不改原陣列、穩定排序。 */
export function sortBulkMembers(members: readonly BulkMember[], sort: BulkSort): BulkMember[] {
  const out = [...members];
  out.sort((a, b) => {
    if (sort === 'nickname') return a.name.localeCompare(b.name, 'zh-Hant');
    if (sort === 'joinedAt') {
      const aNull = a.joinedAtMs == null;
      const bNull = b.joinedAtMs == null;
      if (aNull && bNull) return a.name.localeCompare(b.name, 'zh-Hant');
      if (aNull) return 1;
      if (bNull) return -1;
      if (a.joinedAtMs !== b.joinedAtMs) return a.joinedAtMs! - b.joinedAtMs!;
      return a.name.localeCompare(b.name, 'zh-Hant');
    }
    const rankDiff = roleRank(a.role) - roleRank(b.role);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name, 'zh-Hant');
  });
  return out;
}

/** 帶入人數＋現有隊員數是否超過上限（剛好等於上限不算超過）。 */
export function bulkOverLimit(memberCount: number, existingCount: number, rosterMax: number): boolean {
  return memberCount + existingCount > rosterMax;
}

/** 去重（保留首次順序）後切段；空陣列回 []；size < 1 當 BULK_MAX。 */
export function chunkUids(uids: readonly string[], size = BULK_MAX): string[][] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const uid of uids) {
    if (seen.has(uid)) continue;
    seen.add(uid);
    unique.push(uid);
  }
  if (unique.length === 0) return [];
  const step = Number.isFinite(size) && size >= 1 ? Math.floor(size) : BULK_MAX;
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += step) {
    chunks.push(unique.slice(i, i + step));
  }
  return chunks;
}

export interface BulkGroups {
  added: string[];
  needsProxy: string[];
  inOther: string[];
  notMember: string[];
  full: string[];
}

/** 把後端結果分成畫面用的五組；各組內去重、保持原順序。 */
export function groupBulkResult(res: Pick<CpBulkAddRosterResult, 'added' | 'skipped'>): BulkGroups {
  const groups = emptyBulkGroups();
  const put = (key: keyof BulkGroups, uid: string): void => {
    if (!groups[key].includes(uid)) groups[key].push(uid);
  };
  for (const item of res.added) put('added', item.uid);
  for (const item of res.skipped) {
    if (item.reason === 'NEEDS_PROXY') put('needsProxy', item.uid);
    else if (item.reason === 'ALREADY_JOINED') put('added', item.uid);
    else if (item.reason === 'ALREADY_IN_ROSTER') put('inOther', item.uid);
    else if (item.reason === 'NOT_MEMBER') put('notMember', item.uid);
    else if (item.reason === 'SELF_LEFT') put('notMember', item.uid);
    else if (item.reason === 'ROSTER_FULL') put('full', item.uid);
  }
  return groups;
}

export function emptyBulkGroups(): BulkGroups {
  return { added: [], needsProxy: [], inOther: [], notMember: [], full: [] };
}

const GROUP_KEYS = ['added', 'needsProxy', 'inOther', 'notMember', 'full'] as const;

/**
 * 手動勾選分批送出時合併：以 next 為準。
 * next 內出現過的 uid 先從 prev 所有組移除，再加入 next 對應組；
 * added 的 uid 一旦出現在 added 就從其他組移除。
 */
export function mergeBulkGroups(prev: BulkGroups, next: BulkGroups): BulkGroups {
  const result = emptyBulkGroups();
  const nextUids = new Set<string>();
  for (const key of GROUP_KEYS) {
    for (const uid of next[key]) nextUids.add(uid);
  }
  for (const key of GROUP_KEYS) {
    result[key] = prev[key].filter((uid) => !nextUids.has(uid));
  }
  for (const key of GROUP_KEYS) {
    for (const uid of next[key]) {
      if (!result[key].includes(uid)) result[key].push(uid);
    }
  }
  const addedSet = new Set(result.added);
  for (const key of GROUP_KEYS) {
    if (key === 'added') continue;
    result[key] = result[key].filter((uid) => !addedSet.has(uid));
  }
  return result;
}

/** 依 uids 順序對照 members 取名字；找不到回佔位字串。 */
export function namesOf(uids: readonly string[], members: readonly BulkMember[]): string[] {
  const byUid = new Map<string, string>();
  for (const member of members) {
    if (!byUid.has(member.uid)) byUid.set(member.uid, member.name);
  }
  return uids.map((uid) => byUid.get(uid) ?? BULK_UNKNOWN_NAME);
}

/** res 是物件且 enId 是以 en_ 開頭的非空字串才回，否則 null。 */
export function enIdOfRegister(res: unknown): string | null {
  if (!res || typeof res !== 'object') return null;
  const enId = (res as { enId?: unknown }).enId;
  if (typeof enId !== 'string') return null;
  return enId.startsWith('en_') ? enId : null;
}

/** 回 picked 裡不在 inRoster 的 uid，保持 Set 插入順序。 */
export function bulkCanSubmit(picked: ReadonlySet<string>, inRoster: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const uid of picked) {
    if (!inRoster.has(uid)) out.push(uid);
  }
  return out;
}

/** 跳過（需要代填、已在他隊、已非隊員、名額已滿）任一組有人。 */
export function bulkHasSkip(groups: BulkGroups): boolean {
  return groups.needsProxy.length > 0 || groups.inOther.length > 0 || groups.notMember.length > 0 || groups.full.length > 0;
}

/**
 * 送一鍵報名／手動勾選（報隊彈窗與名單頁「批量新增」共用，設計書 8.2）。
 * 手動勾選每批 ≤100 分段送、結果合併；全隊／全組一次送。isAlive 回 false 時停在半途並回 null。
 */
export async function sendBulkAdd(
  bulkAdd: (input: CpBulkAddRosterInput) => Promise<CpBulkAddRosterResult>,
  input: { cid: string; enId: string; uids: readonly string[]; source: CpBulkSource },
  isAlive: () => boolean = () => true,
): Promise<BulkGroups | null> {
  let groups = emptyBulkGroups();
  const batches = input.source === 'manual-pick' ? chunkUids(input.uids) : [[...input.uids]];
  for (const batch of batches) {
    const res = await bulkAdd({ cid: input.cid, enId: input.enId, uids: batch, source: input.source, privacyAck: true });
    if (!isAlive()) return null;
    const partial = groupBulkResult(res);
    groups = batches.length === 1 ? partial : mergeBulkGroups(groups, partial);
  }
  return groups;
}
