// asia-main 讀取。每個契約 §3 的讀取一個方法，筆數上限照表（CP_READ_LIMIT）。
// 不寫入。寫入走 cp-callables。
//
// ASSUMPTION: divisions、entries、roster、entryPrivate、rosterPrivate、staff 都是 competitions/{cid} 底下的子集合。
// ASSUMPTION: 時間若是 Firestore Timestamp（有 toMillis）就轉成毫秒；契約寫的是整數毫秒。
// ASSUMPTION: 組別讀出後依 order 再依 dvId 排序，查詢本身不加 orderBy（契約沒有要求索引）。
// ASSUMPTION: 有篩選的私密查詢同樣最多 100 筆（契約只對不帶篩選寫了 limit）。
// ASSUMPTION: id 含「/」視為無效，回空結果，避免路徑跳出集合。
// ASSUMPTION: 缺 hidden 視為 false；缺 isMinor、rosterConfirmed 視為 false；缺 stateVersion、人數、費用視為 0。
// ASSUMPTION: requireRealName 缺值時，有年齡限制則 true，否則 false（契約：預設＝有年齡限制）。
// ASSUMPTION: getStaff 對應契約正文的 staff/{uid}.roles，讀取表沒有獨立一列。

import { clipCodePoints } from '../format';
import { getCpFirebase } from './cp-firebase';
import { categoryOf, sportTagOf } from './present';
import { coverOf } from './cover';
import { fanCountOf, highlightCountOf, highlightsOf, liveLinksOf, platformOf, summaryLiveOf, type HighlightItem, type LiveLink } from '../live-link/platforms';
import { rosterNumberOf } from './jersey';
import {
  CP_READ_LIMIT,
  CP_ROSTER_ROLES,
  type CompetitionDoc,
  type CompetitionOrgs,
  ORG_LIMITS,
  type Sponsor,
  type CompetitionSport,
  type CompetitionStatus,
  type CpMineItem,
  type DivisionDoc,
  CP_INVITE_LIST_LIMIT,
  type RulesFile,
  type RulesTextDoc,
  CP_REPORT_LIST_LIMIT,
  type InviteDoc,
  type InviteStatus,
  type ReportDoc,
  type ReportReason,
  type ReportReviewStatus,
  type EntryDoc,
  type EntryPrivateDoc,
  type EntryStatus,
  type HostType,
  type LaunchDoc,
  type MapProvider,
  type MatchClock,
  type MatchDoc,
  type MatchResult,
  type MatchScore,
  type MatchSide,
  type MatchSideName,
  type MatchStatus,
  type CompetitionNotice,
  type NoticeKind,
  type ManualOverride,
  type MineRole,
  type PaymentStatus,
  type PlayersOnField,
  type CpRosterRole,
  type RosterPositionCode,
  type RosterPrivateDoc,
  type RosterPrivateOfEntry,
  type RosterPublicDoc,
  type StaffAssignment,
  type StaffAssignmentRole,
  type StaffDoc,
  type StaffRole,
  type StandingDoc,
  type StandingRanking,
  type StandingRow,
  type TieDecisionMethod,
  type SchedBreak,
  type SummaryEntry,
  type Venue,
} from './types';

export interface CompetitionsRepo {
  /** fresh：使用者重試時不看記憶體快取，先讓 asia-main 重新連線再讀（顧問 §3.2063）。 */
  getLaunch(fresh?: boolean): Promise<LaunchDoc | null>;
  getLaunchTester(uid: string, fresh?: boolean): Promise<boolean>;
  listMine(uid: string): Promise<CpMineItem[]>;
  /** 單筆 cpMine/{uid}/items/{cid}（Rules 允許本人 get）。沒有文件回 null。 */
  getMine(uid: string, cid: string): Promise<CpMineItem | null>;
  /** includeInternal：測試者／管理員不帶 visibility，才能看到內部賽。一般會員維持只查公開。 */
  listPublic(includeInternal?: boolean): Promise<CompetitionDoc[]>;
  listByHostTeam(teamId: string, publicOnly: boolean): Promise<CompetitionDoc[]>;
  getCompetition(cid: string): Promise<CompetitionDoc | null>;
  /** 補充規則（texts/rules）。呼叫端只在 competition.rulesTextAt != null 時才呼叫；沒有文件回 null。讀取 1。 */
  getRulesText(cid: string): Promise<RulesTextDoc | null>;
  listDivisions(cid: string): Promise<DivisionDoc[]>;
  listEntries(cid: string): Promise<EntryDoc[]>;
  listRoster(cid: string, enId: string): Promise<RosterPublicDoc[]>;
  /** teamId 為 null：不帶篩選（主辦／發起人），最多 100。有值則 where teamId。 */
  listEntryPrivate(cid: string, teamId: string | null): Promise<EntryPrivateDoc[]>;
  /** uid 為 null：不帶篩選，最多 100。有值則 where uid。 */
  listRosterPrivate(cid: string, uid: string | null): Promise<RosterPrivateDoc[]>;
  /**
   * 某一隊名單裡「沒有真名」的球員 id（代表或主辦用；rosterPrivate 必須帶 enId 等值條件）。
   * 只回 id：真名原文在這裡就丟掉，不進任何快取或 log。省略＝不支援（測試與 harness）。
   */
  listRosterMissingRealName?(cid: string, enId: string, teamId: string): Promise<string[]>;
  /**
   * 某一隊名單的私密欄（代表或報隊教練用；where enId ==，limit 100，設計書 8.2）：
   * 名單頁「批量新增」的已在名單 uid，與「編輯球員」的備註現值。只留 id、uid、note，其他私密欄不帶出。省略＝不支援。
   */
  listRosterPrivateOfEntry?(cid: string, enId: string, teamId: string): Promise<RosterPrivateOfEntry[]>;
  /**
   * 教練管理自己報的隊（俱樂部小組）：單筆 entryPrivate。Rules：主辦、代表、或報這隊且仍是鏡像教練的人可讀；
   * 被拒（permission-denied）或不存在回 null。省略＝不支援（測試與 harness）。
   */
  getEntryPrivate?(cid: string, enId: string): Promise<EntryPrivateDoc | null>;
  /**
   * 我以教練身分報的隊（第二段 §2.4）：where teamId ==、registeredByUid == 本人、regRole == 'coach'，limit 100。
   * 三個條件缺一 Rules 會拒絕列表查詢。省略＝不支援。
   */
  listCoachEntryPrivate?(cid: string, teamId: string, uid: string): Promise<EntryPrivateDoc[]>;
  getStaff(cid: string, uid: string): Promise<StaffDoc | null>;
  /** 人員清單。staff 子集合最多 100。保留記分角色與場次。 */
  listStaff(cid: string): Promise<StaffAssignment[]>;
  /** 單筆 staff。保留記分角色。沒有文件是 null。 */
  getStaffAssignment(cid: string, uid: string): Promise<StaffAssignment | null>;
  /**
   * 自己的 staff 一次讀（CP-DETAIL-SPEED d1）：同一份 staff/{uid} 只 getDoc 一次，
   * 同時回 getStaff 與 getStaffAssignment 的形狀。沒有文件兩者都是 null。
   */
  getStaffWithAssignment(cid: string, uid: string): Promise<{ staff: StaffDoc | null; assignment: StaffAssignment | null }>;
  /** 該賽事場次，最多 CP_READ_LIMIT.matches。不監聽。 */
  listMatches(cid: string): Promise<MatchDoc[]>;
  /** 單筆場次。沒有或壞掉是 null。 */
  getMatch(cid: string, mtId: string): Promise<MatchDoc | null>;
  /** 一片摘要。沒有這片回空陣列。shardId 是 dYYYYMMDD 或 tbd。 */
  getSummaryShard(cid: string, shardId: string): Promise<SummaryEntry[]>;
  /** 摘要片攤平後的條目，片數最多 CP_READ_LIMIT.summary。 */
  listSummary(cid: string): Promise<SummaryEntry[]>;
  /** 同 listSummary（同一個查詢、一樣只讀一次），另回傳實際讀到的摘要片文件數（含空片）。給頂端卡判斷是否讀滿上限。 */
  listSummaryShards(cid: string): Promise<{ rows: SummaryEntry[]; shards: number }>;
  /** 積分榜，最多 CP_READ_LIMIT.standings。 */
  listStandings(cid: string): Promise<StandingDoc[]>;
  /**
   * 隊徽用的報名。同一 repo 實例、同一個 cid 只打一次網路（含空結果）。
   * 只查 status == approved，上限仍是 CP_READ_LIMIT.crest。
   * 失敗不記住，下次可以重試。不得改成即時監聽。
   */
  listEntriesForCrest(cid: string): Promise<EntryDoc[]>;
  /** 指定俱樂部的報隊（teamId in，最多 10 個 id、limit 10）。詳情頁給代表看自己待審的隊。不快取、不監聽。 */
  listEntriesByTeams(cid: string, teamIds: readonly string[]): Promise<EntryDoc[]>;
  /** 籤位模型 S3：某組的核准報隊（dvId == 且 status == approved，limit CP_READ_LIMIT.slotEntries）。排賽程頁籤位表拿隊名用。不快取、不監聽。 */
  listApprovedInDivision(cid: string, dvId: string): Promise<EntryDoc[]>;
  /** 清掉這個賽事的隊徽快取。下次 listEntriesForCrest 會再查。 */
  invalidateCrests(cid: string): void;
  /** 尚未使用的邀請（status == open），最多 CP_INVITE_LIST_LIMIT。只給主辦／共同主辦呼叫。 */
  listInvites(cid: string): Promise<InviteDoc[]>;
  /** 檢舉紀錄，lastAt 由新到舊，最多 CP_REPORT_LIST_LIMIT。只給管理員呼叫（Rules 只准管理員讀）。不回傳 reporterUid。 */
  listReports(cid: string): Promise<ReportDoc[]>;
}

interface DocSnap {
  id: string;
  exists(): boolean;
  data(): Record<string, unknown> | undefined;
}

interface QuerySnap {
  docs: ReadonlyArray<{ id: string; data(): Record<string, unknown> }>;
  /** 測試替身可省略；省略視為伺服器結果。 */
  metadata?: { fromCache?: boolean };
}

export interface CpFirestoreSdk {
  doc(db: unknown, path: string): unknown;
  collection(db: unknown, path: string): unknown;
  query(col: unknown, ...clauses: unknown[]): unknown;
  where(field: string, op: string, value: unknown): unknown;
  limit(n: number): unknown;
  /** 檢舉清單排序用。測試替身可省略，省略時只在記憶體排序。 */
  orderBy?(field: string, direction?: 'asc' | 'desc'): unknown;
  getDoc(ref: unknown): Promise<DocSnap>;
  getDocs(query: unknown): Promise<QuerySnap>;
  /** 重試時重新連線用。測試替身可省略，省略時直接讀。 */
  disableNetwork?(db: unknown): Promise<void>;
  enableNetwork?(db: unknown): Promise<void>;
}

export interface CpRepoDeps {
  getDb: () => Promise<unknown>;
  loadSdk: () => Promise<CpFirestoreSdk>;
}

const PUBLIC_STATUSES: readonly CompetitionStatus[] = ['published', 'postponed', 'cancelled'];
const HOST_TYPES: readonly HostType[] = ['personal', 'club'];
const STATUSES: readonly CompetitionStatus[] = ['draft', 'published', 'postponed', 'cancelled'];
const ENTRY_STATUSES: readonly EntryStatus[] = ['pending', 'approved', 'rejected', 'withdrawn'];
const PAYMENT_STATUSES: readonly PaymentStatus[] = ['none', 'pending', 'paid', 'refunded'];
const PLAYERS: readonly PlayersOnField[] = [5, 7, 8, 9, 11];
const POSITIONS: readonly RosterPositionCode[] = ['GK', 'DF', 'MF', 'FW', 'custom'];
const NAME_SOURCES: readonly ('line' | 'profile')[] = ['line', 'profile'];
const MINE_ROLES: readonly MineRole[] = ['host', 'coHost', 'rep', 'player'];
const STAFF_ROLES: readonly StaffRole[] = ['host', 'coHost'];
const STAFF_ASSIGN_ROLES: readonly StaffAssignmentRole[] = ['host', 'coHost', 'scorer', 'referee'];
/** 人員清單上限。不放進 CP_READ_LIMIT，避免改既有預算常數。 */
const STAFF_LIST_LIMIT = 100;
const MATCH_STATUSES: readonly MatchStatus[] = [
  'scheduled', 'postponed', 'live', 'halftime', 'finished', 'confirmed', 'walkover', 'cancelled',
];
const ENDED_BY: readonly ('confirm' | 'host' | 'auto')[] = ['confirm', 'host', 'auto'];
const TIE_METHODS: readonly TieDecisionMethod[] = ['host', 'drawLots'];
const RANKINGS: readonly StandingRanking[] = ['h2hFirst', 'goalDiffFirst'];

function isSafeId(id: string): boolean {
  return id.length > 0 && !id.includes('/') && id !== '.' && id !== '..';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (isRecord(value) && typeof value.toMillis === 'function') {
    const millis = (value.toMillis as () => unknown)();
    if (typeof millis === 'number' && Number.isFinite(millis)) return millis;
  }
  return null;
}

function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : null;
}

function optNum(value: unknown): number | null {
  return value == null ? null : num(value);
}

/**
 * texts/rules 轉成 RulesTextDoc。files 只收形狀正確的項目（id、name、bucket 是非空字串、size、at 是有限數字；最多 5 筆）；
 * rev 是 ≥0 整數否則 0；updatedAt 用 num（Timestamp 轉毫秒）。doc 原樣交給顯示端過濾。
 */
export function rulesTextFromDoc(raw: Record<string, unknown>): RulesTextDoc {
  const rawFiles = Array.isArray(raw.files) ? raw.files : [];
  const files: RulesFile[] = [];
  for (const item of rawFiles) {
    if (files.length >= 5) break;
    if (!isRecord(item)) continue;
    const id = str(item.id);
    const name = str(item.name);
    const bucket = str(item.bucket);
    const size = num(item.size);
    const at = num(item.at);
    if (!id || !name || !bucket || size == null || at == null) continue;
    files.push({ id, name, size, at, bucket });
  }
  const revRaw = raw.rev;
  const rev = typeof revRaw === 'number' && Number.isInteger(revRaw) && revRaw >= 0 ? revRaw : 0;
  return { doc: raw.doc ?? null, files, rev, updatedAt: num(raw.updatedAt) };
}

/** staff.memberNo。只收正整數。0、負數、小數、非數字丟掉，不把字串轉成數字。 */
function memberNoOf(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) return undefined;
  return value;
}

function venueOf(value: unknown): Venue | null {
  if (!isRecord(value)) return null;
  const name = str(value.name);
  if (!name) return null;
  const venue: Venue = { name };
  const address = str(value.address);
  if (address) venue.address = address;
  const lat = num(value.lat);
  const lng = num(value.lng);
  if (lat != null) venue.lat = lat;
  if (lng != null) venue.lng = lng;
  const mapPlaceId = str(value.mapPlaceId);
  if (mapPlaceId) venue.mapPlaceId = mapPlaceId;
  const mapProvider = oneOf<MapProvider>(value.mapProvider, ['google', 'manual']);
  if (mapProvider) venue.mapProvider = mapProvider;
  return venue;
}

export function competitionFromDoc(id: string, raw: Record<string, unknown>): CompetitionDoc | null {
  const name = str(raw.name);
  const sport = oneOf<CompetitionSport>(raw.sport, ['football']);
  const hostType = oneOf(raw.hostType, HOST_TYPES);
  const status = oneOf(raw.status, STATUSES);
  const visibility = str(raw.visibility);
  const timezone = str(raw.timezone);
  const regOpenAt = num(raw.regOpenAt);
  const regCloseAt = num(raw.regCloseAt);
  const firstMatchAt = num(raw.firstMatchAt);
  const lastMatchAt = num(raw.lastMatchAt);
  if (!name || !sport || !hostType || !status || !visibility || !timezone) return null;
  if (regOpenAt == null || regCloseAt == null || firstMatchAt == null || lastMatchAt == null) return null;
  const venues = Array.isArray(raw.venues)
    ? raw.venues.map(venueOf).filter((venue): venue is Venue => venue != null)
    : [];
  const liveLinks = Array.isArray(raw.liveLinks)
    ? raw.liveLinks.filter((link): link is string => typeof link === 'string')
    : [];
  return {
    id,
    name,
    sport,
    hostType,
    hostTeamId: str(raw.hostTeamId),
    hostDisplay: str(raw.hostDisplay),
    visibility,
    status,
    statusReason: str(raw.statusReason),
    hidden: bool(raw.hidden) ?? false,
    cover: coverOf(raw.cover),
    viewCount: typeof raw.viewCount === 'number' && Number.isSafeInteger(raw.viewCount) && raw.viewCount > 0 ? raw.viewCount : 0,
    hiddenReason: str(raw.hiddenReason),
    hiddenAt: optNum(raw.hiddenAt),
    deletingAt: optNum(raw.deletingAt),
    rulesTextAt: optNum(raw.rulesTextAt),
    regOpenAt,
    regCloseAt,
    firstMatchAt,
    lastMatchAt,
    endedAt: optNum(raw.endedAt),
    endedBy: oneOf(raw.endedBy, ENDED_BY),
    endReason: str(raw.endReason),
    rostersLockedAt: optNum(raw.rostersLockedAt),
    ageBasisAt: optNum(raw.ageBasisAt),
    timezone,
    venues,
    feeNote: str(raw.feeNote),
    liveLinks,
    ...(raw.fanLive === false ? { fanLive: false as const } : {}),
    contactNote: contactNoteOf(raw.contactNote),
    ...orgsField(raw.orgs),
    notices: noticesOf(raw.notices),
    lastMatchOriginAt: optNum(raw.lastMatchOriginAt),
    stateVersion: num(raw.stateVersion) ?? 0,
    category: categoryOf(raw),
    ...(raw.sportTag != null ? { sportTag: sportTagOf(raw) } : {}),
    ...removedDivisionsField(raw.removedDivisions),
    ...withdrawJobField(raw.withdrawJob),
    ...publishedAtField(raw.publishedAt),
  };
}

/** 第一次發布時間：是時間才收；沒有或格式不對就不放這個鍵（只用來分辨「發布過又退回」）。 */
function publishedAtField(value: unknown): { publishedAt?: number } {
  const at = optNum(value);
  return at != null ? { publishedAt: at } : {};
}

/** 組別快照（dvId＋name）：兩者都是字串才收；空陣列或格式不對就不放這個鍵。 */
function removedDivisionsField(value: unknown): { removedDivisions?: Array<{ dvId: string; name: string }> } {
  if (!Array.isArray(value)) return {};
  const rows: Array<{ dvId: string; name: string }> = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    const dvId = str(row.dvId);
    const name = str(row.name);
    if (dvId && name) rows.push({ dvId, name });
  }
  return rows.length > 0 ? { removedDivisions: rows } : {};
}

/** 批次退件工作：id 字串＋cause 在三值之一才收；否則不放。 */
function withdrawJobField(value: unknown): { withdrawJob?: { id: string; cause: 'divisionRemoved' | 'unpublished' | 'rulesTightened' } } {
  if (!isRecord(value)) return {};
  const id = str(value.id);
  if (!id) return {};
  const cause = value.cause;
  if (cause !== 'divisionRemoved' && cause !== 'unpublished' && cause !== 'rulesTightened') return {};
  return { withdrawJob: { id, cause } };
}

/** 協辦方、指導單位、贊助商（站長 12-08）：只收非空字串；三類都空就不放這個鍵（舊賽事形狀不變）。上限由伺服器把關，這裡只多防一層。 */
function orgsField(value: unknown): { orgs?: CompetitionOrgs } {
  if (!isRecord(value)) return {};
  // 同名只留第一筆（伺服器已去重；這裡防壞資料讓表單的 key 重複）
  const names = (list: unknown, max: number): string[] => [...new Set((Array.isArray(list) ? list : [])
    .filter((name): name is string => typeof name === 'string' && name.trim() !== ''))].slice(0, max);
  const sponsors: Sponsor[] = [];
  for (const row of Array.isArray(value.sponsors) ? value.sponsors.slice(0, ORG_LIMITS.sponsors) : []) {
    const name = isRecord(row) ? str(row.name) : null;
    if (!name || sponsors.some((s) => s.name === name)) continue;
    const tier = (row as Record<string, unknown>).tier;
    sponsors.push(tier === 'title' || tier === 'major' ? { name, tier } : { name });
  }
  const orgs = { co: names(value.co, ORG_LIMITS.co), guide: names(value.guide, ORG_LIMITS.guide), sponsors };
  return orgs.co.length + orgs.guide.length + sponsors.length > 0 ? { orgs } : {};
}

const NOTICE_KINDS: readonly NoticeKind[] = ['host', 'system'];

function contactNoteOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text : null;
}

function noticesOf(value: unknown): CompetitionNotice[] {
  if (!Array.isArray(value)) return [];
  const out: CompetitionNotice[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const id = str(item.id);
    const text = typeof item.text === 'string' ? item.text : null;
    const kind = oneOf(item.kind, NOTICE_KINDS);
    const at = num(item.at);
    if (!id || text == null || !kind || at == null) continue;
    out.push({ id, text, kind, at, by: str(item.by) });
  }
  return out;
}

/**
 * divisions.preSlots → 乾淨的 { '籤位': enId }：只收 1..16 的整數鍵（無前導 0）、isSafeId 的值；
 * 同一隊只留籤位號最小的。
 */
export function preSlotsOf(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};
  const picked: Array<[number, string]> = [];
  for (const [k, v] of Object.entries(raw)) {
    if (!/^(?:[1-9]|1[0-6])$/.test(k)) continue;
    if (typeof v !== 'string' || !isSafeId(v)) continue;
    picked.push([Number(k), v]);
  }
  picked.sort((a, b) => a[0] - b[0]);
  const seen = new Set<string>();
  const out: Record<string, string> = {};
  for (const [slot, enId] of picked) {
    if (seen.has(enId)) continue;
    seen.add(enId);
    out[String(slot)] = enId;
  }
  return out;
}

export function divisionFromDoc(id: string, raw: Record<string, unknown>): DivisionDoc | null {
  const name = str(raw.name);
  // 只收數字（與 maxTeams 等欄位、後端 engine/rules.ts 同口徑）：字串 "7" 視為不完整組別
  const pof = num(raw.playersOnField);
  const onField = pof != null && (PLAYERS as readonly number[]).includes(pof) ? pof as PlayersOnField : null;
  const maxTeams = num(raw.maxTeams);
  const rosterMin = num(raw.rosterMin);
  const rosterMax = num(raw.rosterMax);
  if (!name || onField == null || maxTeams == null || rosterMin == null || rosterMax == null) return null;
  const minAge = optNum(raw.minAge);
  const maxAge = optNum(raw.maxAge);
  const dvId = str(raw.dvId) ?? id;
  return {
    dvId,
    name,
    playersOnField: onField,
    maxTeams,
    rosterMin,
    rosterMax,
    minAge,
    maxAge,
    requireRealName: bool(raw.requireRealName) ?? (minAge != null || maxAge != null),
    allowDupJersey: bool(raw.allowDupJersey) ?? false,
    feePerTeam: num(raw.feePerTeam) ?? 0,
    entryCount: num(raw.entryCount) ?? 0,
    approvedCount: num(raw.approvedCount) ?? 0,
    order: num(raw.order) ?? 0,
    ...(typeof raw.ageRuleVer === 'number' ? { ageRuleVer: raw.ageRuleVer } : {}),
    ...(raw.removingAt != null ? { removingAt: true } : {}),
    ranking: rankingOf(raw.schedule),
    scheduledMatches: isRecord(raw.schedule) ? (num(raw.schedule.matchCount) ?? 0) : 0,
    slotMode: isRecord(raw.schedule) && raw.schedule.mode === 'slot',
    slotDrawn: isRecord(raw.schedule) && isRecord(raw.schedule.draw),
    schedVersion: isRecord(raw.schedule) ? (num(raw.schedule.version) ?? 0) : 0,
    schedLegs: isRecord(raw.schedule) && (raw.schedule.legs === 1 || raw.schedule.legs === 2) ? raw.schedule.legs : null,
    schedSlots: isRecord(raw.schedule) ? num(raw.schedule.slotCount) : null,
    schedSeed: isRecord(raw.schedule) && Number.isSafeInteger(raw.schedule.seed) && (raw.schedule.seed as number) >= 0 && (raw.schedule.seed as number) <= 2_147_483_647 ? raw.schedule.seed as number : null,
    schedBreak: isRecord(raw.schedule) && typeof raw.schedule.breakStart === 'string' && typeof raw.schedule.breakEnd === 'string'
      && /^\d{2}:\d{2}$/.test(raw.schedule.breakStart) && /^\d{2}:\d{2}$/.test(raw.schedule.breakEnd)
      ? { start: raw.schedule.breakStart, end: raw.schedule.breakEnd }
      : null,
    rulesRaw: isRecord(raw.rules) ? raw.rules : null,
    schedBreaks: isRecord(raw.schedule) ? schedBreaksOf(raw.schedule.breaks) : [],
    matchMinutes: isRecord(raw.schedule) ? num(raw.schedule.matchMinutes) : null,
    drawSlots: isRecord(raw.schedule) && isRecord(raw.schedule.draw) && Array.isArray(raw.schedule.draw.slots) && raw.schedule.draw.slots.every((x) => typeof x === 'string' && isSafeId(x))
      ? (raw.schedule.draw.slots as string[]).slice(0, CP_READ_LIMIT.slotEntries)
      : [],
    preSlots: preSlotsOf(raw.preSlots),
    preSlotsVer: num(raw.preSlotsVer) ?? 0,
  };
}

/** schedule.breaks：格式不對的段丟掉，最多 20 段。 */
function schedBreaksOf(raw: unknown): SchedBreak[] {
  if (!Array.isArray(raw)) return [];
  const out: SchedBreak[] = [];
  for (const x of raw.slice(0, 20)) {
    if (!isRecord(x)) continue;
    const { date, start, end, label } = x;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (typeof start !== 'string' || typeof end !== 'string' || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end) || !(start < end)) continue;
    if (typeof label !== 'string' || !label) continue;
    out.push({ date, start, end, label: label.slice(0, 20) });
  }
  return out;
}

/** generateSchedule 寫在 division.schedule.ranking。缺欄或不認得是 null。 */
function rankingOf(schedule: unknown): StandingRanking | null {
  if (!isRecord(schedule)) return null;
  return oneOf(schedule.ranking, RANKINGS);
}

function entryFromDoc(id: string, raw: Record<string, unknown>): EntryDoc | null {
  const dvId = str(raw.dvId);
  const teamId = str(raw.teamId);
  const name = str(raw.name);
  const status = oneOf(raw.status, ENTRY_STATUSES);
  if (!dvId || !teamId || !name || !status) return null;
  const subgroupId = typeof raw.subgroupId === 'string' ? str(raw.subgroupId) : null;
  const subgroupName = subgroupId ? str(raw.subgroupName)?.trim() : '';
  const regRole = oneOf(raw.regRole, ['rep', 'coach'] as const);
  return {
    id,
    dvId,
    teamId,
    name,
    status,
    rosterCount: num(raw.rosterCount) ?? 0,
    rosterConfirmed: bool(raw.rosterConfirmed) ?? false,
    teamLogo: teamLogoOf(raw.teamLogo),
    ...(subgroupName ? { subgroupName } : {}),
    ...(subgroupId ? { subgroupId } : {}),
    ...(regRole ? { regRole } : {}),
    ...(raw.fixNeeded === true ? { fixNeeded: true } : {}),
  };
}

/** 只收 https。http、空白、其他方案都當沒有隊徽。 */
function teamLogoOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('https://') || /\s/.test(trimmed)) return null;
  return trimmed;
}

function entryPrivateFromDoc(id: string, raw: Record<string, unknown>): EntryPrivateDoc | null {
  const teamId = str(raw.teamId);
  const paymentStatus = oneOf(raw.paymentStatus, PAYMENT_STATUSES);
  if (!teamId || !paymentStatus) return null;
  return {
    id,
    teamId,
    contactName: str(raw.contactName),
    contactPhone: str(raw.contactPhone),
    paymentStatus,
    reviewNote: str(raw.reviewNote),
    ...(str(raw.registeredByUid) ? { registeredByUid: str(raw.registeredByUid) as string } : {}),
    ...(oneOf(raw.regRole, ['rep', 'coach'] as const) ? { regRole: oneOf(raw.regRole, ['rep', 'coach'] as const) as 'rep' | 'coach' } : {}),
  };
}

/** 名單職務白名單解析：非陣列→[]；只留認得的值、去重、照固定順序。 */
export function cpRosterRolesOf(raw: unknown): CpRosterRole[] {
  if (!Array.isArray(raw)) return [];
  return CP_ROSTER_ROLES.filter((r) => raw.includes(r));
}

function rosterFromDoc(id: string, raw: Record<string, unknown>): RosterPublicDoc | null {
  const enId = str(raw.enId);
  const displayName = str(raw.displayName);
  const number = rosterNumberOf(raw.number);
  if (!enId || displayName == null) return null;
  return {
    id,
    enId,
    displayName,
    number,
    position: oneOf(raw.position, POSITIONS),
    positionText: str(raw.positionText),
    isMinor: bool(raw.isMinor) ?? false,
    originalName: str(raw.originalName),
    nickname: str(raw.nickname),
    nameSource: oneOf(raw.nameSource, NAME_SOURCES),
    role: str(raw.role),
    cpRoles: cpRosterRolesOf(raw.cpRoles),
    clubRole: oneOf(raw.clubRole, ['captain', 'leader', 'coach'] as const),
  };
}

export function mineFromDoc(id: string, raw: Record<string, unknown>): CpMineItem | null {
  const roles = Array.isArray(raw.roles)
    ? raw.roles.filter((role): role is MineRole => oneOf(role, MINE_ROLES) != null)
    : [];
  const name = str(raw.name)?.trim();
  const plIds = Array.isArray(raw.plIds)
    ? raw.plIds.filter((plId): plId is string => typeof plId === 'string' && plId !== '')
    : [];
  return {
    id,
    cid: str(raw.cid) ?? id,
    roles,
    host: bool(raw.host) ?? false,
    ...(name ? { name } : {}),
    ...(raw.hidden === true ? { hidden: true } : {}),
    category: categoryOf(raw),
    ...(raw.sportTag != null ? { sportTag: sportTagOf(raw) } : {}),
    ...(plIds.length ? { plIds } : {}),
  };
}

function staffFromDoc(uid: string, raw: Record<string, unknown>): StaffDoc | null {
  const roles = Array.isArray(raw.roles)
    ? raw.roles.filter((role): role is StaffRole => oneOf(role, STAFF_ROLES) != null)
    : [];
  const memberNo = memberNoOf(raw.memberNo);
  return memberNo == null ? { uid, roles } : { uid, roles, memberNo };
}

/** 指派文件。已知角色依文件順序去重。matchIds 去重，最多 100。 */
function assignmentFromDoc(uid: string, raw: Record<string, unknown>): StaffAssignment {
  const roles: StaffAssignmentRole[] = [];
  if (Array.isArray(raw.roles)) {
    for (const item of raw.roles) {
      const role = oneOf(item, STAFF_ASSIGN_ROLES);
      if (role && !roles.includes(role)) roles.push(role);
    }
  }
  const matchIds: string[] = [];
  if (Array.isArray(raw.matchIds)) {
    for (const item of raw.matchIds) {
      if (typeof item !== 'string' || matchIds.includes(item)) continue;
      matchIds.push(item);
      if (matchIds.length >= STAFF_LIST_LIMIT) break;
    }
  }
  const memberNo = memberNoOf(raw.memberNo);
  const expiresAt = optNum(raw.expiresAt);
  const row: StaffAssignment = memberNo == null
    ? { uid, roles, matchIds, expiresAt }
    : { uid, roles, matchIds, expiresAt, memberNo };
  const displayName = staffNameOf(raw.displayName);
  if (displayName != null) row.displayName = displayName;
  return row;
}

/** staff.displayName。只收非空字串，去頭尾空白、最多 30 字；其餘當沒有。 */
function staffNameOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return clipCodePoints(trimmed, 30);
}

const INVITE_STATUSES: readonly InviteStatus[] = ['open', 'used', 'revoked'];
const REPORT_STATUSES: readonly ReportReviewStatus[] = ['open', 'resolved', 'dismissed'];
const REPORT_REASONS: readonly ReportReason[] = ['impersonation', 'fake', 'inappropriate', 'privacy', 'other'];

export function inviteFromDoc(id: string, raw: Record<string, unknown>): InviteDoc | null {
  const status = oneOf(raw.status, INVITE_STATUSES);
  if (!status) return null;
  const roles: ('scorer' | 'referee')[] = [];
  if (Array.isArray(raw.roles)) {
    for (const item of raw.roles) {
      const role = oneOf(item, ['scorer', 'referee'] as const);
      if (role && !roles.includes(role)) roles.push(role);
    }
  }
  const matchIds: string[] = [];
  if (Array.isArray(raw.matchIds)) {
    for (const item of raw.matchIds) {
      if (typeof item === 'string' && !matchIds.includes(item)) matchIds.push(item);
      if (matchIds.length >= 100) break;
    }
  }
  return {
    id,
    roles,
    matchIds,
    expiresAt: optNum(raw.expiresAt),
    status,
    createdAt: optNum(raw.createdAt),
    usedAt: optNum(raw.usedAt),
    usedMemberNo: memberNoOf(raw.usedMemberNo) ?? null,
    codeHash: typeof raw.codeHash === 'string' && /^[0-9a-f]{64}$/.test(raw.codeHash) ? raw.codeHash : null,
  };
}

/** 檢舉文件。只挑畫面要的欄位；reporterUid 不讀出來，畫面拿不到。 */
export function reportFromDoc(id: string, raw: Record<string, unknown>): ReportDoc | null {
  const reason = oneOf(raw.reason, REPORT_REASONS);
  if (!reason) return null;
  const detail = str(raw.detail);
  const count = num(raw.count);
  return {
    id,
    reason,
    detail: detail && detail.trim() ? detail : null,
    count: count != null && count > 0 ? Math.floor(count) : 1,
    lastAt: optNum(raw.lastAt),
    status: oneOf(raw.status, REPORT_STATUSES) ?? 'open',
    reopened: bool(raw.reopened) ?? false,
    ...fanReportOf(raw),
  };
}

/** 觀眾直播檢舉的額外欄位；舊檢舉沒有 kind。 */
function fanReportOf(raw: Record<string, unknown>): Pick<ReportDoc, 'kind' | 'mtId' | 'vid' | 'nick'> {
  if (raw.kind !== 'fanLive') return {};
  const mtId = str(raw.mtId);
  const vid = str(raw.vid);
  return {
    kind: 'fanLive',
    ...(mtId ? { mtId } : {}),
    ...(vid && platformOf('youtube')!.idOk(vid) ? { vid } : {}),
    nick: str(raw.nick) ?? '',
  };
}

/** 籤位號：正整數才收。 */
function slotOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
}

// 籤位模型 S1：待定（沒有隊伍、有籤位）回 teamId null，不再整場丟掉。
function sideOf(value: unknown): MatchSide | null {
  if (!isRecord(value)) return null;
  const teamId = str(value.teamId);
  const name = str(value.name);
  const slot = slotOf(value.slot);
  if (!teamId) return slot != null ? { teamId: null, name: '', slot } : null;
  if (name == null) return null;
  return slot != null ? { teamId, name, slot } : { teamId, name };
}

function matchResultOf(value: unknown): MatchResult | null {
  if (!isRecord(value)) return null;
  return {
    winner: str(value.winner),
    method: str(value.method),
    homePoints: num(value.homePoints) ?? 0,
    awayPoints: num(value.awayPoints) ?? 0,
  };
}

function clockOf(value: unknown): MatchClock {
  const raw = isRecord(value) ? value : {};
  return {
    startedAt: optNum(raw.startedAt),
    pausedSec: num(raw.pausedSec) ?? 0,
    running: bool(raw.running) ?? false,
    period: str(raw.period) ?? 'pre',
  };
}

/** 契約 §1.2。壞掉的場次整筆丟掉。penaltyScore 一律不收。 */
export function matchFromDoc(id: string, raw: Record<string, unknown>): MatchDoc | null {
  const divisionId = str(raw.divisionId);
  const status = oneOf(raw.status, MATCH_STATUSES);
  const home = sideOf(raw.home);
  const away = sideOf(raw.away);
  if (!divisionId || !status || !home || !away) return null;
  const scoreRaw = isRecord(raw.score) ? raw.score : {};
  const score: MatchScore = {
    home: num(scoreRaw.home) ?? 0,
    away: num(scoreRaw.away) ?? 0,
  };
  const teamIds = Array.isArray(raw.teamIds)
    ? raw.teamIds.filter((item): item is string => typeof item === 'string')
    : [];
  const pair: string[] = teamIds.length >= 2
    ? teamIds.slice(0, 2)
    : (home.teamId && away.teamId ? [home.teamId, away.teamId] : []);
  const lockRaw = isRecord(raw.lock) ? raw.lock : {};
  const walkover = oneOf<MatchSideName>(raw.walkoverSide, ['home', 'away']);
  return {
    id: str(raw.matchId) ?? id,
    divisionId,
    stageId: str(raw.stageId) ?? 'group',
    groupId: str(raw.groupId) ?? 'A',
    round: num(raw.round) ?? 0,
    matchNo: num(raw.matchNo) ?? 0,
    label: str(raw.label),
    matchKey: str(raw.matchKey),
    kickoffAt: optNum(raw.kickoffAt),
    venueIdx: optNum(raw.venueIdx),
    venueName: str(raw.venueName),
    home,
    away,
    teamIds: pair,
    score,
    penaltyScore: null,
    status,
    rev: num(raw.rev) ?? 0,
    resetRev: num(raw.resetRev) ?? 0,
    lock: { locked: bool(lockRaw.locked) ?? false },
    clockBase: clockOf(raw.clockBase),
    finishedAt: optNum(raw.finishedAt),
    confirmedAt: optNum(raw.confirmedAt),
    walkoverSide: walkover,
    result: matchResultOf(raw.result),
    resultSource: raw.resultSource === 'host' ? 'host' : null,
    updatedAt: optNum(raw.updatedAt),
    cancelReason: str(raw.cancelReason),
    cancelledAt: optNum(raw.cancelledAt),
    ...liveOf(raw.live),
    ...highlightOf(raw.hl),
  };
}

/** 直播連結（站長 12-09）：再驗一次 { p, id }，沒有就不掛鍵（既有斷言不變）。 */
function liveOf(raw: unknown): { live?: LiveLink[] } {
  const live = liveLinksOf(raw);
  return live.length ? { live } : {};
}

function highlightOf(raw: unknown): { hl?: HighlightItem[] } {
  const hl = highlightsOf(raw);
  return hl.length ? { hl } : {};
}

function summaryLogo(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text || undefined;
}

// 籤位模型 S1：接受待定（id 空字串、帶 sl）。
function summarySide(value: unknown): { id: string; n: string; l?: string; sl?: number } | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const n = str(value.n);
  const sl = slotOf(value.sl);
  if (!id) return sl != null ? { id: '', n: '', sl } : null;
  if (n == null) return null;
  const logo = summaryLogo(value.l);
  return { id, n, ...(logo ? { l: logo } : {}), ...(sl != null ? { sl } : {}) };
}

function summaryPk(value: unknown): [number, number] | undefined {
  if (!Array.isArray(value) || value.length < 2) return undefined;
  const home = num(value[0]);
  const away = num(value[1]);
  if (home == null || away == null) return undefined;
  return [home, away];
}

/** 摘要 cr：只有已取消才留。空白不算。超過 100 字以碼位截斷。 */
function summaryCr(st: string, raw: unknown): string | undefined {
  if (st !== 'cancelled') return undefined;
  const text = str(raw)?.trim() ?? '';
  if (!text) return undefined;
  return clipCodePoints(text, 100);
}

function summaryEntryOf(id: string, raw: unknown): SummaryEntry | null {
  if (!isRecord(raw)) return null;
  const dv = str(raw.dv);
  const round = num(raw.r);
  const home = summarySide(raw.h);
  const away = summarySide(raw.a);
  if (!dv || round == null || !home || !away) return null;
  const score = Array.isArray(raw.s) ? raw.s : [];
  const st = str(raw.st) ?? '';
  const cr = summaryCr(st, raw.cr);
  const vi = optNum(raw.vi);
  const cx = optNum(raw.cx);
  const pk = summaryPk(raw.p);
  const lv = summaryLiveOf(raw.lv);
  const hn = highlightCountOf(raw.hn);
  const fn = fanCountOf(raw.fn);
  return {
    id,
    dv,
    r: round,
    no: optNum(raw.no),
    k: optNum(raw.k),
    v: str(raw.v),
    h: home,
    a: away,
    s: [num(score[0]) ?? 0, num(score[1]) ?? 0],
    st,
    wo: str(raw.wo),
    ...(cr ? { cr } : {}),
    // 選填只在有值時掛上。缺欄的物件與既有斷言相同。
    ...(vi != null && Number.isInteger(vi) && vi >= 0 ? { vi } : {}),
    ...(cx != null ? { cx } : {}),
    ...(pk ? { p: pk } : {}),
    ...(lv.length ? { lv } : {}),
    ...(hn ? { hn } : {}),
    ...(fn ? { fn } : {}),
  };
}

/** 摘要文件的 m 對照表。鍵是場次 id。 */
export function summaryEntriesFromDoc(raw: Record<string, unknown>): SummaryEntry[] {
  const map = raw.m;
  if (!isRecord(map)) return [];
  const rows: SummaryEntry[] = [];
  for (const [id, value] of Object.entries(map)) {
    const entry = summaryEntryOf(id, value);
    if (entry) rows.push(entry);
  }
  return rows.sort(compareSummary);
}

function compareSummary(a: SummaryEntry, b: SummaryEntry): number {
  if (a.k == null && b.k != null) return 1;
  if (a.k != null && b.k == null) return -1;
  if (a.k != null && b.k != null && a.k !== b.k) return a.k - b.k;
  const no = (a.no ?? 0) - (b.no ?? 0);
  if (no !== 0) return no;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** tiedWith 只留非空字串。不是陣列、或混進數字與空字串，都丟掉。 */
function tiedWithOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

/** 只讀引擎 StandingRow 的真實欄位。短名（w、d、l、gf、ga、gd、pts、p、n）與文件 id 不算。 */
function standingRowOf(value: unknown): StandingRow | null {
  if (!isRecord(value)) return null;
  const teamId = str(value.teamId);
  if (!teamId) return null;
  return {
    teamId,
    name: str(value.name) ?? '',
    played: num(value.played) ?? 0,
    win: num(value.win) ?? 0,
    draw: num(value.draw) ?? 0,
    loss: num(value.loss) ?? 0,
    goalsFor: num(value.goalsFor) ?? 0,
    goalsAgainst: num(value.goalsAgainst) ?? 0,
    goalDiff: num(value.goalDiff) ?? 0,
    points: num(value.points) ?? 0,
    rank: num(value.rank) ?? 0,
    hasUnresolvedTie: value.hasUnresolvedTie === true,
    tiedWith: tiedWithOf(value.tiedWith),
    decidedBy: oneOf(value.decidedBy, TIE_METHODS),
  };
}

function splitStandingId(id: string): { divisionId: string; groupId: string } | null {
  const parts = id.split('__');
  if (parts.length >= 3 && parts[1] === 'group' && parts[0]) {
    return { divisionId: parts[0], groupId: parts.slice(2).join('__') || 'A' };
  }
  return null;
}

/**
 * enabled === true 才留下方式、原因、時間。
 * decidedAt 優先，沒有才用舊欄位 at。method 不認得就當 null，紀錄仍留著。
 */
function manualOverrideOf(value: unknown): ManualOverride | null {
  if (!isRecord(value) || value.enabled !== true) return null;
  return {
    method: oneOf(value.method, TIE_METHODS),
    reason: str(value.reason),
    at: num(value.decidedAt) ?? num(value.at),
    ...(isTieOrder(value.order) ? { order: value.order } : {}),
  };
}

function isTieOrder(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 2 && value.every((id) => typeof id === 'string') && new Set(value).size === value.length;
}

/** 其他群的裁定。格式不對或成員重疊就略過，跟後端 standing.ts moreOverridesOf 相同。 */
function moreOverridesOf(value: unknown, main: ManualOverride | null): ManualOverride[] {
  if (!Array.isArray(value)) return [];
  const used = new Set(main?.order ?? []);
  return value.flatMap((item) => {
    const one = manualOverrideOf(item);
    if (!one?.order || one.order.some((id) => used.has(id))) return [];
    one.order.forEach((id) => used.add(id));
    return [one];
  });
}

/** 契約 §1.3。列可以是空的（產程先寫一份全 0）。 */
export function standingFromDoc(id: string, raw: Record<string, unknown>): StandingDoc | null {
  const parsed = splitStandingId(id);
  const divisionId = str(raw.divisionId) ?? parsed?.divisionId ?? '';
  const groupId = str(raw.groupId) ?? parsed?.groupId ?? 'A';
  if (!divisionId) return null;
  const rows = Array.isArray(raw.rows)
    ? raw.rows.map((row) => standingRowOf(row)).filter((row): row is StandingRow => row != null)
    : [];
  const divisionName = str(raw.divisionName)?.trim() ?? '';
  const manualOverride = manualOverrideOf(raw.manualOverride);
  const moreOverrides = moreOverridesOf(raw.moreOverrides, manualOverride);
  return {
    id,
    divisionId,
    groupId,
    rows,
    version: num(raw.version) ?? 0,
    hasUnresolvedTie: bool(raw.hasUnresolvedTie) ?? false,
    ...(divisionName ? { divisionName } : {}),
    manualOverride,
    ...(moreOverrides.length > 0 ? { moreOverrides } : {}),
    ranking: oneOf(raw.ranking, RANKINGS),
    updatedAt: optNum(raw.updatedAt),
  };
}

function compareMatch(a: MatchDoc, b: MatchDoc): number {
  return a.round - b.round || a.matchNo - b.matchNo || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function launchFromDoc(raw: Record<string, unknown>): LaunchDoc | null {
  const isPublic = bool(raw.isPublic);
  if (isPublic == null) return null;
  const bannedWords = Array.isArray(raw.bannedWords)
    // 去頭尾空白並丟掉空字串：設定混入 '' 時不得讓所有名稱都判為禁用（Flash 交叉審 P3）
    ? raw.bannedWords.filter((word): word is string => typeof word === 'string').map(w => w.trim()).filter(w => w.length > 0)
    : [];
  return { isPublic, bannedWords };
}

/**
 * 開賽閘門快取多久（毫秒）。管理員改公開狀態或測試者名單後，已開著的分頁最晚這麼久會看到；
 * 重新整理頁面立即生效。5 分鐘：閘門很少改，來回進出賽事頁不必每次都讀。
 */
export const LAUNCH_CACHE_MS = 5 * 60_000;

export function createCompetitionsRepo(deps: CpRepoDeps): CompetitionsRepo {
  async function ready(): Promise<{ db: unknown; sdk: CpFirestoreSdk }> {
    const [db, sdk] = await Promise.all([deps.getDb(), deps.loadSdk()]);
    return { db, sdk };
  }

  /**
   * SDK 判定離線之後，讀取不等連線就立刻失敗，網路剛恢復時按重試也一樣。
   * 關再開一次網路讓狀態回到「未知」，下一次讀取才會真的等連線。只動 asia-main，主庫不受影響。
   */
  async function reconnect(): Promise<void> {
    const { db, sdk } = await ready();
    if (!sdk.disableNetwork || !sdk.enableNetwork) return;
    // 重新連線本身出錯不擋讀取，由接下來的讀取決定成敗。
    await sdk.disableNetwork(db).catch(() => undefined);
    await sdk.enableNetwork(db).catch(() => undefined);
  }

  // listSummary 與 listSummaryShards 共用同一份讀取（同一個查詢、只讀一次）：一個回條目、一個多回片數。
  // 不用 this：repo 物件可能被解構使用（審查 P3 R2-1）。
  async function readSummary(cid: string): Promise<{ rows: SummaryEntry[]; shards: number }> {
    if (!isSafeId(cid)) return { rows: [], shards: 0 };
    const { db, sdk } = await ready();
    const snap = await sdk.getDocs(sdk.query(
      sdk.collection(db, `competitions/${cid}/summary`),
      sdk.limit(CP_READ_LIMIT.summary),
    ));
    const rows: SummaryEntry[] = [];
    for (const doc of snap.docs) {
      rows.push(...summaryEntriesFromDoc(doc.data() ?? {}));
    }
    return { rows: rows.sort(compareSummary), shards: snap.docs.length };
  }

  // 頁內記憶體。這個 repo 實例活多久，快取就活多久。成功（含空清單）才記住。
  const crestCache = new Map<string, Promise<EntryDoc[]>>();
  // 開賽閘門的記憶體快取（顧問 §3.368 P2-1）。正式頁的 repo 是單例，所以同一個分頁內來回進出賽事頁
  // 在 LAUNCH_CACHE_MS 內不再讀 cpConfig/launch 與 testers；同時進行中的讀取共用同一個 promise。
  // 成功（含文件不存在＝null、不是測試者＝false）才留；失敗立刻拿掉，下次進頁重讀（仍 fail-closed）。
  let launchCache: { at: number; pending: Promise<LaunchDoc | null> } | null = null;
  const testerCache = new Map<string, { at: number; pending: Promise<boolean> }>();

  return {
    getLaunch(fresh = false) {
      const now = Date.now();
      if (!fresh && launchCache && now - launchCache.at < LAUNCH_CACHE_MS) return launchCache.pending;
      const pending = (async () => {
        if (fresh) await reconnect();
        const { db, sdk } = await ready();
        const snap = await sdk.getDoc(sdk.doc(db, 'cpConfig/launch'));
        if (!snap.exists()) return null;
        const data = snap.data();
        return data ? launchFromDoc(data) : null;
      })();
      const entry = { at: now, pending };
      launchCache = entry;
      pending.catch(() => {
        if (launchCache === entry) launchCache = null;
      });
      return pending;
    },

    getLaunchTester(uid, fresh = false) {
      if (!isSafeId(uid)) return Promise.resolve(false);
      const now = Date.now();
      const hit = testerCache.get(uid);
      if (!fresh && hit && now - hit.at < LAUNCH_CACHE_MS) return hit.pending;
      const pending = (async () => {
        const { db, sdk } = await ready();
        const snap = await sdk.getDoc(sdk.doc(db, `cpConfig/launch/testers/${uid}`));
        return snap.exists();
      })();
      const entry = { at: now, pending };
      testerCache.set(uid, entry);
      pending.catch(() => {
        if (testerCache.get(uid) === entry) testerCache.delete(uid);
      });
      return pending;
    },

    async listMine(uid) {
      if (!isSafeId(uid)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `cpMine/${uid}/items`),
        sdk.limit(CP_READ_LIMIT.mine),
      ));
      return snap.docs
        .map((doc) => mineFromDoc(doc.id, doc.data() ?? {}))
        .filter((item): item is CpMineItem => item != null);
    },

    async getMine(uid, cid) {
      if (!isSafeId(uid) || !isSafeId(cid)) return null;
      const { db, sdk } = await ready();
      const snap = await sdk.getDoc(sdk.doc(db, `cpMine/${uid}/items/${cid}`));
      if (!snap.exists()) return null;
      return mineFromDoc(snap.id, snap.data() ?? {});
    },

    async listPublic(includeInternal = false) {
      const { db, sdk } = await ready();
      const clauses: unknown[] = [];
      // Rules：isPubLike && internalGate。測試者／管理員不帶 visibility，內部賽才查得到。
      if (!includeInternal) clauses.push(sdk.where('visibility', '==', 'public'));
      clauses.push(
        sdk.where('hidden', '==', false),
        sdk.where('status', 'in', [...PUBLIC_STATUSES]),
        sdk.limit(CP_READ_LIMIT.publicList),
      );
      const snap = await sdk.getDocs(sdk.query(sdk.collection(db, 'competitions'), ...clauses));
      // 連不上伺服器、本機也沒有資料：不是真的 0 場，當讀取失敗（顧問 §3.2062）。
      if (snap.docs.length === 0 && snap.metadata?.fromCache === true) throw new Error('competitions unavailable offline');
      return snap.docs
        .map((doc) => competitionFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is CompetitionDoc => doc != null);
    },

    async listByHostTeam(teamId, publicOnly) {
      if (!isSafeId(teamId)) return [];
      const { db, sdk } = await ready();
      const clauses: unknown[] = [sdk.where('hostTeamId', '==', teamId)];
      if (publicOnly) clauses.push(sdk.where('visibility', '==', 'public'));
      clauses.push(sdk.limit(CP_READ_LIMIT.hostTeam));
      const snap = await sdk.getDocs(sdk.query(sdk.collection(db, 'competitions'), ...clauses));
      return snap.docs
        .map((doc) => competitionFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is CompetitionDoc => doc != null);
    },

    async getCompetition(cid) {
      if (!isSafeId(cid)) return null;
      const { db, sdk } = await ready();
      const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}`));
      if (!snap.exists()) return null;
      const data = snap.data();
      return data ? competitionFromDoc(snap.id, data) : null;
    },

    async getRulesText(cid) {
      if (!isSafeId(cid)) return null;
      const { db, sdk } = await ready();
      const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}/texts/rules`));
      if (!snap.exists()) return null;
      const data = snap.data();
      return data ? rulesTextFromDoc(data) : null;
    },

    async listDivisions(cid) {
      if (!isSafeId(cid)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/divisions`),
        sdk.limit(CP_READ_LIMIT.divisions),
      ));
      return snap.docs
        .map((doc) => divisionFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is DivisionDoc => doc != null)
        .sort((a, b) => a.order - b.order || (a.dvId < b.dvId ? -1 : a.dvId > b.dvId ? 1 : 0));
    },

    async listEntries(cid) {
      if (!isSafeId(cid)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/entries`),
        sdk.limit(CP_READ_LIMIT.entries),
      ));
      return snap.docs
        .map((doc) => entryFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is EntryDoc => doc != null);
    },

    async listRoster(cid, enId) {
      if (!isSafeId(cid) || !isSafeId(enId)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/roster`),
        sdk.where('enId', '==', enId),
        sdk.limit(CP_READ_LIMIT.roster),
      ));
      return snap.docs
        .map((doc) => rosterFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is RosterPublicDoc => doc != null);
    },

    async listEntryPrivate(cid, teamId) {
      if (!isSafeId(cid) || (teamId != null && !isSafeId(teamId))) return [];
      const { db, sdk } = await ready();
      const clauses: unknown[] = [];
      if (teamId != null) clauses.push(sdk.where('teamId', '==', teamId));
      clauses.push(sdk.limit(CP_READ_LIMIT.private));
      const snap = await sdk.getDocs(sdk.query(sdk.collection(db, `competitions/${cid}/entryPrivate`), ...clauses));
      return snap.docs
        .map((doc) => entryPrivateFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is EntryPrivateDoc => doc != null);
    },

    async getEntryPrivate(cid, enId) {
      if (!isSafeId(cid) || !isSafeId(enId)) return null;
      const { db, sdk } = await ready();
      try {
        const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}/entryPrivate/${enId}`));
        if (!snap.exists()) return null;
        return entryPrivateFromDoc(snap.id, snap.data() ?? {});
      } catch (err) {
        if (err && typeof err === 'object' && (err as { code?: unknown }).code === 'permission-denied') return null;
        throw err;
      }
    },

    async listCoachEntryPrivate(cid, teamId, uid) {
      if (!isSafeId(cid) || !isSafeId(teamId) || !isSafeId(uid)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/entryPrivate`),
        sdk.where('teamId', '==', teamId),
        sdk.where('registeredByUid', '==', uid),
        sdk.where('regRole', '==', 'coach'),
        sdk.limit(CP_READ_LIMIT.private),
      ));
      return snap.docs
        .map((doc) => entryPrivateFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is EntryPrivateDoc => doc != null);
    },

    async listRosterPrivate(cid, uid) {
      if (!isSafeId(cid) || (uid != null && !isSafeId(uid))) return [];
      const { db, sdk } = await ready();
      const clauses: unknown[] = [];
      if (uid != null) clauses.push(sdk.where('uid', '==', uid));
      clauses.push(sdk.limit(CP_READ_LIMIT.private));
      const snap = await sdk.getDocs(sdk.query(sdk.collection(db, `competitions/${cid}/rosterPrivate`), ...clauses));
      return snap.docs
        .map((doc) => {
          const data = doc.data() ?? {};
          const owner = str(data.uid) ?? uid ?? '';
          if (!owner) return null;
          return { id: doc.id, uid: owner };
        })
        .filter((doc): doc is RosterPrivateDoc => doc != null);
    },

    async listRosterPrivateOfEntry(cid, enId, teamId) {
      if (!isSafeId(cid) || !isSafeId(enId) || !isSafeId(teamId)) return [];
      const { db, sdk } = await ready();
      // 代表的 Rules 分支看 teamId、教練看 enId：兩個等值條件都帶，查詢層級才證明得了（只帶 enId 代表會被拒）。
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/rosterPrivate`),
        sdk.where('teamId', '==', teamId),
        sdk.where('enId', '==', enId),
        sdk.limit(CP_READ_LIMIT.private),
      ));
      return snap.docs.map((doc) => {
        const data = doc.data() ?? {};
        const realName = data.realName;
        return {
          id: doc.id,
          uid: str(data.uid) ?? null,
          note: str(data.note) ?? null,
          isMinor: data.isMinor === true,
          guardianConsent: typeof data.guardianConsent === 'boolean' ? data.guardianConsent : null,
          hasRealName: typeof realName === 'string' && realName.trim() !== '',
          ageEligible: typeof data.ageEligible === 'boolean' ? data.ageEligible : null,
          ageUnknown: data.ageUnknown === true,
          source: str(data.source) ?? null,
          removed: data.removedAt != null,
        };
      });
    },

    async listRosterMissingRealName(cid, enId, teamId) {
      if (!isSafeId(cid) || !isSafeId(enId) || !isSafeId(teamId)) return [];
      const { db, sdk } = await ready();
      // 同 listRosterPrivateOfEntry：teamId＋enId 都帶，代表才讀得到。
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/rosterPrivate`),
        sdk.where('teamId', '==', teamId),
        sdk.where('enId', '==', enId),
        sdk.limit(CP_READ_LIMIT.private),
      ));
      return snap.docs
        .filter((doc) => { const name = (doc.data() ?? {}).realName; return typeof name !== 'string' || name.trim() === ''; })
        .map((doc) => doc.id);
    },

    async getStaff(cid, uid) {
      if (!isSafeId(cid) || !isSafeId(uid)) return null;
      const { db, sdk } = await ready();
      const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}/staff/${uid}`));
      if (!snap.exists()) return null;
      const data = snap.data();
      return data ? staffFromDoc(uid, data) : null;
    },

    async listStaff(cid) {
      if (!isSafeId(cid)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/staff`),
        sdk.limit(STAFF_LIST_LIMIT),
      ));
      return snap.docs
        .map((doc) => assignmentFromDoc(doc.id, doc.data() ?? {}))
        .sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
    },

    async getStaffAssignment(cid, uid) {
      if (!isSafeId(cid) || !isSafeId(uid)) return null;
      const { db, sdk } = await ready();
      const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}/staff/${uid}`));
      if (!snap.exists()) return null;
      const data = snap.data();
      return data ? assignmentFromDoc(uid, data) : null;
    },

    async getStaffWithAssignment(cid, uid) {
      if (!isSafeId(cid) || !isSafeId(uid)) return { staff: null, assignment: null };
      const { db, sdk } = await ready();
      const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}/staff/${uid}`));
      if (!snap.exists()) return { staff: null, assignment: null };
      const data = snap.data();
      return data
        ? { staff: staffFromDoc(uid, data), assignment: assignmentFromDoc(uid, data) }
        : { staff: null, assignment: null };
    },

    async listMatches(cid) {
      if (!isSafeId(cid)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/matches`),
        sdk.limit(CP_READ_LIMIT.matches),
      ));
      return snap.docs
        .map((doc) => matchFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is MatchDoc => doc != null)
        .sort(compareMatch);
    },

    async getMatch(cid, mtId) {
      if (!isSafeId(cid) || !isSafeId(mtId)) return null;
      const { db, sdk } = await ready();
      const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}/matches/${mtId}`));
      if (!snap.exists()) return null;
      const data = snap.data();
      return data ? matchFromDoc(mtId, data) : null;
    },

    async getSummaryShard(cid, shardId) {
      if (!isSafeId(cid) || !isSafeId(shardId)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDoc(sdk.doc(db, `competitions/${cid}/summary/${shardId}`));
      if (!snap.exists()) return [];
      const data = snap.data();
      return data ? summaryEntriesFromDoc(data) : [];
    },

    async listSummary(cid) {
      const read = await readSummary(cid);
      return read.rows;
    },

    async listSummaryShards(cid) {
      return readSummary(cid);
    },

    async listStandings(cid) {
      if (!isSafeId(cid)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/standings`),
        sdk.limit(CP_READ_LIMIT.standings),
      ));
      return snap.docs
        .map((doc) => standingFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is StandingDoc => doc != null)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },

    async listEntriesForCrest(cid) {
      if (!isSafeId(cid)) return [];
      const cached = crestCache.get(cid);
      if (cached) return cached;
      const pending = (async () => {
        const { db, sdk } = await ready();
        const snap = await sdk.getDocs(sdk.query(
          sdk.collection(db, `competitions/${cid}/entries`),
          sdk.where('status', '==', 'approved'),
          sdk.limit(CP_READ_LIMIT.crest),
        ));
        return snap.docs
          .map((doc) => entryFromDoc(doc.id, doc.data() ?? {}))
          .filter((doc): doc is EntryDoc => doc != null);
      })();
      crestCache.set(cid, pending);
      try {
        return await pending;
      } catch (err) {
        crestCache.delete(cid);
        throw err;
      }
    },

    async listEntriesByTeams(cid, teamIds) {
      if (!isSafeId(cid)) return [];
      const ids = teamIds.filter(isSafeId).slice(0, 10);
      if (ids.length === 0) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/entries`),
        sdk.where('teamId', 'in', ids),
        sdk.limit(10),
      ));
      return snap.docs
        .map((doc) => entryFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is EntryDoc => doc != null);
    },

    async listApprovedInDivision(cid, dvId) {
      if (!isSafeId(cid) || !isSafeId(dvId)) return [];
      const { db, sdk } = await ready();
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/entries`),
        sdk.where('dvId', '==', dvId),
        sdk.where('status', '==', 'approved'),
        sdk.limit(CP_READ_LIMIT.slotEntries),
      ));
      return snap.docs
        .map((doc) => entryFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is EntryDoc => doc != null);
    },

    invalidateCrests(cid) {
      crestCache.delete(cid);
    },

    async listInvites(cid) {
      if (!isSafeId(cid)) return [];
      const { db, sdk } = await ready();
      // 只用等號篩選，不加 orderBy（免複合索引）；建立時間在記憶體排序。
      const snap = await sdk.getDocs(sdk.query(
        sdk.collection(db, `competitions/${cid}/invites`),
        sdk.where('status', '==', 'open'),
        sdk.limit(CP_INVITE_LIST_LIMIT),
      ));
      return snap.docs
        .map((doc) => inviteFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is InviteDoc => doc != null && doc.status === 'open')
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },

    async listReports(cid) {
      if (!isSafeId(cid)) return [];
      const { db, sdk } = await ready();
      const clauses: unknown[] = [];
      if (sdk.orderBy) clauses.push(sdk.orderBy('lastAt', 'desc'));
      clauses.push(sdk.limit(CP_REPORT_LIST_LIMIT));
      const snap = await sdk.getDocs(sdk.query(sdk.collection(db, `competitions/${cid}/reports`), ...clauses));
      return snap.docs
        .map((doc) => reportFromDoc(doc.id, doc.data() ?? {}))
        .filter((doc): doc is ReportDoc => doc != null)
        .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
    },
  };
}

let singleton: CompetitionsRepo | null = null;

/** 預設實作：資料庫是 getCpFirebase() 的 asia-main。import 本模組不會連線。 */
export function getCompetitionsRepo(): CompetitionsRepo {
  if (!singleton) {
    singleton = createCompetitionsRepo({
      getDb: async () => (await getCpFirebase()).db,
      loadSdk: async () => (await import('firebase/firestore')) as unknown as CpFirestoreSdk,
    });
  }
  return singleton;
}

/** 測試用。 */
export function _resetCompetitionsRepoForTest(): void {
  singleton = null;
}
