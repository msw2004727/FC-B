import type { TeamRosterRow } from '@/features/clubs/data/types';
import type { CpBulkAddRosterInput, CpBulkAddRosterResult, CpBulkAttn, CpBulkSource } from './cp-callables';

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

/**
 * 畫面分組（站長 12-09：每一組都寫原因與改善方式）。
 * added＝已加入不必處理；attention＝已加入但要留意（原因在 attn）；其餘是沒加入的各種原因。
 * needsProxy 與 notMember 只有舊後端會出現（前後端分開上線時的相容）。
 */
export interface BulkGroups {
  added: string[];
  attention: string[];
  needsProxy: string[];
  inOther: string[];
  selfLeft: string[];
  notClub: string[];
  unavailable: string[];
  notMember: string[];
  full: string[];
  attn: Record<string, CpBulkAttn[]>;
}

export const BULK_ATTN_ORDER: readonly CpBulkAttn[] = ['minor', 'birthdayMissing', 'ageMismatch', 'realName', 'noName'];

function attnOfItem(raw: unknown): CpBulkAttn[] {
  if (!Array.isArray(raw)) return [];
  return BULK_ATTN_ORDER.filter((code) => raw.includes(code));
}

/** 把後端結果分組；各組內去重、保持原順序。 */
export function groupBulkResult(res: Pick<CpBulkAddRosterResult, 'added' | 'skipped'>): BulkGroups {
  const groups = emptyBulkGroups();
  const put = (key: BulkGroupKey, uid: string): void => {
    if (!groups[key].includes(uid)) groups[key].push(uid);
  };
  for (const item of res.added) {
    const attn = attnOfItem(item.attn);
    if (attn.length > 0) {
      put('attention', item.uid);
      groups.attn[item.uid] = attn;
    } else {
      put('added', item.uid);
    }
  }
  for (const item of res.skipped) {
    if (item.reason === 'NEEDS_PROXY') put('needsProxy', item.uid);
    else if (item.reason === 'ALREADY_JOINED') put('added', item.uid);
    else if (item.reason === 'ALREADY_IN_ROSTER') put('inOther', item.uid);
    else if (item.reason === 'NOT_MEMBER') {
      if (item.detail === 'NOT_CLUB_MEMBER') put('notClub', item.uid);
      else if (item.detail === 'ACCOUNT_UNAVAILABLE') put('unavailable', item.uid);
      else put('notMember', item.uid);
    }
    else if (item.reason === 'SELF_LEFT') put('selfLeft', item.uid);
    else if (item.reason === 'ROSTER_FULL') put('full', item.uid);
  }
  return groups;
}

export function emptyBulkGroups(): BulkGroups {
  return {
    added: [], attention: [], needsProxy: [], inOther: [], selfLeft: [], notClub: [], unavailable: [], notMember: [], full: [],
    attn: {},
  };
}

export type BulkGroupKey = Exclude<keyof BulkGroups, 'attn'>;
export const BULK_GROUP_KEYS: readonly BulkGroupKey[] = [
  'added', 'attention', 'needsProxy', 'inOther', 'selfLeft', 'notClub', 'unavailable', 'notMember', 'full',
];

/**
 * 手動勾選分批送出時合併：以 next 為準。
 * next 內出現過的 uid 先從 prev 所有組移除，再加入 next 對應組；
 * 已加入（added／attention）的 uid 從其他組移除。attn 以 next 為準。
 */
export function mergeBulkGroups(prev: BulkGroups, next: BulkGroups): BulkGroups {
  const result = emptyBulkGroups();
  const nextUids = new Set<string>();
  for (const key of BULK_GROUP_KEYS) {
    for (const uid of next[key]) nextUids.add(uid);
  }
  for (const key of BULK_GROUP_KEYS) {
    result[key] = prev[key].filter((uid) => !nextUids.has(uid));
  }
  for (const key of BULK_GROUP_KEYS) {
    for (const uid of next[key]) {
      if (!result[key].includes(uid)) result[key].push(uid);
    }
  }
  const inSet = new Set([...result.added, ...result.attention]);
  for (const key of BULK_GROUP_KEYS) {
    if (key === 'added' || key === 'attention') continue;
    result[key] = result[key].filter((uid) => !inSet.has(uid));
  }
  for (const uid of result.attention) {
    const codes = next.attn[uid] ?? prev.attn[uid];
    if (codes) result.attn[uid] = codes;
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

/** 需留意或任一跳過組有人：要停在結果畫面說明原因與改善方式。 */
export function bulkHasSkip(groups: BulkGroups): boolean {
  return BULK_GROUP_KEYS.some((key) => key !== 'added' && groups[key].length > 0);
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
