/**
 * 俱樂部成員資格寫入（FC-B p46 teams）。
 *
 * 決策：
 * - 退出 → 前端直寫 `users/{uid}`；payload 形狀必須通過 Rules 的 `isTeamFieldShrinkOrClear`；
 *   `updatedAt` 用 `serverTimestamp()`。
 * - 不寫 `teams.members`；退出、審核同意後 best-effort 呼叫 Callable `recountTeamMembers` 由伺服器重算。
 * - 角色重算只走 `autoPromoteTeamRole` Callable。
 * - 申請加入走 `deliverToInbox` + `enqueuePrivilegedLineNotification` + `writeAuditLog`；
 *   伺服器回 JOIN_REQUEST_PENDING／JOIN_REQUEST_COOLDOWN 時拋 JoinRequestBlockedError（帶 retryAfterHours），不再投遞其他幹部。
 * - 審核（同意／拒絕）一律走 Callable `reviewTeamJoin`（club-unify §10.4）：伺服器把關幹部身分、寫會籍、
 *   更新同輪副本與集中文件、通知申請人；前端不直寫 users、不呼叫 syncGroupActionStatus、不自發通知。
 *   取代 T-090 的「自建俱樂部走 Callable、既有俱樂部前端直寫」雙路徑；忽略（ignored）已無入口，一併移除。
 * - 名稱比對分支不移植（R-ID-002），只以 uid 判定。
 * - best-effort 副作用（audit log／推播／recount）失敗只 warn，不得讓主結果失敗；
 *   主要寫入（users/updateDoc、deliverToInbox-of-request）失敗往外拋。
 *
 * ASSUMPTION: buildLeaveMembershipUpdate 只拿到 selfDoc，無法作 `ApiService.getTeam(id)` 名稱補齊；
 * 這裡以 selfDoc.teamNames 為優先，缺名時用 teamId 補位，與 A 於 `handleLeaveTeam` 中的
 * `teamObj ? teamObj.name : id` 精神一致（A 會重新查 team 名稱）。若不回寫團隊名稱在 Rules
 * 上不影響（`isTeamFieldShrinkOrClear` 只檢查字串型別與 teamName == teamNames[0]）。
 */

import { withSubmitting } from '@/core/submit-guard';
import { tallyWrite } from '@/core/tally';
import type { Firestore } from 'firebase/firestore';

import { callFn } from '@/data/callables';
import type {
  EnqueuePrivilegedLineNotificationRequest,
  ReviewTeamJoinResponse,
  WriteAuditLogRequest,
} from '@/data/contract/callables';
import { deliverInboxMessage as deliverInbox, type InboxDeliveryExtra } from '@/data/inbox-delivery';
import {
  pickRelationKeys,
  RELATION_KEY_NAMES,
  type NotificationRelationKeys,
} from '@/data/notification-relation-keys';
import { getFirebase } from '@/data/firebase';
import { users } from '@/data/paths';
import { t } from '@/i18n/i18n';

import type { TeamDoc, TeamMember } from './types';
import { extractCallableReason, teamJoinReviewErrorKey, UserFacingError } from './user-team-errors';

/* ── 型別 ─────────────────────────────────────────── */

export interface MembershipNormalized {
  ids: string[];
  names: string[];
}

export interface LeaveMembershipUpdate {
  teamId: string | null;
  teamName: string | null;
  teamIds: string[];
  teamNames: string[];
}

export interface RequestTeamJoinInput {
  team: TeamDoc;
  applicant: TeamMember;
}

export interface LeaveTeamInput {
  team: TeamDoc;
  self: TeamMember;
}

export interface LeaveTeamResult {
  stillStaff: boolean;
}

/* ── 純函式 ───────────────────────────────────────── */

/**
 * 對應 A `handleTeamJoinAction` 內的 `normalizeMembership`。
 * 優先讀 `teamIds`/`teamNames`，再 push `teamId`/`teamName`；以 id 去重。
 * 缺名時回傳空字串（保留 A 的原始輸出；補位由呼叫端處理）。
 */
export function normalizeMembership(
  userDoc: Record<string, unknown> | null | undefined,
): MembershipNormalized {
  const ids: string[] = [];
  const names: string[] = [];
  const seen = new Set<string>();
  const pushMember = (id: unknown, name: unknown): void => {
    const tid = String(id ?? '').trim();
    if (!tid || seen.has(tid)) return;
    seen.add(tid);
    ids.push(tid);
    names.push(String(name ?? '').trim());
  };

  const teamIds = (userDoc as { teamIds?: unknown } | null | undefined)?.teamIds;
  const teamNames = (userDoc as { teamNames?: unknown } | null | undefined)?.teamNames;
  if (Array.isArray(teamIds)) {
    teamIds.forEach((id, idx) => {
      const name = Array.isArray(teamNames) ? (teamNames[idx] as unknown) : '';
      pushMember(id, name);
    });
  }
  pushMember(
    (userDoc as { teamId?: unknown } | null | undefined)?.teamId,
    (userDoc as { teamName?: unknown } | null | undefined)?.teamName,
  );
  return { ids, names };
}

/**
 * 對應 A `handleLeaveTeam` 的 `userTeamUpdates`。
 * 剩餘隊伍 → 取下一隊為第一順位；全部退出 → 清空（必須符合 Rules 的 clear 分支）。
 *
 * ASSUMPTION: 純函式無法做 `ApiService.getTeam(id)` 名稱查詢；
 * 以 selfDoc.teamNames 為主、缺名時用 id 補位（A 則以當下 team 名稱補齊）。
 */
export function buildLeaveMembershipUpdate(
  selfDoc: Record<string, unknown> | null | undefined,
  teamId: string,
): LeaveMembershipUpdate {
  const targetId = String(teamId ?? '').trim();
  const membership = normalizeMembership(selfDoc);
  const remaining: Array<{ id: string; name: string }> = [];
  for (let i = 0; i < membership.ids.length; i += 1) {
    const id = membership.ids[i]!;
    if (id === targetId) continue;
    const rawName = membership.names[i] ?? '';
    remaining.push({ id, name: rawName || id });
  }
  if (remaining.length === 0) {
    return { teamId: null, teamName: null, teamIds: [], teamNames: [] };
  }
  return {
    teamId: remaining[0]!.id,
    teamName: remaining[0]!.name,
    teamIds: remaining.map((r) => r.id),
    teamNames: remaining.map((r) => r.name),
  };
}

/* ── 內部 helper ──────────────────────────────────── */

const SYSTEM_CATEGORY = 'system';
const SYSTEM_CATEGORY_NAME = '系統';

function trimUid(value: unknown): string {
  return String(value ?? '').trim();
}

function trimName(value: unknown): string {
  return String(value ?? '').trim();
}

function getApplicantName(applicant: TeamMember): string {
  return (
    trimName(applicant.displayName)
    || trimName(applicant.name)
    || trimName(applicant.nickname)
    || trimName(applicant._docId)
    || '未知'
  );
}

/**
 * 收集 staff UID（captainUid、leaderUids、coachUids）。
 * 名稱比對一律不移植（R-ID-002）。
 */
function collectStaffUids(team: TeamDoc | null | undefined): string[] {
  if (!team) return [];
  const set = new Set<string>();

  const captain = trimUid(team.captainUid);
  if (captain) set.add(captain);

  const leaders = Array.isArray(team.leaderUids)
    ? team.leaderUids
    : (team.leaderUid ? [team.leaderUid] : []);
  for (const raw of leaders) {
    const uid = trimUid(raw);
    if (uid) set.add(uid);
  }

  if (Array.isArray(team.coachUids)) {
    for (const raw of team.coachUids) {
      const uid = trimUid(raw);
      if (uid) set.add(uid);
    }
  }

  return [...set];
}

function isStillTeamStaff(team: TeamDoc | null | undefined, uid: string): boolean {
  if (!team || !uid) return false;
  if (trimUid(team.captainUid) === uid) return true;
  const leaders = Array.isArray(team.leaderUids)
    ? team.leaderUids
    : (team.leaderUid ? [team.leaderUid] : []);
  if (leaders.map((l) => trimUid(l)).includes(uid)) return true;
  if (Array.isArray(team.coachUids) && team.coachUids.map((c) => trimUid(c)).includes(uid)) {
    return true;
  }
  return false;
}

interface BuildInboxMessageInput {
  title: string;
  body: string;
  senderName: string;
  actionType?: string | null;
  actionStatus?: string | null;
  meta?: Record<string, unknown> | null;
  source?: string;
  relationKeys?: NotificationRelationKeys;
}

async function getDb(): Promise<Firestore> {
  const { db } = await getFirebase();
  return db as unknown as Firestore;
}

/** best-effort：失敗時 warn（帶函式名與 teamId），不往外拋。 */
async function runBestEffort(
  fn: () => Promise<unknown>,
  label: string,
  teamId: string,
): Promise<void> {
  try {
    await fn();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[membership] ${label} failed`, { teamId, error: err });
  }
}

/**
 * 照 A `_deliverMessageWithLinePush(title, body, 'system', '系統', targetUid, senderName, extra)`；
 * 訊息物件由共用的 inbox-delivery 產生（欄位與 A `_deliverMessageToInbox` 相同）。
 * fromUid 由伺服器強制為呼叫者，這裡不傳。
 */
async function deliverInboxMessage(
  targetUid: string,
  input: BuildInboxMessageInput,
): Promise<Record<string, unknown> | null> {
  const extra: InboxDeliveryExtra = {};
  if (input.actionType != null) extra.actionType = input.actionType;
  if (input.actionStatus != null) extra.actionStatus = input.actionStatus;
  if (input.meta != null) extra.meta = input.meta;
  const relationKeys = pickRelationKeys(input.relationKeys);
  return deliverInbox({
    title: input.title,
    body: input.body,
    category: SYSTEM_CATEGORY,
    categoryName: SYSTEM_CATEGORY_NAME,
    targetUid,
    senderName: input.senderName,
    senderUid: null,
    extra,
    ...(input.source ? { source: input.source } : {}),
    ...(Object.keys(relationKeys).length > 0 ? { relationKeys } : {}),
  });
}

/** A41：只走 enqueuePrivilegedLineNotification；dedupeKey 沿用站內信的 dedupeKey（照 A `_deliverMessageWithLinePush`）。 */
async function enqueuePrivilegedLine(input: {
  uid: string;
  title: string;
  body: string;
  source: string;
  dedupeKey?: unknown;
  relationKeys?: NotificationRelationKeys;
}): Promise<unknown> {
  const request: EnqueuePrivilegedLineNotificationRequest = {
    uid: input.uid,
    title: input.title,
    body: input.body,
    category: SYSTEM_CATEGORY,
    source: input.source,
  };
  if (typeof input.dedupeKey === 'string' && input.dedupeKey) request.dedupeKey = input.dedupeKey;
  const relationKeys = pickRelationKeys(input.relationKeys);
  for (const name of RELATION_KEY_NAMES) {
    const value = relationKeys[name];
    if (value) request[name] = value;
  }
  return callFn('enqueuePrivilegedLineNotification', request);
}

async function writeAudit(payload: Omit<WriteAuditLogRequest, 'source'>): Promise<unknown> {
  return callFn('writeAuditLog', { ...payload, source: 'web' });
}

/* ── 入隊審核：一律走 Callable reviewTeamJoin（club-unify §10.4） ─────── */

/** 送給 reviewTeamJoin 的一筆申請；teamId 維持申請當時的格式（meta.teamId／team.id），不得改成別的代號。 */
export interface TeamJoinReviewTarget {
  teamId: string;
  groupId: string;
  applicantUid: string;
  /** 審計紀錄的顯示名稱（不影響審核）。 */
  teamName?: string;
}

/**
 * 同意／拒絕入隊申請：所有俱樂部都走 Callable `reviewTeamJoin`（伺服器把關幹部身分、寫會籍、更新同輪所有副本與集中文件、通知申請人）。
 * 取代 T-090 只有自建俱樂部走 Callable、官方俱樂部前端直寫＋syncGroupActionStatus 的雙路徑（§10.4／§10.11：站內信不再審，只在成員頁審）。
 * 錯誤轉成使用者文案（UserFacingError），不露出原始錯誤。
 */
export function reviewTeamJoinRequest(
  target: TeamJoinReviewTarget,
  action: 'approve' | 'reject',
): Promise<ReviewTeamJoinResponse> {
  return withSubmitting('club-save', () => runTeamJoinReview(target, action));
}

async function runTeamJoinReview(
  target: TeamJoinReviewTarget,
  action: 'approve' | 'reject',
): Promise<ReviewTeamJoinResponse> {
  const teamId = trimUid(target?.teamId);
  const groupId = trimName(target?.groupId);
  const applicantUid = trimUid(target?.applicantUid);
  if (!teamId || !groupId || !applicantUid) {
    throw new UserFacingError(t('clubs.joinReview.error.notFound'));
  }

  let response: ReviewTeamJoinResponse;
  try {
    response = await callFn('reviewTeamJoin', { teamId, groupId, applicantUid, action });
  } catch (err) {
    // 不露出原始錯誤；原因碼對照使用者文案。
    throw new UserFacingError(t(teamJoinReviewErrorKey(err)), extractCallableReason(err));
  }
  // 這一輪已結案：同一瀏覽器若存著申請人這隊的 groupId，清掉（退修 r2，Opus P3）。
  if (response?.actionStatus === 'approved' || response?.actionStatus === 'rejected') {
    clearJoinGroupId(applicantUid, teamId);
  }

  if (response?.membershipAdded === true) {
    await runBestEffort(
      () => callFn('recountTeamMembers', { teamId }),
      'reviewTeamJoin.recountTeamMembers',
      teamId,
    );
  }
  // 審計紀錄只在本次真的做出決定時寫；不等待，失敗只記 warn（runBestEffort 不會 reject）。
  if (response?.alreadyReviewed === false) {
    const approved = action === 'approve';
    void runBestEffort(
      () =>
        writeAudit({
          action: approved ? 'team_join_approve' : 'team_join_reject',
          targetType: 'team',
          targetId: teamId,
          targetLabel: trimName(target?.teamName),
          result: 'success',
          meta: { teamId, statusTo: approved ? 'approved' : 'rejected' },
        }),
      approved ? 'reviewTeamJoin.writeAuditLog.approve' : 'reviewTeamJoin.writeAuditLog.reject',
      teamId,
    );
  }
  return response;
}

/* ── 非同步：申請加入 ─────────────────────────────── */

export type JoinRequestBlockedCode = 'JOIN_REQUEST_PENDING' | 'JOIN_REQUEST_COOLDOWN';

/** 伺服器擋下重複申請（審核中／被拒冷卻中）；retryAfterHours 取自錯誤 details，至少 1。 */
export class JoinRequestBlockedError extends Error {
  readonly code: JoinRequestBlockedCode;
  readonly retryAfterHours: number;

  constructor(code: JoinRequestBlockedCode, retryAfterHours: number) {
    super(code);
    this.name = 'JoinRequestBlockedError';
    this.code = code;
    this.retryAfterHours = retryAfterHours;
  }
}

function toJoinRequestBlocked(err: unknown): JoinRequestBlockedError | null {
  const reason = extractCallableReason(err);
  if (reason !== 'JOIN_REQUEST_PENDING' && reason !== 'JOIN_REQUEST_COOLDOWN') return null;
  const details = err && typeof err === 'object' ? (err as { details?: unknown }).details : null;
  const raw = details && typeof details === 'object'
    ? Number((details as Record<string, unknown>)['retryAfterHours'])
    : NaN;
  const hours = Number.isFinite(raw) ? Math.min(24, Math.max(1, Math.ceil(raw))) : 24;
  return new JoinRequestBlockedError(reason, hours);
}

export function requestTeamJoin(input: RequestTeamJoinInput): Promise<{ groupId: string } | void> {
  return withSubmitting('club-save', () => runTeamJoinRequest(input));
}

async function runTeamJoinRequest({
  team,
  applicant,
}: RequestTeamJoinInput): Promise<{ groupId: string } | void> {
  const teamId = trimUid(team?.id);
  const teamName = trimName(team?.name);
  const applicantUid = trimUid(applicant?.uid ?? applicant?._docId);
  const applicantName = getApplicantName(applicant ?? {});

  if (!teamId) {
    throw new Error('[membership] requestTeamJoin: team.id is required');
  }
  if (!applicantUid) {
    throw new Error('[membership] requestTeamJoin: applicant.uid is required');
  }

  const staffUids = collectStaffUids(team);
  if (staffUids.length === 0) {
    throw new Error('[membership] requestTeamJoin: no staff to review');
  }

  const groupId = resolveJoinGroupId(applicantUid, teamId);
  const body = `${applicantName} 申請加入「${teamName}」俱樂部，請審核此申請。`;
  const meta = { teamId, teamName, applicantUid, applicantName, groupId };
  const relationKeys = pickRelationKeys({ teamId, applicantUid });

  // 逐位幹部投遞；單一失敗只 warn；全部失敗視為主結果失敗。
  let successCount = 0;
  const envelope = staffUids.map((staffUid) => ({ staffUid }));
  for (const { staffUid } of envelope) {
    let delivered: Record<string, unknown> | null = null;
    try {
      delivered = await deliverInboxMessage(staffUid, {
        title: '俱樂部加入申請',
        body,
        senderName: applicantName,
        actionType: 'team_join_request',
        actionStatus: 'pending',
        meta,
        source: 'team_join_request',
        relationKeys,
      });
      successCount += 1;
    } catch (err) {
      // 審核中／冷卻中是針對申請人本身，換別的幹部也一樣會被擋：直接停，不送 LINE。
      const blocked = toJoinRequestBlocked(err);
      if (blocked) {
        // 冷卻中＝上一輪已被拒絕結案，冷卻過後要用新的一輪。
        if (blocked.code === 'JOIN_REQUEST_COOLDOWN') clearJoinGroupId(applicantUid, teamId);
        throw blocked;
      }
      // eslint-disable-next-line no-console
      // R-SAFE-012：log 不印收件人 UID。
      console.warn('[membership] requestTeamJoin.deliverToInbox failed', {
        teamId,
        error: err,
      });
    }
    await runBestEffort(
      () =>
        enqueuePrivilegedLine({
          uid: staffUid,
          title: '俱樂部加入申請',
          body,
          source: 'team_join_request',
          dedupeKey: delivered?.['dedupeKey'],
          relationKeys,
        }),
      'requestTeamJoin.enqueuePrivilegedLineNotification',
      teamId,
    );
  }

  if (successCount === 0) {
    throw new Error('[membership] requestTeamJoin: all staff deliveries failed');
  }

  await runBestEffort(
    () =>
      writeAudit({
        action: 'team_join_request',
        targetType: 'team',
        targetId: teamId,
        targetLabel: teamName,
        result: 'success',
        meta: { teamId },
      }),
    'requestTeamJoin.writeAuditLog',
    teamId,
  );

  return { groupId };
}

/* ── 入隊申請：重試沿用同一輪 groupId ───────────────── */

/**
 * 顧問 §3.1438②：每次申請都換新 groupId 時，第一輪只投遞到部分幹部、或其實成功只是回應遺失，
 * 使用者重試會被伺服器當成新一輪而擋 24 小時（JOIN_REQUEST_PENDING）。
 * 改成同一位使用者對同一個俱樂部 24 小時內沿用同一個 groupId（sessionStorage，key 綁 uid＋teamId）；
 * 伺服器對已投遞過的幹部回 delivered: 0、同一封信回 already-exists，前端都當成功（inbox-delivery 已處理）。
 * 儲存不可用或資料壞掉時退回產生新 groupId（同 clubs-session 的寫法，全部包 try/catch）。
 */
const JOIN_GROUP_TTL_MS = 24 * 60 * 60 * 1000; // 同 club-policy JOIN_REQUEST_COOLDOWN_MS
// 同伺服器 team-join-request-delivery.js GROUP_ID_RE。
const JOIN_GROUP_ID_RE = /^tjr_\d{10,16}_[a-z0-9]{1,8}$/;

function joinGroupStorageKey(uid: string, teamId: string): string | undefined {
  if (!uid || !teamId || uid.includes(':') || teamId.includes(':')) return undefined;
  return `club-join-group:${uid}:${teamId}`;
}

function newJoinGroupId(nowMs: number): string {
  return `tjr_${nowMs}_${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
}

function removeStoredJoinGroup(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // 儲存不可用：略過。
  }
}

/** 24 小時內沿用上次的 groupId；沒有、過期或壞資料就產生新的並記下。 */
export function resolveJoinGroupId(uid: string, teamId: string, nowMs: number = Date.now()): string {
  const key = joinGroupStorageKey(uid, teamId);
  if (key) {
    let raw: string | null = null;
    try {
      raw = window.sessionStorage.getItem(key);
    } catch {
      raw = null;
    }
    if (raw !== null) {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
      const rec = parsed as { groupId?: unknown; createdAt?: unknown } | null;
      if (
        rec && typeof rec === 'object'
        && typeof rec.groupId === 'string' && JOIN_GROUP_ID_RE.test(rec.groupId)
        && typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
        && nowMs >= rec.createdAt && nowMs - rec.createdAt < JOIN_GROUP_TTL_MS
      ) {
        return rec.groupId;
      }
      removeStoredJoinGroup(key);
    }
  }
  const groupId = newJoinGroupId(nowMs);
  if (key) {
    try {
      window.sessionStorage.setItem(key, JSON.stringify({ groupId, createdAt: nowMs }));
    } catch {
      // 儲存不可用：這次照樣送，只是重試時不能沿用。
    }
  }
  return groupId;
}

/**
 * 這一輪已結案就清掉暫存的 groupId，之後再申請算新一輪（退修 r2，Opus P3：被剔除不經過 leaveTeam，
 * 沿用已同意的 groupId 會讓新申請在審核時被當成「已由X同意」吞掉）。
 * 呼叫點：退出成功、頁面確認已是成員、審核回 approved／rejected、申請被回冷卻中。
 */
export function clearJoinGroupId(uid: string, teamId: string): void {
  const key = joinGroupStorageKey(uid, teamId);
  if (key) removeStoredJoinGroup(key);
}

/* ── 非同步：退出 ─────────────────────────────────── */

export function leaveTeam(input: LeaveTeamInput): Promise<LeaveTeamResult> {
  return withSubmitting('club-save', () => runLeaveTeam(input));
}

async function runLeaveTeam({
  team,
  self,
}: LeaveTeamInput): Promise<LeaveTeamResult> {
  const teamId = trimUid(team?.id);
  const uid = trimUid(self?.uid ?? self?._docId);
  if (!teamId) throw new Error('[membership] leaveTeam: team.id is required');
  if (!uid) throw new Error('[membership] leaveTeam: self.uid is required');

  // 讀 live self doc（Rules 以 server 端 oldData 為基準；避免 stale self 造成 rules 拒絕）
  const db = await getDb();
  const { doc, getDoc, updateDoc, serverTimestamp } = await import('firebase/firestore');
  const selfSnap = await getDoc(doc(db, users, uid));
  const liveData = (selfSnap.exists() ? selfSnap.data() : (self as Record<string, unknown>))
    || {};

  // build
  const update = buildLeaveMembershipUpdate(liveData, teamId);

  // 主要寫入：users/{uid}
  await tallyWrite('club_leave', () => updateDoc(doc(db, users, uid), {
    ...update,
    updatedAt: serverTimestamp(),
  }));

  // stillStaff：僅由 team 端 staff 陣列判定（B 不寫 teams.coachUids）
  const stillStaff = isStillTeamStaff(team, uid);

  // 角色重算走 Callable（best-effort）
  await runBestEffort(
    () => callFn('autoPromoteTeamRole', { targetUid: uid, teamId }),
    'leaveTeam.autoPromoteTeamRole',
    teamId,
  );

  // K3：人數交給伺服器 recountTeamMembers 重算（best-effort，失敗不擋退出）。
  await runBestEffort(
    () => callFn('recountTeamMembers', { teamId }),
    'leaveTeam.recountTeamMembers',
    teamId,
  );

  clearJoinGroupId(uid, teamId);
  return { stillStaff };
}
