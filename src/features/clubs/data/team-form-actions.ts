import { tallyWrite } from '@/core/tally';
import { callFn, type RequestOf } from '@/data/callables';
import { generateId, ID_PREFIX } from '@/data/ids';
import { deliverInboxMessage } from '@/data/inbox-delivery';
import { pickRelationKeys, RELATION_KEY_NAMES } from '@/data/notification-relation-keys';
import { writeOpLog } from '@/data/op-log';
import { t } from '@/i18n/i18n';
import {
  DEFAULT_EVENT_COVER_URL,
  uploadImageDataUrl,
} from '@/features/events/data/event-cover-upload';
import { verifyUserDirectorySelection } from '@/features/events/data/user-directory';
import type { DirectoryUser } from '@/features/events/data/user-directory';
import {
  canAssignCoach,
  canCreateTeam,
  canEditTeamSettings,
  canManageAnyTeamFields,
  getTeamLeaderUidList,
  isUserCapabilityTeam,
  usesUserTeamCreate,
} from '../club-policy';
import {
  bestEffort,
  recalculateRole,
} from '../components/legacy/member-management-actions';
import {
  buildCreateTeamPayload,
  buildUpdateTeamPatch,
  diffStaffForNotify,
  normalizeTeamCategory,
  validateTeamFormValues,
} from './team-form-model';
import type {
  TeamFormCommonFields,
  TeamFormStaffMember,
  TeamFormValues,
  TeamStaffSnapshot,
  UpdateTeamPatch,
} from './team-form-model';
import {
  createTeamDoc,
  createUserTeamViaCallable,
  pickUserTeamCreateFields,
  updateTeamBasicDoc,
} from './teams-create';
import { loadTeamMembers } from './teams-repo';
import { userTeamCreateFailureText } from './user-team-errors';
import type { TeamDoc } from './types';

/** 本次新選的圖（裁切後的 data URL）；沒選的不帶，原圖不動。 */
export type TeamFormImages = {
  crestDataUrl?: string;
  coverDataUrl?: string;
};

export interface TeamFormViewer {
  uid: string | null;
  displayName?: string;
  hasPermission(code: string): boolean;
  /** T-090：判斷是否走一般用戶 Callable 建立路徑。 */
  role?: string;
  capabilities?: readonly string[];
}

export type SubmitTeamResult =
  | {
    ok: true;
    teamId: string;
    roleSyncOk: boolean;
    /** T-090：俱樂部已建立但圖片上傳／寫回失敗，可稍後在編輯頁補圖。 */
    imagePending?: boolean;
  }
  | {
    ok: false;
    reason: 'forbidden' | 'invalid' | 'captain-mismatch' | 'verify-failed' | 'write-failed';
    message?: string;
  };

export interface SubmitCreateTeamInput {
  viewer: TeamFormViewer;
  values: TeamFormValues;
  images: TeamFormImages;
  /** 圖片 Storage 時間後綴；ID 仍使用既有 generateId 的演算法。 */
  now?: () => number;
  /** T-090：一般用戶 Callable 路徑的去重鍵；表單開啟時產生一次，重送沿用。 */
  requestId?: string;
}

export interface SubmitEditTeamInput {
  viewer: TeamFormViewer;
  team: TeamDoc;
  values: TeamFormValues;
  images: TeamFormImages;
}

export const DEFAULT_TEAM_COVER_URL = DEFAULT_EVENT_COVER_URL;

/** 刻意偏離 A：無圖片時直接儲存共用預設封面的 HTTPS URL。 */
export function resolveDefaultTeamCoverImage(): string {
  return DEFAULT_TEAM_COVER_URL;
}

const VERIFY_MESSAGE = '無法確認人員資料，請重新搜尋後再試';

/** 表單所有巢狀資料均為物件、陣列及基本值；同步深拷貝，與 UI 後續修改隔離。 */
function snapshotValues(values: TeamFormValues): TeamFormValues {
  return {
    ...values,
    captain: values.captain ? { ...values.captain } : null,
    leaders: values.leaders.map(member => ({ ...member })),
    coaches: values.coaches.map(member => ({ ...member })),
    unresolvedLeaderNames: [...values.unresolvedLeaderNames],
    unresolvedCoachNames: [...values.unresolvedCoachNames],
    contactLinkDrafts: [...values.contactLinkDrafts],
  };
}

/** 名稱快取沿用原始 UID 陣列索引，不先去重或過濾，以免錯配姓名。 */
function cachedStaffName(
  team: TeamDoc,
  uid: string,
  role: 'leader' | 'coach',
): string {
  const text = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : '';

  const rawUids: unknown = role === 'leader' ? team.leaderUids : team.coachUids;
  const primaryNames: unknown = role === 'leader' ? team.leaderNames : team.coachNames;
  const legacyNames: unknown = role === 'leader' ? team.leaders : team.coaches;
  const index = Array.isArray(rawUids)
    ? (rawUids as unknown[]).findIndex(value => text(value) === uid)
    : -1;
  if (index >= 0) {
    const primary = Array.isArray(primaryNames)
      ? text((primaryNames as unknown[])[index])
      : '';
    const legacy = Array.isArray(legacyNames)
      ? text((legacyNames as unknown[])[index])
      : '';
    if (primary || legacy) return primary || legacy;
  }
  if (role === 'leader' && text(team.leaderUid) === uid) {
    return text(team.leader) || '?';
  }
  return '?';
}

type PreviousStaffNames = {
  leader: Map<string, string>;
  coach: Map<string, string>;
};

/** 在第一個 await 前擷取舊名稱，避免等待期間 team 快取改動影響日誌。 */
function snapshotPreviousNames(
  team: TeamDoc,
  prev: TeamStaffSnapshot,
): PreviousStaffNames {
  return {
    leader: new Map((prev.leaderUids ?? []).map(uid =>
      [uid, cachedStaffName(team, uid, 'leader')])),
    coach: new Map((prev.coachUids ?? []).map(uid =>
      [uid, cachedStaffName(team, uid, 'coach')])),
  };
}

function directoryUsersByUid(users: readonly DirectoryUser[]): Map<string, DirectoryUser> {
  const result = new Map<string, DirectoryUser>();
  for (const user of users) {
    const uid = user.uid.trim();
    if (uid) result.set(uid, user);
    // ASSUMPTION: 目錄可能保留 A 的 _docId 別名；不要求 DirectoryUser 宣告此欄位。
    if ('_docId' in user && typeof user._docId === 'string') {
      const docId = user._docId.trim();
      if (docId) result.set(docId, user);
    }
  }
  return result;
}

/**
 * 附件未提供同步目錄讀取 API，沿用已知的目錄驗證介面查舊人員姓名。
 * ASSUMPTION: 此查詢只供寫入成功後的日誌使用；缺漏或失敗不阻擋儲存，
 * 也不把已移除者列為本次表單必須通過驗證的人員。
 */
async function previousDirectoryNames(
  prev: TeamStaffSnapshot,
  fields: TeamFormCommonFields,
): Promise<Map<string, string>> {
  const uids = stringUids([
    ...(prev.leaderUids ?? []).filter(uid => !fields.leaderUids.includes(uid)),
    ...(prev.coachUids ?? []).filter(uid => !fields.coachUids.includes(uid)),
  ]);
  const names = new Map<string, string>();
  if (uids.length === 0) return names;

  try {
    const verification = await verifyUserDirectorySelection(uids);
    const users = directoryUsersByUid(verification.users);
    const missing = new Set(verification.missingUids.map(uid => uid.trim()));
    for (const uid of uids) {
      if (missing.has(uid)) continue;
      const user = users.get(uid);
      const name = user?.name?.trim() || user?.displayName?.trim();
      if (name) names.set(uid, name);
    }
  } catch {
    // 姓名查詢失敗仍逐筆寫日誌，由已擷取的 team 名稱快取及 '?' 補位。
  }
  return names;
}

function staffUids(values: TeamFormValues): string[] {
  return [...new Set([
    values.captain?.uid,
    ...values.leaders.map(member => member.uid),
    ...values.coaches.map(member => member.uid),
  ].map(uid => (uid || '').trim()).filter(Boolean))];
}

function stringUids(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(
    (value as unknown[])
      .filter((uid): uid is string => typeof uid === 'string')
      .map(uid => uid.trim())
      .filter(Boolean),
  )];
}

function previousStaff(team: TeamDoc): TeamStaffSnapshot {
  return {
    captainUid: team.captainUid,
    leaderUids: getTeamLeaderUidList(team),
    coachUids: stringUids(team.coachUids),
  };
}

/**
 * 12-07 俱樂部統一（b2c 審查 P2-1）：Rules isUserCreatedStaffChangeSafe 要求唯一新增的幹部是 coachUids 或 leaderUids 的最後一位。
 * 已在任一名單尾端就不動；否則優先移到教練名單尾端（不影響 leaderUid＝首位經理），只在經理名單時才移經理名單。
 * 例：先加新經理 A 再把既有教練升經理 → [..., A, C] 改成 [..., C, A]。
 */
function moveAddedStaffToTail(values: TeamFormValues, addedUid: string): TeamFormValues {
  const uid = addedUid.trim();
  const isTail = (list: readonly TeamFormStaffMember[]): boolean =>
    list.length > 0 && list[list.length - 1]!.uid.trim() === uid;
  if (isTail(values.coaches) || isTail(values.leaders)) return values;
  const role = values.coaches.some(member => member.uid.trim() === uid) ? 'coaches' : 'leaders';
  const list = values[role];
  if (!list.some(member => member.uid.trim() === uid)) return values;
  return {
    ...values,
    [role]: [...list.filter(member => member.uid.trim() !== uid), ...list.filter(member => member.uid.trim() === uid)],
  };
}

/** 只驗本次表單的 UID；名稱快取由最新驗證結果更新，未連結舊名原樣保留。 */
async function verifyStaff(values: TeamFormValues): Promise<TeamFormValues | null> {
  const uids = staffUids(values);
  try {
    const verification = await verifyUserDirectorySelection(uids);
    if (!verification.ok) return null;

    const users = directoryUsersByUid(verification.users);
    const missing = new Set(verification.missingUids.map(uid => uid.trim()));
    if (uids.some(uid => missing.has(uid) || !users.has(uid))) return null;

    const refresh = (member: TeamFormStaffMember): TeamFormStaffMember => {
      const uid = member.uid.trim();
      const user = users.get(uid);
      return {
        uid,
        name: user?.name?.trim() || user?.displayName?.trim() || member.name,
      };
    };
    return {
      ...values,
      captain: values.captain ? refresh(values.captain) : null,
      leaders: values.leaders.map(refresh),
      coaches: values.coaches.map(refresh),
      unresolvedLeaderNames: [...values.unresolvedLeaderNames],
      unresolvedCoachNames: [...values.unresolvedCoachNames],
    };
  } catch {
    return null;
  }
}

/** 本次選的隊徽、封面各自上傳；失敗的不回傳網址（該欄位不動），pending 表示有圖沒傳成功。 */
async function uploadImages(
  teamId: string,
  images: TeamFormImages,
  now?: () => number,
): Promise<{ urls: { crestUrl?: string; coverUrl?: string }; pending: boolean }> {
  const upload = async (kind: 'avatar' | 'cover', dataUrl?: string): Promise<string | undefined> => {
    if (!dataUrl) return undefined;
    let result: string | undefined;
    await bestEffort(`uploadTeamImage:${kind}`, async () => {
      const path = `teams/${teamId}_${kind}`;
      const url = now
        ? await uploadImageDataUrl(dataUrl, path, now)
        : await uploadImageDataUrl(dataUrl, path);
      if (url) result = url;
    });
    return result;
  };
  const [crestUrl, coverUrl] = await Promise.all([
    upload('avatar', images.crestDataUrl),
    upload('cover', images.coverDataUrl),
  ]);
  return {
    urls: { ...(crestUrl ? { crestUrl } : {}), ...(coverUrl ? { coverUrl } : {}) },
    pending: (!!images.crestDataUrl && !crestUrl) || (!!images.coverDataUrl && !coverUrl),
  };
}

type Operation = {
  type: 'team_create' | 'team_edit' | 'team_position';
  typeName: string;
  content: string;
};

function operations(
  fields: TeamFormCommonFields,
  values: TeamFormValues,
  prev: TeamStaffSnapshot | null,
  previousNames?: PreviousStaffNames,
  directoryNames: ReadonlyMap<string, string> = new Map(),
): Operation[] {
  const name = fields.name;
  const result: Operation[] = [{
    type: prev === null ? 'team_create' : 'team_edit',
    typeName: prev === null ? '建立俱樂部' : '編輯俱樂部',
    content: prev === null ? `建立「${name}」` : `編輯「${name}」`,
  }];
  const position = (content: string): void => {
    result.push({ type: 'team_position', typeName: '俱樂部職位變更', content });
  };

  if (prev === null) {
    if (fields.captain) position(`設定「${fields.captain}」為「${name}」俱樂部主席`);
    fields.leaderNames.forEach(label => position(`新增「${label}」為「${name}」經理`));
    fields.coachNames.forEach(label => position(`新增「${label}」為「${name}」教練`));
    return result;
  }

  const diff = diffStaffForNotify(prev, fields);
  // 12-07 俱樂部統一（F6）：編輯不能換主席（submitEditTeam 擋下），主席轉移日誌改由 transferUserTeam 寫；取代原本這裡的主席轉移／設定日誌。
  for (const uid of diff.notifyLeaders) {
    const label = values.leaders.find(member => member.uid === uid)?.name || '?';
    position(`新增「${label}」為「${name}」經理`);
  }
  for (const uid of prev.leaderUids ?? []) {
    if (fields.leaderUids.includes(uid)) continue;
    const label = directoryNames.get(uid) || previousNames?.leader.get(uid) || '?';
    position(`移除「${label}」的「${name}」經理職位`);
  }
  for (const uid of diff.notifyCoaches) {
    const label = values.coaches.find(member => member.uid === uid)?.name || '?';
    position(`新增「${label}」為「${name}」教練`);
  }
  for (const uid of prev.coachUids ?? []) {
    if (fields.coachUids.includes(uid)) continue;
    const label = directoryNames.get(uid) || previousNames?.coach.get(uid) || '?';
    position(`移除「${label}」的「${name}」教練職位`);
  }
  // 移除者寫職務日誌及重算，不寄指派通知。
  // 降職預覽、轉移確認對話框屬 UI，本卡不實作。
  return result;
}

/**
 * 所有副作用個別 best-effort，且由 allSettled 等待。
 * bestEffort 會吞掉拒絕，因此重算需在其內部另外記錄完成狀態。
 */
async function afterSave(
  viewer: TeamFormViewer,
  teamId: string,
  fields: TeamFormCommonFields,
  values: TeamFormValues,
  prev: TeamStaffSnapshot | null,
  previousNames?: PreviousStaffNames,
  skipRoleSync = false,
): Promise<boolean> {
  const diff = diffStaffForNotify(prev, fields);
  const tasks: Promise<unknown>[] = [];
  const completed = new Set<string>();

  // T-090（稽核 Q7）：自建俱樂部的幹部欄位不得觸發全站角色升級，不呼叫 autoPromoteTeamRole。
  for (const uid of skipRoleSync ? [] : diff.recalcUids) {
    tasks.push(bestEffort('autoPromoteTeamRole', async () => {
      const response = await recalculateRole(uid, teamId);
      if (response && typeof response === 'object' && response.success !== false) {
        completed.add(uid);
      }
    }));
  }

  const notify = (uid: string, key: 'captain' | 'leader' | 'coach'): void => {
    const label = { captain: '俱樂部主席', leader: '經理', coach: '教練' }[key];
    const title = '俱樂部職位指派';
    const body = `您已被設為「${fields.name}」的${label}。`;
    const source = `team_role_assignment:${key}`;
    const relationKeys = pickRelationKeys({ teamId, assignmentRole: key });
    tasks.push(bestEffort('deliverInboxMessage', () => deliverInboxMessage({
      title,
      body,
      category: 'system',
      categoryName: '系統',
      targetUid: uid,
      senderName: '系統',
      senderUid: viewer.uid,
      source,
      ...(Object.keys(relationKeys).length > 0 ? { relationKeys } : {}),
    })));
    tasks.push(bestEffort('enqueuePrivilegedLineNotification', () => {
      const request: RequestOf<'enqueuePrivilegedLineNotification'> = {
        uid,
        title,
        body,
        category: 'system',
        source,
      };
      for (const name of RELATION_KEY_NAMES) {
        const value = relationKeys[name];
        if (value) request[name] = value;
      }
      return callFn('enqueuePrivilegedLineNotification', request);
    }));
  };

  if (diff.notifyCaptain) notify(diff.notifyCaptain, 'captain');
  diff.notifyLeaders.forEach(uid => notify(uid, 'leader'));
  diff.notifyCoaches.forEach(uid => notify(uid, 'coach'));

  tasks.push((async () => {
    const directoryNames = prev
      ? await previousDirectoryNames(prev, fields)
      : new Map<string, string>();
    await Promise.allSettled(
      operations(fields, values, prev, previousNames, directoryNames).map(operation =>
        bestEffort('writeOpLog', () => writeOpLog({
          ...operation,
          actorUid: viewer.uid,
          operator: viewer.displayName || '系統',
        }))),
    );
  })());

  // role_upgrade 站內信及 role 操作日誌不屬本卡範圍。
  await Promise.allSettled(tasks);
  return skipRoleSync || diff.recalcUids.every(uid => completed.has(uid));
}

function createFailure(error: unknown): SubmitTeamResult {
  const reason = error instanceof Error && error.message
    ? error.message
    : typeof error === 'string' && error ? error : '請稍後再試';
  return { ok: false, reason: 'write-failed', message: `儲存失敗：${reason}` };
}

/** T-090：Callable createUserTeam 的 requestId（/^[A-Za-z0-9_-]{8,64}$/）。 */
export function createUserTeamRequestId(): string {
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  return `utc_${Date.now().toString(36)}_${random}`.slice(0, 64);
}

/**
 * T-090：一般用戶建立俱樂部。先呼叫 Callable 取得 teamId，再上傳圖片並以 updateTeamBasicDoc 寫回；
 * 俱樂部建成之後的任何失敗都只標 imagePending，不回報失敗，避免使用者重複建立。
 * 幹部欄位由伺服器決定（主席＝本人），不送經理／教練、不呼叫角色升級、不發指派通知。
 */
async function submitCreateUserTeam(
  viewer: TeamFormViewer,
  values: TeamFormValues,
  images: TeamFormImages,
  requestId: string,
  now?: () => number,
): Promise<SubmitTeamResult> {
  // 只允許本人：表單把經理固定為本人；其他人（含未連結舊姓名）一律拒絕，不送伺服器。
  if (
    values.coaches.length > 0
    || values.leaders.some(member => member.uid !== viewer.uid)
    || values.unresolvedCoachNames.some(name => name.trim().length > 0)
    || values.unresolvedLeaderNames.some(name => name.trim().length > 0)
  ) {
    return { ok: false, reason: 'forbidden', message: '權限不足' };
  }
  const captain = values.captain;
  if (!captain || captain.uid !== viewer.uid) {
    return { ok: false, reason: 'captain-mismatch' };
  }
  const validation = validateTeamFormValues({ ...values, leaders: [captain] }, 'create');
  if (!validation.ok) {
    return { ok: false, reason: 'invalid', message: validation.message };
  }

  // teamId 由伺服器產生；這裡只借用欄位組裝，id 等非基本欄位會被 pickUserTeamCreateFields 濾掉。
  const payload = buildCreateTeamPayload({
    teamId: 'pending',
    values,
    contactLinks: validation.contactLinks,
    image: resolveDefaultTeamCoverImage(),
    imageVariants: null,
  });

  let teamId: string;
  try {
    const created = await createUserTeamViaCallable(
      requestId,
      pickUserTeamCreateFields(payload as unknown as Record<string, unknown>),
    );
    teamId = created.teamId;
  } catch (error: unknown) {
    // 不露出原始錯誤；原因碼對照使用者文案。
    return { ok: false, reason: 'write-failed', message: await userTeamCreateFailureText(error, t) };
  }

  let imagePending = false;
  if (images.crestDataUrl || images.coverDataUrl) {
    try {
      const { urls, pending } = await uploadImages(teamId, images, now);
      if (urls.crestUrl || urls.coverUrl) {
        await updateTeamBasicDoc({ id: teamId, _docId: teamId }, {}, urls);
      }
      imagePending = pending;
    } catch {
      imagePending = true;
    }
  }

  await bestEffort('writeOpLog', () => writeOpLog({
    type: 'team_create',
    typeName: '建立俱樂部',
    content: `建立「${payload.name}」`,
    actorUid: viewer.uid,
    operator: viewer.displayName || '系統',
  }));

  return { ok: true, teamId, roleSyncOk: true, ...(imagePending ? { imagePending: true } : {}) };
}

export async function submitCreateTeam(
  input: SubmitCreateTeamInput,
): Promise<SubmitTeamResult> {
  try {
    const { viewer, now } = input;
    const values = snapshotValues(input.values);
    // TeamFormImages 的欄位皆為字串；複製物件即與原輸入完全隔離。
    const images: TeamFormImages = { ...input.images };
    if (!canCreateTeam(viewer)) return { ok: false, reason: 'forbidden' };
    if (usesUserTeamCreate(viewer)) {
      return await submitCreateUserTeam(
        viewer,
        values,
        images,
        input.requestId || createUserTeamRequestId(),
        now,
      );
    }
    if (
      (values.coaches.length > 0
        || values.unresolvedCoachNames.some(name => name.trim().length > 0))
      && !canAssignCoach(viewer)
    ) {
      return { ok: false, reason: 'forbidden', message: '權限不足' };
    }

    const validation = validateTeamFormValues(values, 'create');
    if (!validation.ok) {
      return { ok: false, reason: 'invalid', message: validation.message };
    }
    if (values.captain?.uid !== viewer.uid) {
      return { ok: false, reason: 'captain-mismatch' };
    }

    const verifiedValues = await verifyStaff(values);
    if (!verifiedValues) {
      return { ok: false, reason: 'verify-failed', message: VERIFY_MESSAGE };
    }

    const teamId = generateId(ID_PREFIX.team);
    const { urls, pending } = await uploadImages(teamId, images, now);
    let imagePending = pending;
    const payload = buildCreateTeamPayload({
      teamId,
      values: verifiedValues,
      contactLinks: validation.contactLinks,
      image: resolveDefaultTeamCoverImage(),
      imageVariants: urls.coverUrl ? { cover: urls.coverUrl } : null,
    });
    await tallyWrite('club_create', () => createTeamDoc(teamId, payload));
    // 隊徽不進建立資料，建立後補寫；補寫失敗只標未完成，不回報建立失敗。
    if (urls.crestUrl) {
      try {
        await updateTeamBasicDoc({ id: teamId, _docId: teamId }, {}, { crestUrl: urls.crestUrl });
      } catch {
        imagePending = true;
      }
    }

    let roleSyncOk = false;
    await bestEffort('afterCreateTeam', async () => {
      roleSyncOk = await afterSave(viewer, teamId, payload, verifiedValues, null);
    });
    return { ok: true, teamId, roleSyncOk, ...(imagePending ? { imagePending: true } : {}) };
  } catch (error: unknown) {
    return createFailure(error);
  }
}

/**
 * 12-07 俱樂部統一（F6、F3、站長 D1；第 3 批 Rules isScopedTeamUpdateSafe）：編輯表單不寫主席欄位（轉移只走 transferUserTeam）；
 * 非管理員不寫 eduSettings；teachingEnabled 只在分類有變、且改前或改後有一邊是 education 時送（值＝改後是否教學），
 * 其餘不送＝保留現值，不會關掉管理員開的教學（顧問 §3.1388；取代原「分類有變就送」）。
 * 幹部通知與角色重算仍用完整 patch（主席沿用目前值）。
 */
export function buildEditWritePatch(
  patch: UpdateTeamPatch,
  manageAny: boolean,
  previousType: string,
): Partial<UpdateTeamPatch> {
  const write: Partial<UpdateTeamPatch> = { ...patch };
  delete write.captainUid;
  delete write.captain;
  delete write.captainName;
  if (!manageAny) {
    delete write.eduSettings;
    const touchesEducation = patch.type !== previousType
      && (patch.type === 'education' || previousType === 'education');
    if (!touchesEducation) delete write.teachingEnabled;
  }
  return write;
}

export async function submitEditTeam(
  input: SubmitEditTeamInput,
): Promise<SubmitTeamResult> {
  try {
    const { viewer } = input;
    const values = snapshotValues(input.values);
    const images: TeamFormImages = { ...input.images };
    const team = { ...input.team };
    const prev = previousStaff(team);
    const previousNames = snapshotPreviousNames(team, prev);
    // ASSUMPTION: 既有 helper 若接受完整 ClubViewer，補最小 teamIds；
    // 編輯權限仍完全交給 helper 以 owner/captain/creator UID 或 manage_all 判定。
    const policyViewer = {
      ...viewer,
      hasPermission: (code: string) => viewer.hasPermission(code),
      teamIds: new Set<string>(),
    };
    if (!canEditTeamSettings(policyViewer, team)) {
      return { ok: false, reason: 'forbidden', message: '權限不足' };
    }

    const oldCoachUids = new Set(prev.coachUids ?? []);
    const hasNewCoach = values.coaches.some(member => {
      const uid = member.uid.trim();
      return uid.length > 0 && !oldCoachUids.has(uid);
    });
    if (hasNewCoach && !canAssignCoach(viewer)) {
      return { ok: false, reason: 'forbidden', message: '權限不足' };
    }

    const validation = validateTeamFormValues(values, 'edit');
    if (!validation.ok) {
      return { ok: false, reason: 'invalid', message: validation.message };
    }
    // 12-07 俱樂部統一（F6）：編輯表單不能換主席（只走 transferUserTeam），主席值必須等於現任；
    // 取代原「canTransferCaptain 者可在表單換主席」。
    if ((values.captain?.uid.trim() || null) !== (team.captainUid?.trim() || null)) {
      return { ok: false, reason: 'forbidden', message: '權限不足' };
    }
    const userCapabilityTeam = isUserCapabilityTeam(team);
    const manageAny = canManageAnyTeamFields(viewer);
    let addedStaffUid: string | null = null;
    if (!manageAny) {
      // T-090：新增的經理／教練必須是現有成員（不可輸入任意 UID）。
      // 12-07 俱樂部統一（F9、Q7）：不分自建／官方，管理員不受限；取代「只有自建俱樂部、管理員也受限」。
      // 12-07 俱樂部統一（b2c 審查 P2-1）：「原有幹部」照 Rules teamStaffUidSet（coachUids ∪ leaderUids ∪ leaderUid，不含主席），
      // 本人不算新增（Rules 排除 request.auth.uid）；取代原「原有＝經理＋教練＋主席」，主席被掛成幹部時 Rules 也算新增。
      const previous = new Set([
        ...(prev.leaderUids ?? []),
        ...(prev.coachUids ?? []),
        team.leaderUid ?? '',
      ].map(uid => String(uid ?? '').trim()).filter(Boolean));
      const added = [...new Set([...values.leaders, ...values.coaches]
        .map(member => member.uid.trim())
        .filter(uid => uid && !previous.has(uid) && uid !== viewer.uid))];
      // 12-07 俱樂部統一（Opus 審查 F-1、顧問 §3.1393；第 3 批 Rules isUserCreatedStaffChangeSafe）：非管理員一次只能新增一位。
      if (added.length > 1) {
        return { ok: false, reason: 'forbidden', message: t('clubs.staffOneAtATime') };
      }
      if (added.length > 0) {
        let members: Awaited<ReturnType<typeof loadTeamMembers>> = null;
        try {
          members = await loadTeamMembers(team);
        } catch {
          members = null;
        }
        const memberUids = members
          ? new Set(members.map(member => String(member.uid ?? '').trim()))
          : null;
        if (!memberUids || added.some(uid => !memberUids.has(uid))) {
          return { ok: false, reason: 'forbidden', message: t('clubs.staffMembersOnly') };
        }
        addedStaffUid = added[0] ?? null;
      }
    }

    const verified = await verifyStaff(values);
    // 12-07 俱樂部統一（b2c 審查 P2-1）：Rules 要求唯一新增的那位在 coachUids 或 leaderUids 的最後一位，送出前移到尾端。
    const verifiedValues = verified && addedStaffUid ? moveAddedStaffToTail(verified, addedStaffUid) : verified;
    if (!verifiedValues) {
      return { ok: false, reason: 'verify-failed', message: VERIFY_MESSAGE };
    }

    const teamId = team.id ?? team._docId ?? '';
    if (!teamId) throw new Error('team id missing');
    const { urls, pending } = await uploadImages(teamId, images);
    const patch = buildUpdateTeamPatch({
      values: verifiedValues,
      contactLinks: validation.contactLinks,
    });
    // 表單初值同 use-team-form initialValues（normalizeTeamCategory(team.type)）。
    // 計次只包這裡：建立俱樂部後自動補圖片也會呼叫 updateTeamBasicDoc，那次不算修改設定。
    await tallyWrite('club_settings', () => (
      updateTeamBasicDoc(team, buildEditWritePatch(patch, manageAny, normalizeTeamCategory(team.type)), urls)
    ));

    let roleSyncOk = false;
    await bestEffort('afterEditTeam', async () => {
      roleSyncOk = await afterSave(
        viewer, teamId, patch, verifiedValues, prev, previousNames, userCapabilityTeam,
      );
    });
    return { ok: true, teamId, roleSyncOk, ...(pending ? { imagePending: true } : {}) };
  } catch {
    return {
      ok: false,
      reason: 'write-failed',
      message: '俱樂部更新失敗，請重試',
    };
  }
}
