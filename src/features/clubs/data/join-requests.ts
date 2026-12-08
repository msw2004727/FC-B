/**
 * 俱樂部入隊申請的審核資料層（club-unify §10.3／§10.5／§10.14）。只讀；審核本身走 membership.reviewTeamJoinRequest。
 *
 * 契約：
 * - 集中文件 `teams/{teamDocId}/joinRequests/{applicantUid}`：伺服器（Admin SDK）寫，Rules 只讓本隊幹部、全站管理、管理員讀
 *   （申請人只能 get 自己那份，本檔不做申請人端讀取）。路徑一律用俱樂部文件代號（_docId 優先）。
 * - 欄位：applicantUid、groupId、previousGroupIds（≤5 輪）、status（pending／rejected…）、requestedAt、reviewedAt、reviewerName。
 * - 待審清單＝集中文件 pending ∪ 自己收件匣裡的待審副本（舊前端或伺服器上線前送出、沒有集中文件的申請），以 groupId 去重；
 *   §10.14：副本不設天數門檻。同一位申請人只留一列（集中文件優先，否則取最新一輪副本）。
 * - 讀取量：只要徽章數字時 count 1 次；開清單一頁最多 50 筆＋申請人 users 文件各 1 份；載入更多每頁同樣上限。
 * - 索引：主查詢 status == pending 依 requestedAt 由舊到新，需要複合索引 joinRequests (status ASC, requestedAt ASC)；
 *   索引還沒建好（failed-precondition）時退回只用 status 條件、依文件代號分頁，再於前端依時間排序。
 * - 送審的 teamId 維持申請當時的格式：集中文件用 team.id（與 requestTeamJoin 寫進副本的 meta.teamId 相同），副本用它自己的 meta.teamId。
 */

import type { DocumentSnapshot } from 'firebase/firestore';

import { getFirebase } from '@/data/firebase';
import { teams as teamsCollection, users as usersCollection } from '@/data/paths';
import { effectiveActionStatus, getMessageTimeMs, type InboxMessage } from '@/features/inbox/data/inbox-repo';
import type { ReviewTeamJoinResponse } from '@/data/contract/callables';
import { subgroupTeamDocId } from './subgroups';
import type { ClubViewer, TeamDoc } from './types';

export const JOIN_REQUESTS_PAGE_SIZE = 50;
const JOIN_REQUESTS = 'joinRequests';
const REVIEW_ADMIN_ROLES = new Set(['admin', 'super_admin']);

/** 一列待審申請；teamId／groupId 原樣送給 reviewTeamJoin。 */
export interface PendingJoinRequest {
  applicantUid: string;
  groupId: string;
  teamId: string;
  requestedAtMs: number;
  source: 'central' | 'inbox';
  /** 副本上的申請人名稱（users 文件讀不到時的備用名）。 */
  fallbackName: string;
}

export interface JoinRequestPage {
  items: PendingJoinRequest[];
  /** 集中文件的分頁游標；null＝沒有下一頁。 */
  cursor: DocumentSnapshot | null;
}

export interface ApplicantProfile {
  exists: boolean;
  name: string;
  pictureUrl: string | null;
  teamIds: string[];
}

function trim(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function toMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object') {
    const v = value as { toMillis?: () => number; seconds?: unknown };
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
  }
  return 0;
}

function hasUid(list: unknown, uid: string): boolean {
  return Array.isArray(list) && list.some((item) => trim(item) === uid);
}

/**
 * 誰能審核：與伺服器 reviewTeamJoin 一致——本隊幹部（isTeamStaffForData：captainUid、creatorUid、ownerUid、leaderUid、
 * leaderUids、coachUids，去空白比對），或角色 admin／super_admin，或有 team.manage_all。
 */
export function canReviewJoinRequests(
  viewer: (ClubViewer & { role?: string | null }) | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  const uid = trim(viewer?.uid);
  if (!team || !viewer || !uid) return false;
  if (REVIEW_ADMIN_ROLES.has(trim(viewer.role))) return true;
  if (viewer.hasPermission('team.manage_all')) return true;
  return trim(team.captainUid) === uid
    || trim(team.creatorUid) === uid
    || trim(team.ownerUid) === uid
    || trim(team.leaderUid) === uid
    || hasUid(team.leaderUids, uid)
    || hasUid(team.coachUids, uid);
}

/** 自己收件匣裡、屬於這個俱樂部（meta.teamId 等於 team.id 或文件代號）的待審入隊副本。 */
export function pickInboxJoinCopies(messages: readonly InboxMessage[], team: TeamDoc): PendingJoinRequest[] {
  const ids = new Set([trim(team.id), subgroupTeamDocId(team)].filter(Boolean));
  const out: PendingJoinRequest[] = [];
  for (const msg of messages) {
    if (msg?.actionType !== 'team_join_request' || effectiveActionStatus(msg) !== 'pending') continue;
    const meta = (msg.meta ?? {}) as Record<string, unknown>;
    const teamId = trim(meta['teamId']);
    const applicantUid = trim(meta['applicantUid']);
    const groupId = trim(meta['groupId']);
    if (!teamId || !ids.has(teamId) || !applicantUid || !groupId) continue;
    out.push({
      applicantUid,
      groupId,
      teamId,
      requestedAtMs: getMessageTimeMs(msg),
      source: 'inbox',
      fallbackName: trim(meta['applicantName']),
    });
  }
  return out;
}

interface CentralRow extends PendingJoinRequest {
  coveredGroupIds: string[];
}

/**
 * 合併集中文件與副本（§10.3）：副本的 groupId 是某份集中文件的本輪或舊輪（previousGroupIds）就略過；
 * 同一位申請人只留一列——有集中文件用集中文件，否則取最新一輪副本。由舊到新排序。
 */
export function mergeJoinRequests(
  central: readonly CentralRow[],
  inbox: readonly PendingJoinRequest[],
): PendingJoinRequest[] {
  const covered = new Set<string>();
  const byApplicant = new Map<string, PendingJoinRequest>();
  for (const row of central) {
    for (const g of row.coveredGroupIds) covered.add(g);
    const { coveredGroupIds: _ignored, ...item } = row;
    byApplicant.set(row.applicantUid, item);
  }
  for (const copy of inbox) {
    if (covered.has(copy.groupId)) continue;
    const existing = byApplicant.get(copy.applicantUid);
    if (existing && (existing.source === 'central' || existing.requestedAtMs >= copy.requestedAtMs)) continue;
    byApplicant.set(copy.applicantUid, copy);
  }
  return [...byApplicant.values()].sort((a, b) => a.requestedAtMs - b.requestedAtMs);
}

async function context(teamDocId: string) {
  const docId = trim(teamDocId);
  if (!docId || docId.includes('/')) throw new Error('[join-requests] team doc id missing');
  const [fs, { db }] = await Promise.all([import('firebase/firestore'), getFirebase()]);
  return { fs, db, col: fs.collection(db, teamsCollection, docId, JOIN_REQUESTS) };
}

/** 集中文件的待審數（count 聚合，1 次讀取起跳）。 */
export async function countPendingJoinRequests(teamDocId: string): Promise<number> {
  const { fs, col } = await context(teamDocId);
  const snap = await fs.getCountFromServer(fs.query(col, fs.where('status', '==', 'pending')));
  return snap.data().count;
}

function parseCentral(snap: DocumentSnapshot, teamId: string): CentralRow | null {
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  const applicantUid = trim(data['applicantUid']) || snap.id;
  const groupId = trim(data['groupId']);
  if (!applicantUid || !groupId || trim(data['status']) !== 'pending') return null;
  const previous = Array.isArray(data['previousGroupIds']) ? data['previousGroupIds'].map(trim).filter(Boolean) : [];
  return {
    applicantUid,
    groupId,
    teamId,
    requestedAtMs: toMs(data['requestedAt']),
    source: 'central',
    fallbackName: '',
    coveredGroupIds: [groupId, ...previous],
  };
}

function isMissingIndex(err: unknown): boolean {
  const code = err && typeof err === 'object' ? String((err as { code?: unknown }).code ?? '') : '';
  return code === 'failed-precondition' || code === 'firestore/failed-precondition';
}

/** 集中文件一頁（最多 50 筆，由舊到新）；cursor 傳上一頁回傳的游標。 */
export async function loadCentralJoinRequests(
  team: TeamDoc,
  cursor: DocumentSnapshot | null = null,
): Promise<{ rows: CentralRow[]; cursor: DocumentSnapshot | null }> {
  const { fs, col } = await context(subgroupTeamDocId(team));
  const teamId = trim(team.id) || subgroupTeamDocId(team);
  const pending = fs.where('status', '==', 'pending');
  const after = cursor ? [fs.startAfter(cursor)] : [];
  let snap;
  try {
    snap = await fs.getDocs(fs.query(col, pending, fs.orderBy('requestedAt', 'asc'), ...after, fs.limit(JOIN_REQUESTS_PAGE_SIZE)));
  } catch (err) {
    if (!isMissingIndex(err)) throw err;
    // 複合索引尚未部署：只用單欄位條件，依文件代號分頁，這一頁在前端依時間排序。
    snap = await fs.getDocs(fs.query(col, pending, ...after, fs.limit(JOIN_REQUESTS_PAGE_SIZE)));
  }
  const rows: CentralRow[] = [];
  snap.docs.forEach((d) => {
    const row = parseCentral(d, teamId);
    if (row) rows.push(row);
  });
  rows.sort((a, b) => a.requestedAtMs - b.requestedAtMs);
  const last = snap.docs.length === JOIN_REQUESTS_PAGE_SIZE ? snap.docs[snap.docs.length - 1] ?? null : null;
  return { rows, cursor: last };
}

/** 申請人顯示資料：讀 users/{uid}（每人 1 份，並行）；文件不存在回 exists=false。單筆失敗當作名稱未知、不擋整份清單。 */
export async function loadApplicantProfiles(uids: readonly string[]): Promise<Map<string, ApplicantProfile>> {
  const unique = [...new Set(uids.map(trim).filter(Boolean))];
  const out = new Map<string, ApplicantProfile>();
  if (unique.length === 0) return out;
  const [fs, { db }] = await Promise.all([import('firebase/firestore'), getFirebase()]);
  await Promise.all(unique.map(async (uid) => {
    try {
      const snap = await fs.getDoc(fs.doc(db, usersCollection, uid));
      if (!snap.exists()) {
        out.set(uid, { exists: false, name: '', pictureUrl: null, teamIds: [] });
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      const teamIds = Array.isArray(data['teamIds']) ? data['teamIds'].map(trim).filter(Boolean) : [];
      const single = trim(data['teamId']);
      if (single && !teamIds.includes(single)) teamIds.push(single);
      out.set(uid, {
        exists: true,
        name: trim(data['displayName']) || trim(data['name']),
        pictureUrl: trim(data['pictureUrl']) || null,
        teamIds,
      });
    } catch {
      // 讀不到不代表帳號不存在：保留可審狀態，只是沒有名稱與頭像。
    }
  }));
  return out;
}

/** 申請人已在這個俱樂部（teamIds 含文件代號或 id）。 */
export function isApplicantAlreadyMember(profile: ApplicantProfile | undefined, team: TeamDoc): boolean {
  if (!profile?.exists) return false;
  const ids = [trim(team.id), subgroupTeamDocId(team)].filter(Boolean);
  return profile.teamIds.some((id) => ids.includes(id));
}

export type ReviewOutcome =
  | { kind: 'done' }
  | { kind: 'alreadyReviewed'; decision: 'approve' | 'reject'; reviewerName: string }
  | { kind: 'alreadyMember' };

/**
 * reviewTeamJoin 回應 → 清單結果：先到者已處理（alreadyReviewed）帶他的決定與名字；同意時申請人早已是成員回 alreadyMember；
 * 其餘（含 ignored 的舊輪次被結案）視為完成。
 */
export function toReviewOutcome(res: ReviewTeamJoinResponse | null | undefined, action: 'approve' | 'reject'): ReviewOutcome {
  if (res?.alreadyReviewed === true) {
    const status = trim(res.actionStatus);
    if (status === 'approved' || status === 'rejected') {
      return { kind: 'alreadyReviewed', decision: status === 'approved' ? 'approve' : 'reject', reviewerName: trim(res.reviewerName) };
    }
    return { kind: 'done' };
  }
  if (action === 'approve' && res?.alreadyMember === true && res?.membershipAdded !== true) return { kind: 'alreadyMember' };
  return { kind: 'done' };
}
