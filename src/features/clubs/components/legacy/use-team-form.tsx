import type { ComponentType, JSX } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ImageCropperProps } from '@/features/events/components/event-form/ImageCropper';
import type { DirectoryUser } from '@/features/events/data/user-directory';
import { emit } from '@/core/events';
import { SPORTS } from '@/features/events/data/sports';
import { findHeldField, isTextCheckActive, type HeldField } from '@/features/text-check/gate';
import { toast } from '@/ui/Toast';
import { useActionRingControl, type ActionRingControl } from '@/ui/action-ring';
import { t } from '@/i18n/i18n';
import {
  canAssignCoach,
  canCreateTeam,
  canEditTeamSettings,
  canManageAnyTeamFields,
  isUserCapabilityTeam,
  usesUserTeamCreate,
} from '../../club-policy';
import { loadTeamMembers } from '../../data/teams-repo';
import {
  createUserTeamRequestId,
  submitCreateTeam,
  submitEditTeam,
} from '../../data/team-form-actions';
import type {
  TeamFormImages,
  TeamFormViewer as ActionViewer,
} from '../../data/team-form-actions';
import {
  normalizeTeamCategory,
  TEAM_CATEGORY_OPTIONS,
} from '../../data/team-form-model';
import type {
  TeamFormStaffMember,
  TeamFormValues,
} from '../../data/team-form-model';
import { getTeamCrestCandidates } from '../../data/team-crest';
import { teamImageCropOptions, type TeamImageKind } from '../../data/team-image-crop';
import { getTeamCoverImageUrl } from '../../data/team-list-model';
import { normalizeTeamContactLinks } from '../../data/team-contact-links';
import { filterTwRegions } from '../../data/taiwan-regions';
import type { TeamDoc, TeamMember } from '../../data/types';
import {
  directoryClubHintText,
  directoryHintText,
  directoryLoadFailedText,
  directoryTruncatedText,
  isDirectoryCapped,
  isDirectoryLimited,
} from '@/features/events/data/directory-scope-text';
import { lt } from '@/i18n/i18n';
import {
  mergeStaffUsers,
  useScopedStaffPicker,
  useStaffDirectory,
} from './use-team-staff-picker';
import type { StaffPickerApi } from './use-team-staff-picker';

/**
 * ASSUMPTION: 附件 ViewerView.displayName 實際允許 null，
 * 因此入口接受 null；呼叫既有 action 前轉成 undefined，
 * 不修改卡 1b 的 TeamFormViewer 匯出。
 */
export interface TeamFormViewer {
  uid: string | null;
  displayName?: string | null;
  hasPermission(code: string): boolean;
  /** T-090：一般用戶能力開關（role=user＋user.activity.team_create）判斷用。 */
  role?: string;
  capabilities?: readonly string[];
  permissionSources?: { disabledCodes?: readonly string[] | null };
}

export interface TeamFormProps {
  mode: 'create' | 'edit';
  team?: TeamDoc | null;
  viewer: TeamFormViewer;
  onClose(): void;
  onSaved(result: {
    teamId: string;
    mode: 'create' | 'edit';
    roleSyncOk: boolean;
  }): void | Promise<void>;
}

interface StaffTag {
  key: string;
  name: string;
  uid: string | null;
}

/** 送出前要檢查的公開文字，與它在表單裡的欄位 id。 */
const TEAM_TEXT_IDS = { name: 'ct-team-name', nameEn: 'ct-team-name-en', bio: 'ct-team-bio' } as const;
export type TeamTextField = keyof typeof TEAM_TEXT_IDS;

export interface TeamFormApi {
  mode: 'create' | 'edit';
  title: string;
  submitLabel: string;
  busyLabel: string;
  /** 建立／儲存鈕的進度環：寫入時才轉，成功打勾後才交給 onSaved 關窗。 */
  submitRing?: ActionRingControl;
  values: TeamFormValues;
  setValue<K extends keyof TeamFormValues>(key: K, value: TeamFormValues[K]): void;
  categoryOptions: typeof TEAM_CATEGORY_OPTIONS;
  /** 非管理員編輯：一次只能新增一位經理或教練。 */
  staffOneAtATime: boolean;
  categoryHint: string;
  /** 經理、教練搜尋欄灰字；省略＝原本的提示。 */
  staffHint?: string;
  /** 下拉最下方的名單上限提示；省略＝不顯示。 */
  staffTruncatedNote?: string;
  showEduSettings: boolean;
  sportOptions: { key: string; label: string }[];
  region: {
    suggestions: string[];
    open: boolean;
    onFocus(): void;
    onInput(v: string): void;
    onBlur(): void;
    pick(name: string): void;
  };
  contactLinks: {
    drafts: string[];
    setEnabled(on: boolean): void;
    setDraft(i: number, v: string): void;
    add(): void;
    remove(i: number): void;
    canAdd: boolean;
    previews: Array<{ platform: string; label: string } | null>;
  };
  /** 12-07 俱樂部統一（F6、Q3）：編輯表單不能換主席，只顯示；轉移走俱樂部設定的「轉移主席」（transferUserTeam）。 */
  captain: {
    displayText: string;
    lockedText: string | null;
  };
  leaders: {
    /** T-090：一般用戶建立俱樂部時幹部由伺服器決定，整個經理列不顯示；只有 false 才隱藏（未給＝照舊）。 */
    allowed?: boolean;
    tags: StaffTag[];
    picker: StaffPickerApi;
    add(uid: string): Promise<void>;
    remove(tagKey: string): void;
  };
  coaches: {
    allowed: boolean;
    tags: StaffTag[];
    picker: StaffPickerApi;
    add(uid: string): Promise<void>;
    remove(tagKey: string): void;
  };
  image: {
    /** 隊徽、封面目前會看到的圖：剛選的新圖優先，編輯時沒選就是現有的圖。 */
    crestUrl: string | null;
    coverUrl: string | null;
    pickFile(kind: TeamImageKind, file: File): Promise<void>;
    cropper: JSX.Element | null;
  };
  /** 公開文字送出前檢查擋下的欄位；改字後是 null。 */
  heldText?: HeldField<TeamTextField> | null;
  busy: boolean;
  canSubmit: boolean;
  submit(): Promise<void>;
}

/** 成員轉成名錄的格式；沒有名字的佔位列與停權者不列。 */
function memberUsers(members: readonly TeamMember[]): DirectoryUser[] {
  const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
  return members.flatMap(member => {
    const uid = text(member.uid);
    const name = text(member.name) || text(member.displayName);
    if (!uid || !name || member.isRestricted === true || member.restricted === true) return [];
    const stored = text(member.role) || 'user';
    const hidden = (member.stealth === true || member.isStealth === true)
      && (stored === 'admin' || stored === 'super_admin');
    return [{
      uid,
      name,
      displayName: text(member.displayName) || name,
      pictureUrl: text(member.pictureUrl) || text(member.photoURL),
      role: hidden ? 'user' : stored,
    }];
  });
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(item => typeof item === 'string' ? item.trim() : '')
    : [];
}

function firstNames(...values: unknown[]): string[] {
  let blankNames: string[] = [];
  for (const value of values) {
    const names = strings(value);
    if (names.some(Boolean)) {
      // 保留空白位置；回退姓名不得使原本可靠的 UID／姓名索引位移。
      return Array.from(
        { length: Math.max(blankNames.length, names.length) },
        (_, index) => names[index] ?? '',
      );
    }
    if (!blankNames.length && names.length) blankNames = names;
  }
  return blankNames;
}

interface LegacyStaffName {
  id: number;
  name: string;
}

function reconcileLegacyNames(
  previous: LegacyStaffName[],
  names: string[],
  allocateId: () => number,
): LegacyStaffName[] {
  const remaining = [...previous];
  return names.map(name => {
    const index = remaining.findIndex(item => item.name === name);
    if (index >= 0) {
      const existing = remaining.splice(index, 1)[0];
      if (existing) return existing;
    }
    return { id: allocateId(), name };
  });
}

function submitFailureMessage(mode: TeamFormProps['mode'], error?: unknown): string {
  if (mode === 'edit') return '俱樂部更新失敗，請重試';
  const message = typeof error === 'string'
    ? error
    : error && typeof error === 'object'
      && 'message' in error && typeof error.message === 'string'
      ? error.message
      : '';
  return `儲存失敗：${message}`;
}

function staffList(
  rawUids: string[],
  names: string[],
  users: readonly DirectoryUser[],
): { members: TeamFormStaffMember[]; unresolved: string[] } {
  const consumed = new Set<number>();
  const seen = new Set<string>();
  const members: TeamFormStaffMember[] = [];
  const positional = rawUids.length === names.length;

  for (const [index, rawUid] of rawUids.entries()) {
    const uid = rawUid.trim();
    if (!uid) continue;
    // 只透過 uid 解析身分；下方姓名比對只決定哪個顯示提示已消耗。
    const user = users.find(item => item.uid === uid);
    const directoryNames = user
      ? [user.name, user.displayName].map(name => name.trim().toLowerCase()).filter(Boolean)
      : [];
    let nameIndex = user
      ? names.findIndex((name, candidate) =>
        !consumed.has(candidate) && directoryNames.includes(name.toLowerCase()))
      : -1;
    if (nameIndex < 0 && positional && names[index]) nameIndex = index;
    if (nameIndex >= 0) consumed.add(nameIndex);

    if (!seen.has(uid)) {
      seen.add(uid);
      members.push({
        uid,
        name: user?.name || user?.displayName || names[nameIndex] || '',
      });
    }
  }

  const unresolved: string[] = [];
  const nameKeys = new Set<string>();
  names.forEach((name, index) => {
    if (!name || consumed.has(index) || nameKeys.has(name.toLowerCase())) return;
    nameKeys.add(name.toLowerCase());
    unresolved.push(name);
  });
  return { members, unresolved };
}

/** 第 3 批 Rules teamStaffUidSet 的前端版：原本的經理（leaderUids、leaderUid）與教練。 */
function originalStaff(team: TeamDoc | null | undefined): Set<string> {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const uids = [...list(team?.leaderUids), ...list(team?.coachUids), team?.leaderUid];
  return new Set(uids.filter((uid): uid is string => typeof uid === 'string').map(uid => uid.trim()).filter(Boolean));
}

/** 這次表單新增的經理／教練（不含原有幹部與本人；Rules 也不把本人算新增）。 */
function newStaffUids(
  team: TeamDoc | null | undefined,
  values: TeamFormValues,
  viewerUid: string | null,
): Set<string> {
  const original = originalStaff(team);
  return new Set([...values.leaders, ...values.coaches]
    .map(member => member.uid.trim())
    .filter(uid => uid && !original.has(uid) && uid !== viewerUid));
}

function initialValues(
  props: TeamFormProps,
  users: readonly DirectoryUser[],
): TeamFormValues {
  const team = props.mode === 'edit' ? props.team : null;
  const leaderUids = strings(team?.leaderUids);
  const leaders = staffList(
    leaderUids.length ? leaderUids : team?.leaderUid ? [team.leaderUid] : [],
    firstNames(team?.leaderNames, team?.leaders, team?.leader ? [team.leader] : []),
    users,
  );
  const coaches = staffList(
    strings(team?.coachUids),
    firstNames(team?.coachNames, team?.coaches),
    users,
  );
  const captainUid = team?.captainUid?.trim() || '';
  const captainUser = users.find(user => user.uid === captainUid);
  const captainName = team?.captainName || team?.captain || '';
  const links = normalizeTeamContactLinks(team?.contactLinks);
  const create = props.mode === 'create';

  return {
    type: create ? 'competitive' : normalizeTeamCategory(team?.type),
    sportTag: team?.sportTag || '',
    name: team?.name || '',
    nameEn: team?.nameEn || '',
    nationality: create ? '台灣' : team?.nationality || '',
    region: team?.region || '',
    founded: String(team?.founded ?? ''),
    contact: team?.contact || '',
    bio: team?.bio || '',
    eduAccepting: !team?.eduSettings || team.eduSettings.acceptingStudents !== false,
    contactLinksEnabled: !!team?.contactLinksEnabled && links.length > 0,
    contactLinkDrafts: links.length
      ? links.map(link => link.url)
      : team?.contactLinksEnabled ? [''] : [],
    captain: create
      ? props.viewer.uid
        ? { uid: props.viewer.uid, name: props.viewer.displayName || '' }
        : null
      : captainUid
        ? { uid: captainUid, name: captainUser?.name || captainUser?.displayName || captainName }
        : null,
    // T-090：一般用戶建立時幹部由伺服器決定（主席＝本人、leaders:[]）；此值不送出、畫面不顯示經理列（C-D1）。
    leaders: create && props.viewer.uid && usesUserTeamCreate(props.viewer)
      ? [{ uid: props.viewer.uid, name: props.viewer.displayName || '' }]
      : leaders.members,
    coaches: coaches.members,
    unresolvedLeaderNames: leaders.unresolved,
    unresolvedCoachNames: coaches.unresolved,
    unresolvedCaptainName: !create && !captainUid ? captainName : '',
  };
}

function tags(members: TeamFormStaffMember[], unresolved: LegacyStaffName[]): StaffTag[] {
  return [
    ...members.map(member => ({
      key: `uid:${member.uid}`,
      uid: member.uid,
      name: member.name,
    })),
    ...unresolved.map(({ id, name }) => ({
      key: `legacy:${id}`,
      uid: null,
      name,
    })),
  ];
}

let cropperModule:
  Promise<typeof import('@/features/events/components/event-form/ImageCropper')> | null = null;

function loadCropper(): Promise<
  typeof import('@/features/events/components/event-form/ImageCropper')
> {
  cropperModule ??= import('@/features/events/components/event-form/ImageCropper')
    .catch((error: unknown) => {
      cropperModule = null;
      throw error;
    });
  return cropperModule;
}

interface CropSequence {
  request: number;
  source: string;
  kind: TeamImageKind;
  Component: ComponentType<ImageCropperProps>;
}

export function useTeamForm(props: TeamFormProps): TeamFormApi {
  const identity = JSON.stringify([
    props.mode,
    props.team?._docId ?? props.team?.id ?? '',
    props.mode === 'edit' && !!props.team,
    props.viewer.uid,
  ]);
  const scope = useStaffDirectory(props.viewer.uid !== null, identity, props.viewer.uid);
  const seed = useMemo(() => initialValues(props, scope.users), [scope]);
  const [values, setValues] = useState(seed);
  const valuesRef = useRef(seed);
  const nextLegacyId = useRef(0);
  const legacyNames = useRef<{
    leaders: LegacyStaffName[];
    coaches: LegacyStaffName[];
  } | null>(null);
  if (legacyNames.current === null) {
    legacyNames.current = {
      leaders: reconcileLegacyNames([], seed.unresolvedLeaderNames, () => nextLegacyId.current++),
      coaches: reconcileLegacyNames([], seed.unresolvedCoachNames, () => nextLegacyId.current++),
    };
  }
  const latest = useRef({ props, scope });
  latest.current = { props, scope };
  const mounted = useRef(false);
  const dirtyRoles = useRef(new Set<'leaders' | 'coaches'>());
  const originalCaptain = useRef({
    member: seed.captain,
    name: seed.unresolvedCaptainName,
  });
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<HeldField<TeamTextField> | null>(null);
  const submitRing = useActionRingControl();
  const locked = useRef(false);
  const [regionSuggestions, setRegionSuggestions] = useState<string[]>([]);
  const [regionOpen, setRegionOpen] = useState(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [images, setImages] = useState<TeamFormImages>({});
  const imagesRef = useRef<TeamFormImages>({});
  const [sequence, setSequence] = useState<CropSequence | null>(null);
  const imageRequest = useRef(0);
  const readerRef = useRef<FileReader | null>(null);
  // T-090：createUserTeam 去重鍵；每次開表單（下方 layout effect）產生一次，失敗重送沿用同一個。
  const userCreateRequestId = useRef('');

  const current = (): boolean =>
    mounted.current && latest.current.scope === scope;

  const cancelBlur = (): void => {
    if (blurTimer.current !== null) clearTimeout(blurTimer.current);
    blurTimer.current = null;
  };

  const abortReader = (): void => {
    const reader = readerRef.current;
    readerRef.current = null;
    if (reader?.readyState === 1) reader.abort();
  };

  const syncLegacyNames = (next: TeamFormValues, reset = false): void => {
    legacyNames.current = {
      leaders: reconcileLegacyNames(
        reset ? [] : legacyNames.current?.leaders ?? [],
        next.unresolvedLeaderNames,
        () => nextLegacyId.current++,
      ),
      coaches: reconcileLegacyNames(
        reset ? [] : legacyNames.current?.coaches ?? [],
        next.unresolvedCoachNames,
        () => nextLegacyId.current++,
      ),
    };
  };

  const write = (next: TeamFormValues): void => {
    if (!current()) return;
    syncLegacyNames(next);
    valuesRef.current = next;
    setValues(next);
  };

  useLayoutEffect(() => {
    mounted.current = true;
    syncLegacyNames(seed, true);
    valuesRef.current = seed;
    setValues(seed);
    originalCaptain.current = { member: seed.captain, name: seed.unresolvedCaptainName };
    dirtyRoles.current = new Set();
    locked.current = false;
    setBusy(false);
    setRegionSuggestions([]);
    setRegionOpen(false);
    imagesRef.current = {};
    setImages({});
    setSequence(null);
    imageRequest.current += 1;
    userCreateRequestId.current = createUserTeamRequestId();

    return () => {
      mounted.current = false;
      imageRequest.current += 1;
      cancelBlur();
      abortReader();
    };
  }, [scope, seed]);

  const permission = (): boolean => {
    const { viewer, mode, team } = latest.current.props;
    // ASSUMPTION: 既有 canEditTeamSettings 若採 ClubViewer 型別，
    // teamIds 不參與其 captain/creator/owner/manage_all 判定。
    const policyViewer = { ...viewer, teamIds: new Set<string>() };
    return mode === 'create'
      ? canCreateTeam(viewer)
      : !!team && canEditTeamSettings(policyViewer, team);
  };

  // T-090d：一般用戶建立（createUserTeam）不能指派教練，與經理同樣關閉；送出 payload 本來就濾掉幹部欄位。
  const coachAllowed = (): boolean => canAssignCoach(latest.current.props.viewer) && !(
    latest.current.props.mode === 'create'
    && usesUserTeamCreate(latest.current.props.viewer)
  );
  const leaderAllowed = (): boolean => !(
    latest.current.props.mode === 'create'
    && usesUserTeamCreate(latest.current.props.viewer)
  );
  const editable = (): boolean => current() && !locked.current;

  // T-090：編輯時經理／教練只能從現有成員選；成員載入前不給任何候選。
  // 12-07 俱樂部統一（F9、Q7）：不分自建／官方，管理員（Rules canManageAnyTeam）不受限；取代「只有自建俱樂部、管理員也受限」。
  const memberScoped = props.mode === 'edit' && !canManageAnyTeamFields(props.viewer);
  const [members, setMembers] = useState<readonly TeamMember[] | null>(null);
  // 管理全部者只有名單受限時才另外載入成員，讓非好友的成員仍可選。
  const needMembers = props.mode === 'edit'
    && (memberScoped || (scope.ready && scope.listScope === 'connections'));
  // 成員讀取失敗：提示一次；focus 或打字時重試（打字重試不再提示）。
  const [memberRetry, setMemberRetry] = useState({ count: 0, silent: false });
  const membersFailed = useRef(false);
  const retryMembers = (silent: boolean): void => {
    if (!membersFailed.current || !needMembers) return;
    membersFailed.current = false;
    setMemberRetry(previous => ({ count: previous.count + 1, silent }));
  };
  useEffect(() => {
    setMembers(null);
    membersFailed.current = false;
    const team = props.team;
    if (!needMembers || !team) return undefined;
    let alive = true;
    const load = async (): Promise<void> => {
      let next: readonly TeamMember[] = [];
      let failed = false;
      try {
        next = (await loadTeamMembers(team)) ?? [];
      } catch {
        failed = true;
      }
      if (!alive) return;
      membersFailed.current = failed;
      if (failed && !memberRetry.silent) toast.show({ message: directoryLoadFailedText(), tone: 'error' });
      setMembers(next);
    };
    void load();
    return () => {
      alive = false;
    };
  }, [needMembers, identity, memberRetry]);
  const extraUsers = useMemo(() => memberUsers(members ?? []), [members]);
  const allowUids = memberScoped
    ? (members ?? []).map(member => String(member.uid ?? '').trim()).filter(Boolean)
    : null;
  // 名錄或成員到齊時帶入既有幹部；沒動過的欄位才更新。
  useLayoutEffect(() => {
    if (!scope.ready || !current()) return;
    const loaded = initialValues(latest.current.props, mergeStaffUsers(scope.users, extraUsers));
    const next = { ...valuesRef.current };
    if (!dirtyRoles.current.has('leaders')) {
      next.leaders = loaded.leaders;
      next.unresolvedLeaderNames = loaded.unresolvedLeaderNames;
    }
    if (!dirtyRoles.current.has('coaches')) {
      next.coaches = loaded.coaches;
      next.unresolvedCoachNames = loaded.unresolvedCoachNames;
    }
    originalCaptain.current = {
      member: loaded.captain,
      name: loaded.unresolvedCaptainName,
    };
    next.captain = loaded.captain;
    next.unresolvedCaptainName = loaded.unresolvedCaptainName;
    write(next);
  }, [scope, scope.ready, scope.succeeded, extraUsers]);
  const userCapabilityCreate = props.mode === 'create'
    && usesUserTeamCreate(props.viewer);
  const leadersAllowed = !userCapabilityCreate;
  const coachesAllowed = canAssignCoach(props.viewer) && !userCapabilityCreate;
  const withMemberRetry = (picker: StaffPickerApi): StaffPickerApi => ({
    ...picker,
    setQuery(value) {
      picker.setQuery(value);
      if (value.trim()) retryMembers(true);
    },
    onFocus() {
      picker.onFocus?.();
      retryMembers(false);
    },
  });
  const leaderPicker = withMemberRetry(useScopedStaffPicker({
    enabled: props.viewer.uid !== null && leadersAllowed && !busy,
    excludeUids: values.leaders.map(member => member.uid),
    allowUids,
    extraUsers,
  }, scope));
  const coachPicker = withMemberRetry(useScopedStaffPicker({
    enabled: props.viewer.uid !== null && coachesAllowed && !busy,
    excludeUids: values.coaches.map(member => member.uid),
    allowUids,
    extraUsers,
  }, scope));

  const setValue = <K extends keyof TeamFormValues>(
    key: K,
    value: TeamFormValues[K],
  ): void => {
    if (!editable()) return;
    // 主席不在表單裡改（轉移走俱樂部設定）；建立時固定為本人。
    if (key === 'captain' || key === 'unresolvedCaptainName') return;
    if (key === 'coaches' || key === 'unresolvedCoachNames') {
      if (!coachAllowed()) {
        toast.show({ message: '權限不足', tone: 'error' });
        return;
      }
      dirtyRoles.current.add('coaches');
    }
    if (key === 'leaders' || key === 'unresolvedLeaderNames') {
      if (!leaderAllowed()) return;
      dirtyRoles.current.add('leaders');
    }
    if (key === 'contactLinkDrafts' && Array.isArray(value) && value.length > 5) {
      toast.show({ message: '聯絡連結最多 5 個', tone: 'error' });
      return;
    }
    const next = { ...valuesRef.current, [key]: value };
    if (key === 'contactLinksEnabled' && value === true && !next.contactLinkDrafts.length) {
      next.contactLinkDrafts = [''];
    }
    write(next);
  };

  // 非管理員編輯：已經有一位新幹部時，再加另一位非原有幹部、非本人就超過一次一位。
  const staffLimitReached = (uid: string): boolean => {
    const { mode, viewer, team } = latest.current.props;
    if (mode !== 'edit' || canManageAnyTeamFields(viewer)) return false;
    const added = newStaffUids(team, valuesRef.current, viewer.uid);
    return added.size > 0 && !added.has(uid) && !originalStaff(team).has(uid) && uid !== viewer.uid;
  };

  const addStaff = async (role: 'leaders' | 'coaches', uid: string): Promise<void> => {
    if (!editable()) return;
    if (role === 'leaders' && !leaderAllowed()) return;
    if (role === 'coaches' && !coachAllowed()) {
      toast.show({ message: '權限不足', tone: 'error' });
      return;
    }
    const safeUid = uid.trim();
    if (!safeUid || valuesRef.current[role].some(member => member.uid === safeUid)) return;
    // 12-07 俱樂部統一（Opus 審查 F-1、顧問 §3.1393）：非管理員一次只能新增一位經理或教練（第 3 批 Rules）。
    if (staffLimitReached(safeUid)) {
      toast.show({ message: t('clubs.staffOneAtATime'), tone: 'error' });
      return;
    }
    const picker = role === 'leaders' ? leaderPicker : coachPicker;
    const member = await picker.pick(safeUid);
    if (!member || !editable() || (role === 'coaches' && !coachAllowed())) return;
    if (valuesRef.current[role].some(item => item.uid === member.uid)) return;
    // b2c 審查 P3-4：選人是非同步，連點兩個結果時第一次檢查都會過；結果回來後依最新名單再比一次。
    if (staffLimitReached(member.uid)) {
      toast.show({ message: t('clubs.staffOneAtATime'), tone: 'error' });
      return;
    }
    dirtyRoles.current.add(role);
    write({ ...valuesRef.current, [role]: [...valuesRef.current[role], member] });
    picker.setQuery('');
  };

  const removeStaff = (role: 'leaders' | 'coaches', key: string): void => {
    if (!editable()) return;
    if (role === 'leaders' && !leaderAllowed()) return;
    if (role === 'coaches' && !coachAllowed()) {
      toast.show({ message: '權限不足', tone: 'error' });
      return;
    }
    const unresolvedKey = role === 'leaders' ? 'unresolvedLeaderNames' : 'unresolvedCoachNames';
    dirtyRoles.current.add(role);
    if (key.startsWith('uid:')) {
      write({
        ...valuesRef.current,
        [role]: valuesRef.current[role].filter(member => member.uid !== key.slice(4)),
      });
    } else if (key.startsWith('legacy:')) {
      const entries = legacyNames.current?.[role] ?? [];
      const index = entries.findIndex(item => `legacy:${item.id}` === key);
      if (index < 0) return;
      // 先移除對應 ID，再同步姓名；重複姓名也不會沿用已刪除的 ID。
      if (legacyNames.current) {
        legacyNames.current[role] = entries.filter((_, i) => i !== index);
      }
      write({
        ...valuesRef.current,
        [unresolvedKey]: valuesRef.current[unresolvedKey].filter((_, i) => i !== index),
      });
    }
  };

  const pickFile = async (kind: TeamImageKind, file: File): Promise<void> => {
    if (!editable() || !permission()) return;
    const types = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    const extensions = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'];
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!types.includes(file.type.toLowerCase()) && !extensions.includes(extension)) {
      toast.show({ message: '請上傳 JPG / PNG / WebP 圖片', tone: 'error' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.show({ message: '圖片太大，不能超過 5MB', tone: 'error' });
      return;
    }
    const request = ++imageRequest.current;
    abortReader();
    setSequence(null);

    try {
      const read = new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        readerRef.current = reader;
        const detach = (): void => {
          reader.onload = null;
          reader.onerror = null;
          reader.onabort = null;
          if (readerRef.current === reader) readerRef.current = null;
        };
        reader.onload = () => {
          const result = reader.result;
          detach();
          if (typeof result === 'string' && result) resolve(result);
          else reject(new Error('Image data URL unavailable'));
        };
        reader.onerror = () => {
          detach();
          reject(new Error('Image file read failed'));
        };
        reader.onabort = () => {
          detach();
          reject(new Error('Image file read aborted'));
        };
        try {
          reader.readAsDataURL(file);
        } catch (error) {
          detach();
          reject(error);
        }
      });
      const [source, module] = await Promise.all([read, loadCropper()]);
      if (!editable() || request !== imageRequest.current || !permission()) return;
      setSequence({ request, source, kind, Component: module.ImageCropper });
    } catch {
      if (!current() || request !== imageRequest.current) return;
      abortReader();
      toast.show({ message: '圖片處理失敗，請重試', tone: 'error' });
    }
  };

  const submit = async (): Promise<void> => {
    if (!editable()) return;
    const submittedProps = latest.current.props;
    if (!permission()) {
      toast.show({
        message: submittedProps.mode === 'create'
          ? '目前未開啟建立俱樂部權限'
          : '您沒有編輯此俱樂部的權限',
        tone: 'error',
      });
      return;
    }
    const submittedValues = valuesRef.current;
    const submittedImages = imagesRef.current;
    const viewer: ActionViewer = {
      uid: submittedProps.viewer.uid,
      displayName: submittedProps.viewer.displayName ?? undefined,
      hasPermission: code => submittedProps.viewer.hasPermission(code),
      ...(submittedProps.viewer.role !== undefined ? { role: submittedProps.viewer.role } : {}),
      ...(submittedProps.viewer.capabilities
        ? { capabilities: submittedProps.viewer.capabilities }
        : {}),
    };

    locked.current = true;
    setBusy(true);
    imageRequest.current += 1;
    abortReader();
    setSequence(null);

    try {
      if (!current()) return;

      // 公開文字送出前檢查：只問編輯時改過的名稱、英文名稱與簡介；確定關著時不多等。
      if (submittedProps.mode === 'edit' && submittedProps.team && isTextCheckActive()) {
        const { team } = submittedProps;
        const checking = findHeldField('team', (Object.keys(TEAM_TEXT_IDS) as TeamTextField[])
          .map((field) => ({ field, text: submittedValues[field] }))
          .filter(({ field, text }) => text.trim() !== String(team[field] ?? '').trim()));
        if (checking) {
          setHeld(null);
          submitRing.start();
          const result = await checking;
          if (!current()) return;
          if (result) {
            setHeld(result);
            document.getElementById(TEAM_TEXT_IDS[result.field])?.focus();
            return;
          }
        }
      }

      submitRing.start();
      const result = submittedProps.mode === 'create'
        ? await submitCreateTeam({
          viewer,
          values: submittedValues,
          images: submittedImages,
          requestId: userCreateRequestId.current,
        })
        : submittedProps.team
          ? await submitEditTeam({
            viewer,
            team: submittedProps.team,
            values: submittedValues,
            images: submittedImages,
          })
          : null;

      if (!current() || !result) return;
      if (!result.ok) {
        toast.show({
          message: result.message || submitFailureMessage(submittedProps.mode),
          tone: 'error',
        });
        return;
      }
      // 建賽預設運動讀登入期間的代表俱樂部快取：運動有改就請全站重讀檢視者，否則馬上建賽會帶到舊運動。
      if (submittedProps.team && submittedValues.sportTag !== (submittedProps.team.sportTag ?? '')) emit('viewer:refresh', {});
      // 等 ✓ 期間卸載（succeed 回 false）就不再跑後續的關窗、回填、提示。
      if (!(await submitRing.succeed())) return;
      toast.show({
        message: result.imagePending
          ? submittedProps.mode === 'create'
            ? t('clubs.userCreate.imagePending')
            : '俱樂部資料已更新，但圖片沒有上傳成功，請再試一次'
          : !result.roleSyncOk
            ? '俱樂部已儲存，但角色同步尚未完成，請稍後再儲存一次'
            : submittedProps.mode === 'create'
              ? '俱樂部建立成功！'
              : '俱樂部資料已更新',
        tone: result.roleSyncOk && !result.imagePending ? 'success' : 'error',
      });
      try {
        await submittedProps.onSaved({
          teamId: result.teamId,
          mode: submittedProps.mode,
          roleSyncOk: result.roleSyncOk,
        });
      } catch {
        // 寫入已成功；父層刷新失敗不得改報儲存失敗。
      }
      // onSaved 由 UI 負責關閉／刷新，避免另外呼叫 onClose 重複卸載。
    } catch (error: unknown) {
      if (current()) {
        toast.show({
          message: submitFailureMessage(submittedProps.mode, error),
          tone: 'error',
        });
      }
    } finally {
      submitRing.fail();
      if (current()) {
        locked.current = false;
        setBusy(false);
      }
    }
  };

  let cropper: JSX.Element | null = null;
  if (sequence) {
    const crop = sequence;
    const { Component } = crop;
    const activeCrop = (): boolean =>
      editable()
      && permission()
      && crop.request === imageRequest.current;
    // ASSUMPTION: 附件既有 use-team-image-upload 直接渲染 ImageCropper，
    // 返回鍵／pushOverlay 由既有 ImageCropper 管理；此處沿用同一慣例，
    // 不猜測未附的 pushOverlay 模組路徑，也不重複註冊 overlay。
    cropper = (
      <Component
        key={`${identity}:${crop.request}`}
        src={crop.source}
        options={teamImageCropOptions(crop.kind)}
        onConfirm={dataUrl => {
          if (!activeCrop()) return;
          imageRequest.current += 1;
          const next: TeamFormImages = {
            ...imagesRef.current,
            [crop.kind === 'avatar' ? 'crestDataUrl' : 'coverDataUrl']: dataUrl,
          };
          imagesRef.current = next;
          setImages(next);
          setSequence(null);
        }}
        onCancel={() => {
          if (!current() || crop.request !== imageRequest.current) return;
          imageRequest.current += 1;
          setSequence(null);
        }}
      />
    );
  }

  // 預覽只顯示 https；http 舊值跳過，換下一張候選。
  const crestPreview = getTeamCrestCandidates(props.team).find(url => url.startsWith('https://'));
  const category = TEAM_CATEGORY_OPTIONS.find(option => option.key === values.type);
  // T-090：一般用戶建立與自建俱樂部編輯不開放「教學」分類（同 TeamSettingsModal）；12-07 俱樂部統一：管理員不受限（F3）。
  const categoryOptions = userCapabilityCreate
    // Opus 審查 F-3：管理員已把自建俱樂部設成教學時，編輯仍保留教學選項（同設定彈窗 231c1af1），避免沒有選中項。
    || (props.mode === 'edit' && isUserCapabilityTeam(props.team) && !canManageAnyTeamFields(props.viewer)
      && normalizeTeamCategory(props.team?.type) !== 'education')
    ? TEAM_CATEGORY_OPTIONS.filter(option => option.key !== 'education')
    : TEAM_CATEGORY_OPTIONS;
  const oldCaptainName = originalCaptain.current.member?.name
    || originalCaptain.current.name || '（未設定）';

  return {
    mode: props.mode,
    title: props.mode === 'create' ? '新增俱樂部' : '編輯俱樂部',
    submitLabel: props.mode === 'create' ? '建立俱樂部' : '儲存變更',
    busyLabel: props.mode === 'create' ? '建立中...' : '儲存中...',
    submitRing,
    values,
    setValue,
    heldText: held && held.text === values[held.field] ? held : null,
    categoryOptions,
    categoryHint: category?.formHint || '',
    staffOneAtATime: memberScoped,
    staffHint: !memberScoped && isDirectoryLimited(props.viewer)
      ? props.mode === 'edit' ? directoryClubHintText() : directoryHintText()
      : lt('搜尋用戶...', '搜尋用戶...'),
    // 只能選現有成員時清單不受上限影響，不顯示。
    staffTruncatedNote: !memberScoped && isDirectoryCapped(props.viewer.uid) ? directoryTruncatedText() : '',
    // 12-07 俱樂部統一（站長 D1）：課程設定（eduSettings）只限管理員；建立時照舊。
    showEduSettings: (category?.showEduSettings || false)
      && (props.mode === 'create' || canManageAnyTeamFields(props.viewer)),
    sportOptions: [
      { key: '', label: '未指定' },
      ...SPORTS.map(({ key, symbol, label }) => ({
        key,
        label: symbol ? `${symbol} ${label}` : label,
      })),
    ],
    region: {
      suggestions: regionSuggestions,
      open: regionOpen,
      onFocus() {
        if (!editable()) return;
        cancelBlur();
        const suggestions = filterTwRegions('', true);
        setRegionSuggestions(suggestions);
        setRegionOpen(suggestions.length > 0);
      },
      onInput(value) {
        if (!editable()) return;
        cancelBlur();
        write({ ...valuesRef.current, region: value });
        const suggestions = filterTwRegions(value, true);
        setRegionSuggestions(suggestions);
        setRegionOpen(suggestions.length > 0);
      },
      onBlur() {
        if (!current()) return;
        cancelBlur();
        blurTimer.current = setTimeout(() => {
          blurTimer.current = null;
          if (current()) setRegionOpen(false);
        }, 200);
      },
      pick(name) {
        if (!editable()) return;
        cancelBlur();
        write({ ...valuesRef.current, region: name });
        setRegionOpen(false);
      },
    },
    contactLinks: {
      drafts: values.contactLinkDrafts,
      setEnabled: on => setValue('contactLinksEnabled', on),
      setDraft(index, value) {
        if (!editable() || !Number.isInteger(index) || index < 0
          || index >= valuesRef.current.contactLinkDrafts.length) return;
        write({
          ...valuesRef.current,
          contactLinkDrafts: valuesRef.current.contactLinkDrafts.map(
            (draft, i) => i === index ? value : draft,
          ),
        });
      },
      add() {
        if (!editable()) return;
        if (valuesRef.current.contactLinkDrafts.length >= 5) {
          toast.show({ message: '聯絡連結最多 5 個', tone: 'error' });
          return;
        }
        write({
          ...valuesRef.current,
          contactLinkDrafts: [...valuesRef.current.contactLinkDrafts, ''],
        });
      },
      remove(index) {
        if (!editable() || valuesRef.current.contactLinkDrafts.length <= 1) return;
        write({
          ...valuesRef.current,
          contactLinkDrafts: valuesRef.current.contactLinkDrafts.filter((_, i) => i !== index),
        });
      },
      canAdd: values.contactLinkDrafts.length < 5,
      previews: values.contactLinkDrafts.map(draft => {
        const link = normalizeTeamContactLinks([draft])[0];
        return link ? { platform: link.platform, label: link.label } : null;
      }),
    },
    captain: {
      displayText: props.mode === 'create'
        ? `俱樂部主席（創立者）：${props.viewer.displayName || ''}`
        : `目前俱樂部主席：${oldCaptainName}`,
      lockedText: props.mode === 'create'
        ? '（創立者自動成為俱樂部主席）'
        : '（轉移主席請到俱樂部設定）',
    },
    leaders: {
      allowed: leadersAllowed,
      tags: tags(values.leaders, legacyNames.current?.leaders ?? []),
      picker: leaderPicker,
      add: uid => addStaff('leaders', uid),
      remove: key => removeStaff('leaders', key),
    },
    coaches: {
      allowed: coachesAllowed,
      tags: tags(values.coaches, legacyNames.current?.coaches ?? []),
      picker: coachPicker,
      add: uid => addStaff('coaches', uid),
      remove: key => removeStaff('coaches', key),
    },
    image: {
      crestUrl: images.crestDataUrl || (props.mode === 'edit' && crestPreview) || null,
      coverUrl: images.coverDataUrl || (props.mode === 'edit' && getTeamCoverImageUrl(props.team)) || null,
      pickFile,
      cropper,
    },
    busy,
    canSubmit: permission(),
    submit,
  };
}
