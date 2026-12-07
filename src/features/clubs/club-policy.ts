import { BASE_ROLE_LEVEL_MAP } from '@/features/profile/data/permissions';
import {
  canEditTeamByRoleOrCaptain,
  canManageTeamMembers,
  getTeamStaffIdentity,
  isCurrentTeamOwner,
} from './data/team-detail-model';
import { isUserInTeam } from './data/team-list-model';
import type { TeamUserLike } from './data/team-list-model';
import type { ClubViewer as ClubMemberViewer, TeamDoc } from './data/types';

/** M-119：俱樂部詳情是否要求登入（照 A js/modules/team/team-detail.js:997-1000）；改成 false 即開放訪客。 */
export const CLUB_DETAIL_REQUIRES_LOGIN = true;

export { isUserCapabilityTeam, USER_CAPABILITY_TEAM_SOURCE } from './data/team-source';
export { isCurrentTeamOwner } from './data/team-detail-model';

/** M-117：加入申請「審核中」與「被拒絕」冷卻毫秒數（照 A js/modules/team/team-form-join.js _TEAM_JOIN_REQUEST_COOLDOWN_MS = 24 * 60 * 60 * 1000）。 */
export const JOIN_REQUEST_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** 只取判斷需要的最小欄位，與 useViewer() 的 ViewerView 相容（uid 為 null 代表訪客）。 */
export interface ClubViewer {
  readonly uid: string | null;
}

/**
 * 訪客是否可開啟俱樂部詳情。
 * - requiresLogin 預設取 CLUB_DETAIL_REQUIRES_LOGIN；參數存在只為了單元測試可覆蓋兩種設定。
 * - requiresLogin 為 false：任何人（含訪客）可看。
 * - requiresLogin 為 true：uid 為非空字串（trim 後長度 > 0）才可看；null、undefined、空字串、純空白都視為訪客。
 * - 身分只看 uid（R-ID-002），不看 displayName。
 */
export function canViewClubDetail(
  viewer: ClubViewer | null | undefined,
  requiresLogin: boolean = CLUB_DETAIL_REQUIRES_LOGIN,
): boolean {
  if (!requiresLogin) {
    return true;
  }

  const uid = viewer?.uid;
  return typeof uid === 'string' && uid.trim().length > 0;
}

/** 詳情存取判定：allowed＝可載入並顯示；pending＝登入狀態尚未到位，只顯示載入中、不載入資料也不要求登入；login-required＝已確定是訪客且政策要求登入，顯示閘門。 */
export type ClubDetailAccess = 'allowed' | 'pending' | 'login-required';

/**
 * @param viewer useViewer() 的目前值（只看 uid）。
 * @param authUid 登入狀態的同步讀值：undefined＝尚未確定、null＝確定是訪客、字串＝確定已登入（來源 getLastKnownAuthUid()，本檔不 import 它，由呼叫端傳入）。
 * @param requiresLogin 預設取 CLUB_DETAIL_REQUIRES_LOGIN，參數只為了測試可覆蓋。
 */
export function resolveClubDetailAccess(
  viewer: ClubViewer | null | undefined,
  authUid: string | null | undefined,
  requiresLogin: boolean = CLUB_DETAIL_REQUIRES_LOGIN,
): ClubDetailAccess {
  if (canViewClubDetail(viewer, requiresLogin)) {
    return 'allowed';
  }

  return authUid === null ? 'login-required' : 'pending';
}

/** 申請是否仍在「審核中」冷卻期內（照 A：now - sentAt < 冷卻）。sentAt 非有限正數、或比 now 晚超過一個冷卻期（時鐘錯亂／損毀資料）視為否。 */
export function isJoinRequestPending(sentAtMs: number, nowMs: number = Date.now()): boolean {
  return Number.isFinite(sentAtMs)
    && sentAtMs > 0
    && nowMs - sentAtMs < JOIN_REQUEST_COOLDOWN_MS
    && sentAtMs - nowMs <= JOIN_REQUEST_COOLDOWN_MS;
}

/** 剩餘小時，照 A：Math.max(1, Math.ceil((冷卻 - (now - sentAt)) / 3600000))。 */
export function getJoinRequestHoursLeft(sentAtMs: number, nowMs: number = Date.now()): number {
  return Math.max(1, Math.ceil((JOIN_REQUEST_COOLDOWN_MS - (nowMs - sentAtMs)) / 3600000));
}

/** 檢查登入 UID；保留資料層既有的 UID 比對語意，不以顯示名稱辨識身分。 */
function isMemberViewerLoggedIn(
  viewer: ClubMemberViewer | null | undefined,
): viewer is ClubMemberViewer & { uid: string } {
  return typeof viewer?.uid === 'string' && viewer.uid.trim().length > 0;
}

/**
 * 成員管理入口與 handler 共用守衛。
 * 對應 A `_canManageTeamMembers`（js/modules/team/team-list-helpers.js:245-254）。
 * 僅主席、經理陣列與教練陣列可管理，不退回 legacy leaderUid。
 */
export function canManageMembers(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  return canManageTeamMembers(team, viewer);
}

/**
 * 成員卡「成員管理」編輯模式入口（站長 2026-12-02：管理員、總管都有編輯模式，教練以上都能貼小組）。
 * 教練以上＝主席、建立者、擁有者、經理（leaderUids 與舊 leaderUid）、教練，加全站管理（team.manage_all；super_admin 具全部權限碼），
 * 與 Rules isCurrentUserTeamStaff ‖ canManageAnyTeam 對齊。取代原本編輯模式沿用 canManageMembers（只認主席、經理 leaderUids、教練 coachUids）。
 * 編輯模式內各動作仍各自判斷，後端不允許的身分看不到該按鈕。
 */
export function canEnterMemberEditMode(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  return canTagSubgroups(viewer, team);
}

/**
 * 只有主席、建立者、擁有者或具 team.manage_all 權限者可調整角色。
 * 對應 A `_canQuickPromoteTeamMember`（js/modules/team/team-detail.js）
 * → `_canEditTeamByRoleOrCaptain`（js/modules/team/team-list-helpers.js:229-232）。
 */
export function canChangeMemberRole(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  return canEditTeamByRoleOrCaptain(team, viewer);
}

/**
 * 設定彈窗、封面與頭像共用守衛。
 * 對應 A `_canEditTeamByRoleOrCaptain`（js/modules/team/team-list-helpers.js:229-232）。
 */
export function canEditTeamSettings(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  return canEditTeamByRoleOrCaptain(team, viewer);
}

/**
 * 活動備註編輯：與編輯模式同一批身分（站長 2026-12-02 放寬；取代原本只認 canManageMembers）。
 * 後端：寫 teams 文件 memberActivityData＋updatedAt，Rules teams update 由 canManageAnyTeam，
 * 或 isCurrentUserTeamStaff（含建立者、擁有者、舊 leaderUid）＋isTeamStaffFieldsOnly 放行。
 */
export function canEditMemberNote(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  return canEnterMemberEditMode(viewer, team);
}

/**
 * 可管理成員者、建立者與擁有者可看私人備註；建立者與擁有者 UID 去除前後空白後比對。
 * 對應 A `_canViewTeamMemberPrivateNotes`（js/modules/team/team-detail-render.js:1654-1693）。
 * 移除名稱比對與 legacy leaderUid 回退，身分只採 UID。
 */
export function canViewMemberNote(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  if (canManageMembers(viewer, team) || canEditMemberNote(viewer, team)) return true;
  const uid = viewer.uid.trim();
  return String(team.creatorUid ?? '').trim() === uid
    || String(team.ownerUid ?? '').trim() === uid;
}

/**
 * 邀請 QR 入口與 handler 共用守衛，沿用 B `canInviteToTeam`
 * （src/features/clubs/components/legacy/TeamDetailV2Header.tsx:63-76）。
 * 附件未提供對應 A 函式名稱；依指定 B 契約判斷主席、教練或允許邀請的成員。
 */
export function canShowInviteQr(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  const uid = viewer.uid;
  const teamId = String(team.id ?? '').trim();
  const isMember = Boolean(teamId && viewer.teamIds.has(teamId));
  const isCaptain = String(team.captainUid ?? '').trim() === uid;
  const isCoach = Array.isArray(team.coachUids)
    && team.coachUids.some((id: unknown) => String(id ?? '').trim() === uid);
  return isCaptain
    || isCoach
    || (isMember && (team as Record<string, unknown>)['allowMemberInvite'] !== false);
}

/**
 * 僅計算是否可剔除一般隊員，不接 UI、不寫入文件。
 * 對應 A `_canManageTeamMembers`（js/modules/team/team-list-helpers.js:245-254）
 * 與 `_getTeamStaffIdentity`（js/modules/team/team-detail.js:158-167）的幹部保護規則。
 * 不允許剔除主席、經理、教練或自己。
 */
export function canKickMember(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
  targetUid: string,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  // 後端 removeTeamMember 只放行主席／經理 leaderUids／教練 coachUids（再要求站台教練以上）或擁有者（FC functions/team-member-removal.js）；
  // 全站管理（非擁有者）與舊 leaderUid 會被拒，所以不給（站長 2026-12-02 放寬編輯模式時逐一核對）。
  // 12-07 俱樂部統一 §13.7：擁有者只認現任主席（isCurrentTeamOwner），取代「建立者或擁有者欄位」。
  if (!canManageMembers(viewer, team) && !isCurrentTeamOwner(team, viewer.uid)) return false;
  const uid = targetUid.trim();
  if (!uid || uid === viewer.uid.trim()) return false;
  const staff = getTeamStaffIdentity(team);
  return !staff.captainUids.has(uid)
    && !staff.leaderUids.has(uid)
    && !staff.coachUids.has(uid);
}

/** A 角色目標設定的 UID 版角色鍵，不包含不可升降的主席。 */
export type MemberRoleKey = 'member' | 'coach' | 'leader';

/** A `_getTeamMemberRoleActionTarget` 的升降方向。 */
export type MemberRoleDirection = 'promote' | 'demote';

/** A `_getTeamMemberRoleActionTarget` 的純資料結果。 */
export interface MemberRoleTarget {
  key: MemberRoleKey;
  level: 0 | 1 | 2;
  direction: MemberRoleDirection;
}

/** 將陣列去除空值、前後空白並保序去重；顯示名稱可選擇以小寫去重。 */
function uniqueMemberRoleValues(values: unknown, ignoreCase = false): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values as unknown[]) {
    const text = String(value || '').trim();
    const key = ignoreCase ? text.toLowerCase() : text;
    if (!text || seen.has(key)) continue;
    seen.add(key);
    result.push(text);
  }
  return result;
}

/** 經理 UID 保序去重並修剪空白；只有 leaderUids 非陣列時才回退 legacy 單值。 */
export function getTeamLeaderUidList(team: TeamDoc): string[] {
  return uniqueMemberRoleValues(
    Array.isArray(team.leaderUids)
      ? team.leaderUids
      : team.leaderUid ? [team.leaderUid] : [],
  );
}

/** 升降職務的目標必須在使用者文件中具有該隊成員資格。 */
export function isRoleChangeTargetInTeam(
  team: TeamDoc | null | undefined,
  targetUser: TeamUserLike | null | undefined,
): boolean {
  return !!team
    && !!targetUser
    && isUserInTeam(targetUser, String(team.id ?? team._docId ?? '').trim());
}

/** UI／action 共用的升降目標判斷，先驗證使用者文件的 UID 與成員資格。 */
export function getMemberRoleChangeTargetForUser(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
  targetUser: TeamUserLike | null | undefined,
  direction: MemberRoleDirection,
): MemberRoleTarget | null {
  if (!targetUser) return null;
  const targetUid = String(targetUser.uid ?? targetUser._docId ?? '').trim();
  if (!targetUid || !isRoleChangeTargetInTeam(team, targetUser)) return null;
  return getMemberRoleChangeTarget(viewer, team, targetUid, direction);
}

/**
 * 依 team 文件中的 UID 計算升降目標，不使用名單列的角色字串。
 * 對應 A `_getTeamMemberRoleActionTarget`（js/modules/team/team-detail.js:1209-1239）
 * 與同檔 `_getCurrentTeamRoleLevel`；不允許自我升降或調整主席。
 * 純層級判斷，不含成員資格；UI／action 一律用 getMemberRoleChangeTargetForUser
 */
export function getMemberRoleChangeTarget(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
  targetUid: string,
  direction: MemberRoleDirection,
): MemberRoleTarget | null {
  if (!team || !isMemberViewerLoggedIn(viewer) || !canChangeMemberRole(viewer, team)) {
    return null;
  }
  const uid = targetUid.trim();
  if (!uid || uid === viewer.uid.trim()) return null;
  if (String(team.captainUid ?? '').trim() === uid) return null;

  const leaderUidList = getTeamLeaderUidList(team);
  const currentLevel = leaderUidList.includes(uid)
    ? 2
    : uniqueMemberRoleValues(team.coachUids).includes(uid)
      ? 1
      : 0;
  const actorLevel = viewer.hasPermission('team.manage_all') ? 4 : 3;
  let target: MemberRoleTarget;
  if (direction === 'promote' && currentLevel === 0) {
    target = { key: 'coach', level: 1, direction };
  } else if (direction === 'promote' && currentLevel === 1) {
    target = { key: 'leader', level: 2, direction };
  } else if (direction === 'demote' && currentLevel === 2) {
    target = { key: 'coach', level: 1, direction };
  } else if (direction === 'demote' && currentLevel === 1) {
    target = { key: 'member', level: 0, direction };
  } else {
    return null;
  }

  // 前面的權限守衛保證操作者至少為 3；仍保留 A 的目標層級限制。
  if (target.level >= actorLevel) return null;
  return target;
}

/** teams 角色更新專用欄位，不包含伺服器維護的 members 或主席欄位。 */
export interface MemberRoleUpdates {
  leaderUids: string[];
  leaders: string[];
  leaderNames: string[];
  leaderUid: string | null;
  leader: string;
  coachUids: string[];
  coaches: string[];
  coachNames: string[];
}

/**
 * 純計算角色欄位，不執行 Firestore 寫入，也不取代呼叫端的權限守衛。
 * 對應 A `_buildTeamRoleLevelUpdates`（js/modules/team/team-detail.js:1241-1326）。
 * UID 決定身分；名稱僅同步顯示快取，以小寫比對刪除並保序去重。
 * 顯示名稱空白時使用目標 UID。
 * 升降職務不改變人數，因此不寫 `members`（人數由伺服器 Callable `recountTeamMembers` 維護）。
 */
export function buildMemberRoleUpdates(
  team: TeamDoc | null | undefined,
  targetUid: string,
  targetKey: MemberRoleKey,
  displayName: string,
): MemberRoleUpdates | null {
  if (!team) return null;
  const uid = targetUid.trim();
  if (!uid || (targetKey !== 'leader' && targetKey !== 'coach' && targetKey !== 'member')) {
    return null;
  }
  const name = displayName.trim() || uid;
  const normalizedName = name.toLowerCase();
  const source = team as Record<string, unknown>;
  const rawLeaders = source['leaders'];
  const rawLeaderNames = source['leaderNames'];
  const rawCoaches = source['coaches'];
  const rawCoachNames = source['coachNames'];

  let leaderUids = getTeamLeaderUidList(team);
  let leaders = uniqueMemberRoleValues(
    Array.isArray(rawLeaders)
      ? rawLeaders
      : Array.isArray(rawLeaderNames)
        ? rawLeaderNames
        : team.leader ? [team.leader] : [],
    true,
  );
  let coachUids = uniqueMemberRoleValues(team.coachUids);
  let coaches = uniqueMemberRoleValues(
    Array.isArray(rawCoaches) ? rawCoaches : rawCoachNames,
    true,
  );

  const removePerson = (
    uids: readonly string[],
    names: readonly string[],
  ): { uids: string[]; names: string[] } => ({
    uids: uids.filter((itemUid) => itemUid !== uid),
    names: names.filter((itemName) => itemName.toLowerCase() !== normalizedName),
  });
  const addPerson = (
    uids: readonly string[],
    names: readonly string[],
  ): { uids: string[]; names: string[] } => ({
    uids: [...uids, uid],
    names: [...names, name],
  });

  // 先從兩邊移除，確保重複指派時目標僅保留一次並移至尾端。
  const removedLeader = removePerson(leaderUids, leaders);
  const removedCoach = removePerson(coachUids, coaches);
  leaderUids = removedLeader.uids;
  leaders = removedLeader.names;
  coachUids = removedCoach.uids;
  coaches = removedCoach.names;

  if (targetKey === 'leader') {
    const added = addPerson(leaderUids, leaders);
    leaderUids = added.uids;
    leaders = added.names;
  } else if (targetKey === 'coach') {
    const added = addPerson(coachUids, coaches);
    coachUids = added.uids;
    coaches = added.names;
  }

  return {
    leaderUids,
    leaders,
    leaderNames: [...leaders],
    leaderUid: leaderUids[0] ?? null,
    leader: leaders[0] ?? '',
    coachUids,
    coaches,
    coachNames: [...coaches],
  };
}

export interface ClubCreateEventViewer extends ClubMemberViewer {
  role: string;
  capabilities: readonly string[];
}

/** A `_canCreateTeamDetailActivity`：入口與 handler 共用，職員身分只比對 UID。 */
export function canCreateClubEvent(
  viewer: ClubCreateEventViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !viewer || !isMemberViewerLoggedIn(viewer)) return false;

  const uid = viewer.uid.trim();
  const roleKey = String(viewer.role || 'user').trim().toLowerCase() || 'user';
  const has = (code: string): boolean => viewer.hasPermission(code);
  const canManageAll = roleKey === 'super_admin' || has('event.edit_all');
  const staffIds = [
    team.captainUid,
    team.creatorUid,
    team.ownerUid,
    team.leaderUid,
    ...(Array.isArray(team.leaderUids) ? team.leaderUids : []),
    ...(Array.isArray(team.coachUids) ? team.coachUids : []),
  ].map((value: unknown) => String(value || '').trim()).filter(Boolean);
  const hasExactStaffScope = staffIds.includes(uid);
  const hasEventCreate = has('event.create');

  if (roleKey === 'user') {
    const hasTeamCreateEvent = has('team.create_event');
    const basic = viewer.capabilities.includes('user.activity.basic_create');
    const addon = viewer.capabilities.includes('user.activity.addons_use');
    return (hasEventCreate && hasTeamCreateEvent && hasExactStaffScope)
      || (
        addon
        && (basic || hasEventCreate)
        && (canManageAll || (hasTeamCreateEvent && hasExactStaffScope))
      );
  }

  const isCoachPlus = ['coach', 'captain', 'venue_owner', 'admin', 'super_admin']
    .includes(roleKey);
  const hasCreateEntry = isCoachPlus
    || has('activity.manage.entry')
    || has('event.edit_all')
    || hasEventCreate;
  return hasCreateEntry && (canManageAll || hasExactStaffScope);
}

export interface ClubCreateTeamViewer {
  readonly uid: string | null;
  hasPermission(code: string): boolean;
  /** T-090：useViewer() 的 role／capabilities；未提供時視為沒有前台活動能力。 */
  readonly role?: string;
  readonly capabilities?: readonly string[];
}

/** T-090：一般用戶建立俱樂部的前台活動能力碼。 */
export const USER_TEAM_CREATE_CAPABILITY = 'user.activity.team_create';

/**
 * T-090：一般用戶（role=user）且有 user.activity.team_create 時，建立俱樂部只能走 Callable createUserTeam。
 * 教練以上不走此開關（顧問裁定），仍用 team.create 既有路徑。
 */
export function isUserCapabilityTeamCreator(
  viewer: ClubCreateTeamViewer | null | undefined,
): boolean {
  return typeof viewer?.uid === 'string'
    && viewer.uid.trim().length > 0
    && String(viewer.role ?? '').trim() === 'user'
    && Array.isArray(viewer.capabilities)
    && viewer.capabilities.includes(USER_TEAM_CREATE_CAPABILITY);
}

/**
 * 對應 A js/modules/team/team-list-helpers.js:_canCreateTeamByPermission；
 * T-090 另加一般用戶能力開關（isUserCapabilityTeamCreator），入口與 handler 共用（R-IAM-011）。
 */
export function canCreateTeam(
  viewer: ClubCreateTeamViewer | null | undefined,
): boolean {
  if (typeof viewer?.uid !== 'string' || viewer.uid.trim().length === 0) return false;
  return viewer.hasPermission('team.create') || isUserCapabilityTeamCreator(viewer);
}

/**
 * 俱樂部管理頁入口（抽屜與頁面共用）。對應 A `_canAccessPage('page-team-manage')`：
 * 該頁在 DRAWER_MENUS 有 permissionCode，A 只看 `hasPermission('team.manage.entry')`（含個別授權），不另看擁有俱樂部。
 * C1：另放行可自建俱樂部的一般用戶（與 canCreateTeam 的 isUserCapabilityTeamCreator 相同），
 * 抽屜條件見 core/drawer-access `drawerTeamManage`；頁面只列 canAccessTeamManageRecord 的俱樂部。
 */
export function canAccessTeamManagePage(
  viewer: ClubCreateTeamViewer | null | undefined,
): boolean {
  return typeof viewer?.uid === 'string'
    && viewer.uid.trim().length > 0
    && (viewer.hasPermission('team.manage.entry') || isUserCapabilityTeamCreator(viewer));
}

/** A `renderTeamManage` 的 isAdmin（`team.manage_all`）：看全部俱樂部，並可置頂、上下架、光跡。 */
export function canManageAllTeams(
  viewer: ClubCreateTeamViewer | null | undefined,
): boolean {
  return typeof viewer?.uid === 'string'
    && viewer.uid.trim().length > 0
    && viewer.hasPermission('team.manage_all');
}

/** A `_canAccessTeamManageRecord`（team-list-helpers.js）：管理頁上看得到哪張卡。 */
export function canAccessTeamManageRecord(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  return canEditTeamSettings(viewer, team) || canManageMembers(viewer, team);
}

/** 刪除判斷需要的角色資訊（useViewer() 的 role／roleLevel；roleLevel 含自訂角色，與 A ROLE_LEVEL_MAP 一致）。 */
export interface TeamDeleteViewer extends ClubMemberViewer {
  readonly role: string;
  readonly roleLevel: number;
}

/**
 * 刪除鈕（管理頁、詳情頁俱樂部設定）與 handler 共用，對齊 Callable deleteTeam（functions/team-deletion.js
 * isFrontendTeamDeleter ∧（擁有者 ∨ isCoachPlusAccess））：
 * super_admin ∨ 現任主席（isCurrentTeamOwner）∨（team.manage_all ∧（教練以上 ∨ admin.repair.team_join_repair））。
 * 12-07 俱樂部統一（F4、F5、§13.7）：不分自建／官方；擁有者只認現任主席。取代「自建擁有者三欄任一可刪、
 * 官方擁有者要教練以上」與詳情頁只給自建擁有者的 canOwnerDeleteUserTeam。實際刪除一律走 Callable deleteTeam。
 */
export function canDeleteTeam(
  viewer: TeamDeleteViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  if (viewer.role === 'super_admin') return true;
  if (isCurrentTeamOwner(team, viewer.uid)) return true;
  const coachPlus = viewer.roleLevel >= (BASE_ROLE_LEVEL_MAP.coach ?? 1)
    || viewer.hasPermission('admin.repair.team_join_repair');
  return coachPlus && viewer.hasPermission('team.manage_all');
}

/** 背號／位置：與編輯模式同一批身分（站長 2026-12-02 放寬；後端同活動備註，寫 memberMatchData＋updatedAt）。 */
export function canEditMemberMatchData(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  return canEnterMemberEditMode(viewer, team);
}

/** 對應 A js/modules/team/team-form-search.js:searchTeamCoach */
export function canAssignCoach(
  viewer: ClubCreateTeamViewer | null | undefined,
): boolean {
  // 與本卡及 A 的搜尋權限條件一致：本 helper 僅判三種 permission 的 OR。
  return !!viewer && (
    viewer.hasPermission('team.assign_coach')
    || viewer.hasPermission('team.manage_all')
    || viewer.hasPermission('team.manage.entry')
  );
}

/**
 * 俱樂部設定的「轉移主席」區塊（Callable transferUserTeam）：現任主席本人，或管理員代轉
 * （admin／super_admin，或 team.manage_all；伺服器另讀角色權限文件與個別授權把關）。
 * 12-07 俱樂部統一（F6、Q3、§13.3）：不分自建／官方；編輯表單不再能換主席。
 */
export function canTransferCaptain(
  viewer: ClubCreateTeamViewer | null | undefined,
  team: Pick<TeamDoc, 'captainUid' | 'creatorUid' | 'ownerUid'> | null | undefined,
): boolean {
  if (!team || typeof viewer?.uid !== 'string' || !viewer.uid.trim()) return false;
  return isCurrentTeamOwner(team, viewer.uid)
    || viewer.role === 'admin'
    || viewer.role === 'super_admin'
    || viewer.hasPermission('team.manage_all');
}

/**
 * Rules canManageAnyTeam() 的前端版（super_admin 或 team.manage_all）：可直接改教學旗標、eduSettings，
 * 新增幹部不限現有成員（12-07 俱樂部統一 F3、F9）。
 */
export function canManageAnyTeamFields(
  viewer: ClubCreateTeamViewer | null | undefined,
): boolean {
  return !!viewer && (viewer.role === 'super_admin' || viewer.hasPermission('team.manage_all'));
}

/**
 * 12-07 俱樂部統一（§3.1390 站長選甲、§3.1391 a）：直接寫 teams（createTeamDoc）只留給 canManageAnyTeam；
 * 其他可建立俱樂部的人（一般用戶能力、持有 team.create 但沒有 team.manage_all）一律走 createUserTeam（每人 1 個）。
 * 取代原「只有 role=user＋能力開關才走 createUserTeam」。
 */
export function usesUserTeamCreate(
  viewer: ClubCreateTeamViewer | null | undefined,
): boolean {
  return canCreateTeam(viewer) && !canManageAnyTeamFields(viewer);
}

/* ── 俱樂部小組（2026-12-02；與共用 Rules teams/{teamId}/subgroups 同一套身分） ── */

function teamUidFieldIs(team: TeamDoc, field: 'captainUid' | 'creatorUid' | 'ownerUid' | 'leaderUid', uid: string): boolean {
  const value = team[field];
  return typeof value === 'string' && value === uid;
}

function teamUidListHas(team: TeamDoc, field: 'leaderUids' | 'coachUids', uid: string): boolean {
  const value = team[field];
  return Array.isArray(value) && value.includes(uid);
}

/** 建立、改名、刪除小組：主席、建立者、擁有者、經理，或全站管理（Rules isCurrentUserTeamCaptainOrLeader ‖ canManageAnyTeam）。 */
export function canManageSubgroups(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  const uid = viewer.uid;
  return viewer.hasPermission('team.manage_all')
    || teamUidFieldIs(team, 'captainUid', uid)
    || teamUidFieldIs(team, 'creatorUid', uid)
    || teamUidFieldIs(team, 'ownerUid', uid)
    || teamUidFieldIs(team, 'leaderUid', uid)
    || teamUidListHas(team, 'leaderUids', uid);
}

/** 替成員貼小組標籤：上列加教練（Rules isCurrentUserTeamStaff）。教練可以把自己加進小組（站長定案 E2）。 */
export function canTagSubgroups(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  return canManageSubgroups(viewer, team) || teamUidListHas(team, 'coachUids', viewer.uid);
}

/** 讀小組：本隊成員（teamIds 含文件代號或 id 欄位）、幹部、全站管理；其他人不發這筆查詢。 */
export function canReadSubgroups(
  viewer: ClubMemberViewer | null | undefined,
  team: TeamDoc | null | undefined,
): boolean {
  if (!team || !isMemberViewerLoggedIn(viewer)) return false;
  const docId = String(team._docId ?? '').trim();
  const id = String(team.id ?? '').trim();
  return (docId !== '' && viewer.teamIds.has(docId))
    || (id !== '' && viewer.teamIds.has(id))
    || canTagSubgroups(viewer, team);
}
