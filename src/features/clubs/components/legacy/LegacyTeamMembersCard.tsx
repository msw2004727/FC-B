import type { JSX } from 'preact';
import { lt, useT } from '@/i18n/i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { appConfirm } from '@/ui/AppConfirm';
import { BusySpinner } from '@/ui/BusySpinner';
import { toast } from '@/ui/Toast';
import { UserTag } from '@/ui/UserTag';
import { HoloLayers } from '@/ui/HoloFoil';
import { getSportKeySafe } from '@/features/events/data/sports';
import { isTeamDetailSectionVisible } from '../../data/team-detail-model';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import {
  canChangeMemberRole,
  canEditMemberMatchData,
  canEditMemberNote,
  canKickMember,
  canEnterMemberEditMode,
  canManageMembers as policyCanManageMembers,
  canManageSubgroups,
  canReadSubgroups,
  canTagSubgroups,
  canViewMemberNote,
  getMemberRoleChangeTargetForUser,
  type MemberRoleTarget,
} from '../../club-policy';
import {
  createTeamSubgroup,
  deleteTeamSubgroup,
  loadTeamSubgroups,
  normalizeSubgroupName,
  renameTeamSubgroup,
  saveMemberSubgroups,
  SubgroupWriteError,
  subgroupTeamDocId,
  type TeamSubgroup,
} from '../../data/subgroups';
import { clubCompTeamDocId, loadClubCompMembers, memberStatsKey, type ClubCompMembers } from '../../data/club-comp-members';
import { normalizeTeamCategory } from '../../data/team-list-model';
import { buildHexAxes, HEX_DEFAULT, HEX_NON_COMPETITIVE, HEX_SCALE } from '../../comp-stats/member-hex';
import { useSubgroupT } from '../../subgroups-i18n';
import {
  changeMemberRole,
  getKickErrorMessage,
  getRoleChangeLabels,
  getTeamRoleOfMember,
  isJerseyTakenError,
  kickTeamMember,
  saveMemberActivityNote,
  saveMemberMatchData,
  saveMyTeamMatchData,
} from './member-management-actions';
import {
  findClubJerseyConflict,
  isSelfJerseyInputValid,
  JERSEY_FORMAT_ERROR,
  jerseyTakenMessage,
  normalizeClubJerseyKey,
} from './club-jersey-check';
import { TeamMemberMatchDialog, type TeamMemberMatchValue } from './TeamMemberMatchDialog';
import { TeamMemberNoteDialog } from './TeamMemberNoteDialog';
import { TeamMemberZoomDialog, type TeamMemberZoomView } from './TeamMemberZoomDialog';
import { TeamMemberGroupFilter } from './TeamMemberGroupFilter';
import { MEMBER_SORT_KEYS, matchMemberQuery, sortMemberRows, type MemberSortKey } from './member-list-query';
import './team-member-compact.css';
import './team-member-cards.css';
import './team-subgroups.css';
import './team-join-review.css';
import { formatReviewBadge } from './join-review-model';
import { TeamRoleConfirmDialog } from './TeamRoleConfirmDialog';
import { TeamSubgroupDeleteConfirm, TeamSubgroupManageSheet, TeamSubgroupRenameSheet, TeamSubgroupTagSheet } from './TeamSubgroupSheets';
import { TeamSubgroupInviteSheet } from './TeamSubgroupInviteSheet';
import {
  buildMemberIntegratedMeta,
  formatCardJersey,
  formatCardPosition,
  getMemberDisplayName,
  getMemberMatchData,
  getMemberRoleSectionKey,
  getMemberRowKey,
  getMemberUserTagRole,
  getTeamMemberDataKeys,
  groupRosterByRoleSection,
  readTeamMemberData,
  readTextValue,
  type MemberRoleSectionKey,
} from './legacy-team-member-model';

export interface LegacyTeamMembersCardProps {
  team: TeamDoc;
  roster: readonly TeamRosterRow[];
  viewer: ClubViewer;
  onTeamChanged: () => void | Promise<void>;
  onOpenProfile: (uid: string) => void;
  /** K4：剔除成功後由頁面就地移除該列（不重讀成員）。 */
  onMemberRemoved?: (uid: string) => void;
  /** 加入申請審核（plan §10.5）：只有能審的人才傳（§10.4 同一判斷）；count 與成員頁籤紅點同一份。 */
  joinReview?: { count: number; onOpen: () => void };
  /** 非職員從站內信「前往審核」進來（plan §10.11）：頂端提示，2 秒後消失。 */
  reviewDenied?: { onDone: () => void; durationMs?: number };
  /** 成員賽事數據讀到後交給頁面（賽事頁籤的個人榜共用同一份，不另讀；第二期）。null＝讀不到或未登入。 */
  onCompMembers?: (members: ClubCompMembers | null) => void;
}

type MemberDialog =
  | { kind: 'note'; row: TeamRosterRow; initialNote: string }
  | { kind: 'match'; row: TeamRosterRow; initial: TeamMemberMatchValue }
  // 站長 12-06：一般成員在非編輯模式改自己的背號／位置（Callable updateMyTeamMatchData）。
  | { kind: 'selfMatch'; row: TeamRosterRow; initial: TeamMemberMatchValue }
  | { kind: 'role'; row: TeamRosterRow; target: MemberRoleTarget };

/** 俱樂部小組面板（與上面的成員對話框分開：小組管理不在編輯模式裡開）。 */
type SubgroupDialog =
  | { kind: 'manage' }
  | { kind: 'rename'; group: TeamSubgroup }
  | { kind: 'invite'; group: TeamSubgroup }
  | { kind: 'tag'; row: TeamRosterRow };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function renderEditSvgIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 20h9"></path>
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path>
    </svg>
  );
}

/** 審核鈕圖示（清單打勾）。 */
function renderReviewSvgIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"></path>
      <path d="M9 3h6v4H9z"></path>
      <path d="m9 14 2 2 4-4"></path>
    </svg>
  );
}

/** 非職員從站內信進來的一行提示：durationMs（預設 2 秒）後淡出並通知頁面清掉。 */
function TeamReviewDeniedNotice({ text, onDone, durationMs = 2000 }: { text: string; onDone: () => void; durationMs?: number }): JSX.Element {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const fade = window.setTimeout(() => setLeaving(true), durationMs);
    const done = window.setTimeout(onDone, durationMs + 300);
    return () => {
      window.clearTimeout(fade);
      window.clearTimeout(done);
    };
    // 只在掛上時計時一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div class={`td-review-denied${leaving ? ' is-leaving' : ''}`} role="status">
      {text}
    </div>
  );
}

/** A `_buildTeamMemberSvgIcon('match')`。 */
function renderMatchSvgIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 4h12l-2 7 2 9H6l2-9-2-7Z"></path>
      <path d="M9 4c0 2 1.5 4 3 4s3-2 3-4"></path>
      <path d="M10 14h4"></path>
    </svg>
  );
}

/** A `_buildTeamMemberSvgIcon('trash')`。 */
function renderTrashSvgIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M3 6h18"></path>
      <path d="M8 6V4h8v2"></path>
      <path d="M19 6l-1 14H6L5 6"></path>
      <path d="M10 11v5"></path>
      <path d="M14 11v5"></path>
    </svg>
  );
}

/** 小組標籤圖示（預覽 TAG_ICON）。 */
function renderTagSvgIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"></path>
      <circle cx="7.5" cy="7.5" r="1.5"></circle>
    </svg>
  );
}

/** 沒有背號時卡片右下角的淡球衣。 */
function renderShirtSvgIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M8 3 3.5 5.5 5 10l2-.8V21h10V9.2l2 .8 1.5-4.5L16 3c0 1.7-1.8 3-4 3S8 4.7 8 3Z"></path>
    </svg>
  );
}

/** 小組篩選「未分組」的值（小組 id 固定是 sg01～sg20，不會撞到）。 */
const UNGROUPED = '__none';

const SECTION_LABEL_KEY: Record<MemberRoleSectionKey, string> = {
  manager: 'clubs.role.captain',
  leader: 'clubs.role.leader',
  coach: 'clubs.role.coach',
  member: 'clubs.roster.member',
};

function renderNoteSvgIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
      <path d="M14 2v6h6"></path>
      <path d="M8 13h8"></path>
      <path d="M8 17h5"></path>
    </svg>
  );
}

export function LegacyTeamMembersCard({
  team,
  roster,
  viewer,
  onTeamChanged,
  onOpenProfile,
  onMemberRemoved,
  joinReview,
  reviewDenied,
  onCompMembers,
}: LegacyTeamMembersCardProps): JSX.Element {
  const t = useT();
  const [editMode, setEditMode] = useState(false);
  const [dialog, setDialog] = useState<MemberDialog | null>(null);
  const [busy, setBusy] = useState(false);
  // 剔除送出中的那一列：只讓該列垃圾桶轉圈（busy 與備註／賽事／升降共用，只負責停用）
  const [kickingUid, setKickingUid] = useState<string | null>(null);
  // 本人儲存時伺服器回重號（JERSEY_TAKEN）：背號欄仍是送出的值時顯示紅字。
  const [selfTaken, setSelfTaken] = useState<{ value: string; message: string } | null>(null);
  const alive = useRef(false);
  const actionLock = useRef(false);
  const contextVersion = useRef(0);
  const teamId = String(team.id ?? team._docId ?? '');
  const latestIdentity = useRef({ uid: viewer.uid, teamId });
  latestIdentity.current = { uid: viewer.uid, teamId };
  // 俱樂部小組：只有本隊成員、幹部、全站管理才讀（Rules 同一套）；讀不到就不畫小組標籤與入口。
  const subgroupDocId = subgroupTeamDocId(team);
  const canReadSg = canReadSubgroups(viewer, team);
  const canManageSg = canManageSubgroups(viewer, team);
  const canTagSg = canTagSubgroups(viewer, team);
  // 教練也能建邀請連結（站長 2026-12-03；後端 canManage 含教練）：只放行邀請入口，改名、新增、刪除仍限 canManageSg。
  const canInviteSg = canTagSg;
  const st = useSubgroupT(canReadSg);
  // 搜尋與排序（站長 12-08）：看得到名單的人都能用，字典跟小組同一包（按需載入），不看小組讀取權限。
  const qt = useSubgroupT(true);
  // 入隊審核文案（joinReview.*）與小組同一份按需字典；字典到之前不畫審核鈕與提示。
  const jt = useSubgroupT(!!joinReview || !!reviewDenied);
  const [groups, setGroups] = useState<TeamSubgroup[] | null>(null);
  // 成員賽事數據（俱樂部接賽事數據第三期）：登入者一頁讀一次 clubCompMembers，成員卡與放大卡共用，不另讀。
  // undefined＝讀取中、null＝讀不到（未登入或失敗：不顯示登錄場次與賽事數據區）。
  const compTeamDocId = clubCompTeamDocId(team);
  // 讀到的資料連同它屬於哪個俱樂部／登入者一起存：切換俱樂部後第一幀不會拿上一隊的資料查表（Flash 審 F5）。
  const compKey = `${compTeamDocId}|${viewer.uid ?? ''}`;
  const [compState, setCompState] = useState<{ key: string; members: ClubCompMembers | null } | null>(null);
  const compMembers: ClubCompMembers | null | undefined = compState && compState.key === compKey ? compState.members : undefined;
  // 教練只有邀請入口：沒有任何小組時沒東西可邀請，不顯示入口。
  const showSgEntry = canInviteSg && !!st && !!groups && (canManageSg || groups.length > 0);
  const showReviewBtn = !!joinReview && !!jt;
  // 所有已存在的小組文件代號（含解析失敗沒列進 groups 的），新增時挑空號要全部避開。
  const takenSgIds = useRef<Set<string>>(new Set());
  const [sgDialog, setSgDialog] = useState<SubgroupDialog | null>(null);
  const [sgAttempt, setSgAttempt] = useState(0);
  // 刪除小組確認框（標題＋說明＋紅色確認鈕）：開著時記著要刪哪一組與回覆的 resolve。
  const [sgDeleteAsk, setSgDeleteAsk] = useState<{ name: string; resolve: (ok: boolean) => void } | null>(null);
  const [sgDeletingId, setSgDeletingId] = useState<string | null>(null);
  // 放大卡（站長 12-06）：瀏覽模式點成員卡看完整內容；只記 uid，內容每次由名單現算。
  const [zoomUid, setZoomUid] = useState<string | null>(null);
  // 小組篩選（站長 12-06）：'all' 或小組 id；不持久化。
  const [groupFilter, setGroupFilter] = useState('all');
  // 排序與搜尋（站長 12-08）：不持久化，切換俱樂部或登入者時回預設。
  const [sortKey, setSortKey] = useState<MemberSortKey>('default');
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      contextVersion.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    contextVersion.current += 1;
    setDialog(null);
    setSgDialog(null);
    setZoomUid(null);
    setGroupFilter('all');
    setSortKey('default');
    setQuery('');
    setEditMode(false);
  }, [viewer.uid, teamId]);

  useEffect(() => {
    setGroups(null);
    takenSgIds.current = new Set();
    if (!canReadSg || !subgroupDocId) return undefined;
    let cancelled = false;
    loadTeamSubgroups(subgroupDocId).then(
      (snapshot) => {
        if (cancelled) return;
        takenSgIds.current = new Set(snapshot.takenIds);
        setGroups(snapshot.groups);
      },
      () => {
        // eslint-disable-next-line no-console
        console.error('[LegacyTeamMembersCard] subgroups load failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [subgroupDocId, viewer.uid, canReadSg, sgAttempt]);

  useEffect(() => {
    const key = compKey;
    if (!viewer.uid || !compTeamDocId) {
      setCompState({ key, members: null });
      return undefined;
    }
    let cancelled = false;
    loadClubCompMembers(compTeamDocId).then(
      (members) => {
        if (!cancelled) setCompState({ key, members });
      },
      () => {
        if (!cancelled) setCompState({ key, members: null });
        // eslint-disable-next-line no-console
        console.warn('[LegacyTeamMembersCard] comp stats load failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [compKey]);

  useEffect(() => {
    onCompMembers?.(compMembers ?? null);
  }, [compMembers, onCompMembers]);

  const canManage = canEnterMemberEditMode(viewer, team);
  const effectiveEditMode = editMode && canManage;
  // 站長 12-07：只有不允許重複背號時才算；空背號不算重複。
  const duplicateJerseyKeys = useMemo(() => {
    const keys = new Set<string>();
    if (team.allowDupJersey !== false) return keys;
    const counts = new Map<string, number>();
    for (const row of roster) {
      if (!row.isMember) continue;
      const key = normalizeClubJerseyKey(getMemberMatchData(team, row).jerseyNumber);
      if (!key) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, count] of counts) {
      if (count >= 2) keys.add(key);
    }
    return keys;
  }, [team, roster]);

  useLayoutEffect(() => {
    if (!canManage) setDialog(null);
  }, [canManage]);

  const showCourseSection = isTeamDetailSectionVisible(team, 'courses');
  // 站長 12-06 第五輪：拿掉角色篩選列，改成主席／經理／教練／成員四段卡片。
  // 小組篩選：選到的小組已被刪除時退回全部；沒有任何小組時不出下拉。
  // 站長 12-08：小組篩選多「未分組」（不屬於任何小組的成員），值為 '__none'。
  const filterGroup = groupFilter !== 'all' && groupFilter !== UNGROUPED && groups ? groups.find((g) => g.id === groupFilter) ?? null : null;
  const filterUngrouped = groupFilter === UNGROUPED && !!groups && groups.length > 0;
  const groupedUids = useMemo(() => new Set((groups ?? []).flatMap((g) => g.memberUids)), [groups]);
  const trimmedQuery = query.trim();
  const visibleRoster = useMemo(() => {
    let rows: readonly TeamRosterRow[] = roster;
    if (filterGroup) rows = rows.filter((row) => filterGroup.memberUids.includes(String(row.uid ?? '').trim()));
    else if (filterUngrouped) rows = rows.filter((row) => !groupedUids.has(String(row.uid ?? '').trim()));
    if (trimmedQuery) rows = rows.filter((row) => matchMemberQuery(team, row, trimmedQuery));
    return sortMemberRows(team, rows, sortKey);
  }, [roster, team, filterGroup, filterUngrouped, groupedUids, trimmedQuery, sortKey]);
  const anyCondition = !!filterGroup || filterUngrouped || trimmedQuery !== '' || sortKey !== 'default';
  const anyNarrowing = !!filterGroup || filterUngrouped || trimmedQuery !== '';
  // 自己置頂（站長 12-07）；選了排序也仍置頂（站長 12-08）。
  const sections = groupRosterByRoleSection(visibleRoster, String(viewer.uid ?? '').trim());
  const clearConditions = (): void => {
    setGroupFilter('all');
    setSortKey('default');
    setQuery('');
    // 按鈕清除後會消失：焦點移回搜尋框，鍵盤與讀屏不迷路（Opus 審 P3-4）。
    searchRef.current?.focus({ preventScroll: true });
  };

  const showPrivateNotes = canViewMemberNote(viewer, team);

  const showNoteForbidden = (): void => {
    toast.show({ message: '您沒有編輯成員的權限', tone: 'error' });
  };

  const toggleEditMode = (event: JSX.TargetedMouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    if (!canEnterMemberEditMode(viewer, team)) {
      showNoteForbidden();
      return;
    }
    if (actionLock.current) return;
    setDialog(null);
    setZoomUid(null);
    setEditMode((value) => !value);
  };

  const closeDialog = (): void => {
    if (!alive.current || actionLock.current) return;
    setDialog(null);
  };

  const openNote = (row: TeamRosterRow): void => {
    if (!canEditMemberNote(viewer, team)) {
      showNoteForbidden();
      return;
    }
    if (!effectiveEditMode || !row.user || actionLock.current) return;
    const initialNote = readTextValue(
      readTeamMemberData(team, row, ['memberActivityData']),
      ['notes', 'note', 'remark', 'activityNotes'],
    );
    setDialog({ kind: 'note', row, initialNote });
  };

  const showRoleUnavailable = (direction: MemberRoleTarget['direction']): void => {
    const actionText = direction === 'promote' ? '晉升' : '降級';
    toast.show({
      message: canChangeMemberRole(viewer, team)
        ? `此成員目前無法${actionText}`
        : '只有俱樂部主席可調整成員層級',
      tone: 'error',
    });
  };

  const openRole = (
    row: TeamRosterRow,
    direction: MemberRoleTarget['direction'],
  ): void => {
    const target = getMemberRoleChangeTargetForUser(viewer, team, row.user, direction);
    if (!target) {
      showRoleUnavailable(direction);
      return;
    }
    if (!effectiveEditMode || !row.isMember || !row.user || actionLock.current) return;
    setDialog({ kind: 'role', row, target });
  };

  const openMatch = (row: TeamRosterRow): void => {
    if (!canEditMemberMatchData(viewer, team)) {
      showNoteForbidden();
      return;
    }
    if (!effectiveEditMode || !row.user || actionLock.current) return;
    const current = getMemberMatchData(team, row);
    setDialog({
      kind: 'match',
      row,
      initial: { jerseyNumber: current.jerseyNumber, position: current.position, notes: current.notes },
    });
  };

  const saveMatch = async (value: TeamMemberMatchValue): Promise<void> => {
    if (!alive.current || actionLock.current || dialog?.kind !== 'match') return;
    if (!canEditMemberMatchData(viewer, team)) {
      showNoteForbidden();
      return;
    }
    const { row } = dialog;
    if (!row.user) return;
    const version = contextVersion.current;
    const isCurrent = (): boolean =>
      alive.current
      && contextVersion.current === version
      && latestIdentity.current.uid === viewer.uid
      && latestIdentity.current.teamId === teamId;

    actionLock.current = true;
    setBusy(true);
    try {
      const result = await saveMemberMatchData({
        team,
        viewer,
        memberKey: row.uid,
        jerseyNumber: value.jerseyNumber,
        position: value.position,
        notes: value.notes,
        memberName: getMemberDisplayName(row),
      });
      if (!isCurrent()) return;
      if (result.ok) {
        setDialog(null);
        toast.show({ message: '賽事數據已更新', tone: 'success' });
        await refreshTeam();
      } else {
        toast.show({
          message: result.reason === 'forbidden' ? '您沒有編輯成員的權限' : '更新失敗，請稍後再試',
          tone: 'error',
        });
      }
    } catch {
      // eslint-disable-next-line no-console
      console.error('[LegacyTeamMembersCard] match data update failed');
      if (isCurrent()) toast.show({ message: '更新失敗，請稍後再試', tone: 'error' });
    } finally {
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  /** 本人那一列（非編輯模式）：在隊、有 users 文件、uid 等於登入者。 */
  const isSelfRow = (row: TeamRosterRow): boolean => {
    const uid = String(row.uid ?? '').trim();
    return uid !== '' && uid === viewer.uid && row.isMember && Boolean(row.user);
  };

  /** 背號重號檢查（背號有改才查）；排除被編輯者本人的所有 memberMatchData 鍵。 */
  const jerseyConflictText = (row: TeamRosterRow, initialJersey: string, raw: string): string | null => {
    const exclude = [...getTeamMemberDataKeys(row), String(row.uid ?? '')];
    // 只比對現任成員（名單上每一列，含幹部）；已離隊成員留在 memberMatchData 的舊背號不算（站長 12-06）。
    const currentKeys = new Set(roster.flatMap((r) => getTeamMemberDataKeys(r)));
    const taken = findClubJerseyConflict(team, raw, initialJersey, exclude, currentKeys);
    return taken === null ? null : jerseyTakenMessage(taken);
  };

  const openSelfMatch = (row: TeamRosterRow): void => {
    if (effectiveEditMode || !isSelfRow(row) || actionLock.current) return;
    const current = getMemberMatchData(team, row);
    setSelfTaken(null);
    setDialog({
      kind: 'selfMatch',
      row,
      initial: { jerseyNumber: current.jerseyNumber, position: current.position, notes: '' },
    });
  };

  const saveSelfMatch = async (value: TeamMemberMatchValue): Promise<void> => {
    if (!alive.current || actionLock.current || dialog?.kind !== 'selfMatch') return;
    const { row } = dialog;
    if (!isSelfRow(row)) return;
    const version = contextVersion.current;
    const isCurrent = (): boolean =>
      alive.current
      && contextVersion.current === version
      && latestIdentity.current.uid === viewer.uid
      && latestIdentity.current.teamId === teamId;

    actionLock.current = true;
    setBusy(true);
    try {
      const result = await saveMyTeamMatchData({ team, jerseyNumber: value.jerseyNumber, position: value.position });
      if (!isCurrent()) return;
      if (result.ok) {
        setDialog(null);
        toast.show({ message: '賽事數據已更新', tone: 'success' });
        await refreshTeam();
      } else {
        toast.show({ message: '更新失敗，請稍後再試', tone: 'error' });
      }
    } catch (error: unknown) {
      if (!isCurrent()) return;
      if (isJerseyTakenError(error)) {
        setSelfTaken({ value: value.jerseyNumber, message: jerseyTakenMessage(normalizeClubJerseyKey(value.jerseyNumber)) });
      } else {
        // eslint-disable-next-line no-console
        console.error('[LegacyTeamMembersCard] self match data update failed');
        toast.show({ message: '更新失敗，請稍後再試', tone: 'error' });
      }
    } finally {
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  /** K4：按鈕與 handler 共用 canKickMember（只對一般隊員；幹部先降職）。 */
  const kickRow = async (row: TeamRosterRow): Promise<void> => {
    if (!effectiveEditMode || actionLock.current) return;
    if (!canKickMember(viewer, team, row.uid)) {
      toast.show({
        message: policyCanManageMembers(viewer, team) ? '僅可移除一般成員' : '您沒有移除成員的權限',
        tone: 'error',
      });
      return;
    }
    const memberName = getMemberDisplayName(row).trim() || '成員';
    actionLock.current = true;
    const version = contextVersion.current;
    const isCurrent = (): boolean =>
      alive.current
      && contextVersion.current === version
      && latestIdentity.current.uid === viewer.uid
      && latestIdentity.current.teamId === teamId;
    try {
      if (!(await appConfirm(`確定要剔除「${memberName}」？`))) return;
      if (!isCurrent()) return;
      setBusy(true);
      setKickingUid(row.uid);
      const result = await kickTeamMember({ team, viewer, targetUid: row.uid });
      if (!isCurrent()) return;
      if (!result.ok) {
        toast.show({
          message: result.reason === 'forbidden' ? '您沒有移除成員的權限' : '僅可移除一般成員',
          tone: 'error',
        });
        return;
      }
      toast.show({ message: `已移除成員「${memberName}」`, tone: 'success' });
      onMemberRemoved?.(row.uid);
      await refreshTeam();
    } catch (error: unknown) {
      // eslint-disable-next-line no-console
      console.error('[LegacyTeamMembersCard] remove member failed');
      if (isCurrent()) toast.show({ message: getKickErrorMessage(error), tone: 'error' });
    } finally {
      actionLock.current = false;
      if (alive.current) {
        setKickingUid(null);
        setBusy(false);
      }
    }
  };

  const refreshTeam = async (): Promise<void> => {
    try {
      await onTeamChanged();
    } catch {
      // eslint-disable-next-line no-console
      console.error('[LegacyTeamMembersCard] team refresh failed');
    }
  };

  const saveNote = async (notes: string): Promise<void> => {
    if (!alive.current || actionLock.current || dialog?.kind !== 'note') return;
    if (!canEditMemberNote(viewer, team)) {
      showNoteForbidden();
      return;
    }
    const { row } = dialog;
    if (!row.user) return;

    const activityData = team.memberActivityData;
    const rawRecord = isRecord(activityData) ? activityData[row.uid] : null;
    const existingRecord = isRecord(rawRecord) ? rawRecord : null;
    const version = contextVersion.current;
    const isCurrent = (): boolean =>
      alive.current
      && contextVersion.current === version
      && latestIdentity.current.uid === viewer.uid
      && latestIdentity.current.teamId === teamId;

    actionLock.current = true;
    setBusy(true);
    try {
      const result = await saveMemberActivityNote({
        team,
        viewer,
        memberKey: row.uid,
        notes,
        existingRecord,
      });
      if (!isCurrent()) return;
      if (result.ok) {
        setDialog(null);
        toast.show({ message: '活動備註已更新', tone: 'success' });
        await refreshTeam();
      } else {
        toast.show({
          message: result.reason === 'forbidden'
            ? '您沒有編輯成員的權限'
            : '更新失敗，請稍後再試',
          tone: 'error',
        });
      }
    } catch {
      // eslint-disable-next-line no-console
      console.error('[LegacyTeamMembersCard] activity note update failed');
      if (isCurrent()) {
        toast.show({ message: '更新失敗，請稍後再試', tone: 'error' });
      }
    } finally {
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const confirmRole = async (): Promise<void> => {
    if (!alive.current || actionLock.current || dialog?.kind !== 'role') return;
    const selectedTarget = dialog.target;
    const row = roster.find((candidate) => candidate.uid === dialog.row.uid);
    if (!row || !row.isMember || !row.user) {
      setDialog(null);
      toast.show({ message: '找不到成員資料', tone: 'error' });
      return;
    }

    const direction = selectedTarget.direction;
    const actionText = direction === 'promote' ? '晉升' : '降級';
    const current = getMemberRoleChangeTargetForUser(viewer, team, row.user, direction);
    if (!current || current.key !== selectedTarget.key) {
      setDialog(null);
      toast.show({
        message: current
          ? '此成員層級已是最新狀態'
          : `此成員目前無法${actionText}`,
        tone: 'error',
      });
      return;
    }
    const version = contextVersion.current;
    const isCurrent = (): boolean =>
      alive.current
      && contextVersion.current === version
      && latestIdentity.current.uid === viewer.uid
      && latestIdentity.current.teamId === teamId;

    actionLock.current = true;
    setBusy(true);
    try {
      const result = await changeMemberRole({
        team,
        viewer,
        targetUid: row.uid,
        targetUser: row.user,
        displayName: getMemberDisplayName(row),
        direction,
      });
      if (!isCurrent()) return;
      setDialog(null);
      if (result.ok) {
        const labels = getRoleChangeLabels(result.target);
        toast.show({
          message: `已${labels.actionText}為${labels.roleName}`,
          tone: 'success',
        });
        await refreshTeam();
      } else {
        toast.show({
          message: result.reason === 'forbidden'
            ? '只有俱樂部主席可調整成員層級'
            : `此成員目前無法${actionText}`,
          tone: 'error',
        });
      }
    } catch {
      // eslint-disable-next-line no-console
      console.error('[LegacyTeamMembersCard] member role update failed');
      if (isCurrent()) {
        setDialog(null);
        toast.show({ message: `${actionText}失敗，請稍後再試`, tone: 'error' });
      }
    } finally {
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  /* ── 俱樂部小組 ── */

  const rosterUids = new Set(roster.map((row) => String(row.uid ?? '').trim()).filter(Boolean));
  // 邀請連結分享文案的人名：發連結者自己在成員名單上的顯示名稱（沒有就退回不帶人名的文案）。
  const viewerRow = viewer.uid ? roster.find((row) => String(row.uid ?? '').trim() === viewer.uid) : undefined;
  const inviterNickname = viewerRow ? getMemberDisplayName(viewerRow).trim() : '';

  const closeSgDialog = (): void => {
    if (!alive.current || actionLock.current) return;
    setSgDialog(null);
  };

  /** 共用：上鎖、轉圈、身分或俱樂部換了就丟棄結果；失敗一律通用提示並重讀小組。 */
  const runSubgroupAction = async (action: (isCurrent: () => boolean) => Promise<void>): Promise<void> => {
    if (!alive.current || actionLock.current || !st) return;
    const version = contextVersion.current;
    const isCurrent = (): boolean =>
      alive.current
      && contextVersion.current === version
      && latestIdentity.current.uid === viewer.uid
      && latestIdentity.current.teamId === teamId;
    actionLock.current = true;
    setBusy(true);
    try {
      await action(isCurrent);
    } catch (error: unknown) {
      if (!isCurrent()) return;
      if (error instanceof SubgroupWriteError) {
        const key = error.code === 'full' ? 'subgroups.full' : error.code === 'member-full' ? 'subgroups.memberFull' : 'subgroups.invalidName';
        toast.show({ message: st(key), tone: 'error' });
        return;
      }
      // eslint-disable-next-line no-console
      console.error('[LegacyTeamMembersCard] subgroup write failed');
      toast.show({ message: st('subgroups.failed'), tone: 'error' });
      setSgAttempt((n) => n + 1);
    } finally {
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const isDuplicateName = (name: string, exceptId?: string): boolean =>
    (groups ?? []).some((g) => g.id !== exceptId && g.name === name);

  const addSubgroup = async (raw: string): Promise<boolean> => {
    if (!st || !groups || !canManageSubgroups(viewer, team) || !viewer.uid) return false;
    const name = normalizeSubgroupName(raw);
    if (!name) {
      toast.show({ message: st('subgroups.invalidName'), tone: 'error' });
      return false;
    }
    if (isDuplicateName(name)) {
      toast.show({ message: st('subgroups.duplicateName'), tone: 'error' });
      return false;
    }
    let added = false;
    const creatorUid = viewer.uid;
    await runSubgroupAction(async (isCurrent) => {
      const created = await createTeamSubgroup(
        subgroupDocId,
        name,
        [...takenSgIds.current, ...groups.map((g) => g.id)],
        creatorUid,
      );
      if (!isCurrent()) return;
      takenSgIds.current.add(created.id);
      setGroups((prev) => [...(prev ?? []), created].sort((a, b) => a.id.localeCompare(b.id)));
      added = true;
    });
    return added;
  };

  const saveRename = (raw: string): void => {
    if (!st || sgDialog?.kind !== 'rename' || !canManageSubgroups(viewer, team)) return;
    const { group } = sgDialog;
    const name = normalizeSubgroupName(raw);
    if (!name) {
      toast.show({ message: st('subgroups.invalidName'), tone: 'error' });
      return;
    }
    if (isDuplicateName(name, group.id)) {
      toast.show({ message: st('subgroups.duplicateName'), tone: 'error' });
      return;
    }
    void runSubgroupAction(async (isCurrent) => {
      const saved = await renameTeamSubgroup(subgroupDocId, group.id, name);
      if (!isCurrent()) return;
      setGroups((prev) => (prev ?? []).map((g) => (g.id === group.id ? { ...g, name: saved } : g)));
      setSgDialog({ kind: 'manage' });
      toast.show({ message: st('subgroups.saved'), tone: 'success' });
    });
  };

  const removeSubgroup = (group: TeamSubgroup): void => {
    if (!st || !canManageSubgroups(viewer, team)) return;
    void runSubgroupAction(async (isCurrent) => {
      const ok = await new Promise<boolean>((resolve) => setSgDeleteAsk({ name: group.name, resolve }));
      if (!ok || !isCurrent()) return;
      setSgDeletingId(group.id);
      try {
        await deleteTeamSubgroup(subgroupDocId, group.id);
      } finally {
        if (alive.current) setSgDeletingId(null);
      }
      if (!isCurrent()) return;
      takenSgIds.current.delete(group.id);
      setGroups((prev) => (prev ?? []).filter((g) => g.id !== group.id));
      toast.show({ message: st('subgroups.deleted', { name: group.name }), tone: 'success' });
    });
  };

  const openTag = (row: TeamRosterRow): void => {
    if (!effectiveEditMode || !groups || groups.length === 0 || actionLock.current) return;
    if (!canTagSubgroups(viewer, team)) {
      showNoteForbidden();
      return;
    }
    setSgDialog({ kind: 'tag', row });
  };

  const saveTags = (ids: ReadonlySet<string>): void => {
    if (!st || sgDialog?.kind !== 'tag' || !groups || !canTagSubgroups(viewer, team)) return;
    const uid = String(sgDialog.row.uid ?? '').trim();
    if (!uid) return;
    const current = groups;
    void runSubgroupAction(async (isCurrent) => {
      const next = await saveMemberSubgroups(subgroupDocId, uid, current, ids);
      if (!isCurrent()) return;
      setGroups(next);
      setSgDialog(null);
      toast.show({ message: st('subgroups.saved'), tone: 'success' });
    });
  };

  const renderRoleAction = (
    row: TeamRosterRow,
    target: MemberRoleTarget,
  ): JSX.Element => {
    const { actionText, roleName } = getRoleChangeLabels(target);
    const label = `${actionText}為${roleName}`;
    const promote = target.direction === 'promote';
    return (
      <span class={`td-member-role-action-cell td-member-${target.direction}-cell`}>
        <button
          class={`td-member-role-action-btn ${target.direction} td-mm-icon-btn`}
          type="button"
          title={label}
          aria-label={label}
          onClick={(event) => {
            event.stopPropagation();
            openRole(row, target.direction);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d={promote ? 'M12 19V5' : 'M12 5v14'}></path>
            <path d={promote ? 'M5 12l7-7 7 7' : 'M19 12l-7 7-7-7'}></path>
          </svg>
        </button>
      </span>
    );
  };

  /** 卡片與放大卡共用的顯示資料（只用名單與俱樂部文件已有的資料）。 */
  const buildCardView = (row: TeamRosterRow) => {
    const matchData = getMemberMatchData(team, row);
    const jersey = formatCardJersey(matchData.jerseyNumber);
    const position = formatCardPosition(matchData.position);
    const uid = String(row.uid ?? '').trim();
    const rowGroups = uid && groups ? groups.filter((g) => g.memberUids.includes(uid)) : [];
    // 舊「出賽 N 次」改為站內賽事「登錄 N 場」（計畫書 §5.3）：舊欄位的次數不再顯示。
    const meta = buildMemberIntegratedMeta(team, row, {
      showCourseSection,
      showPrivateNotes,
      matchData: { ...matchData, count: null },
    });
    const statsKey = memberStatsKey(row);
    const compStats = compMembers && statsKey ? compMembers[statsKey] : undefined;
    const reg = typeof compStats?.reg === 'number' ? compStats.reg : 0;
    // 位置那一行：位置在前（粗體），登錄場次／課程／活動次數、繳費、加入日期接在後面，一行放不下就省略。
    const duplicateJersey = effectiveEditMode
      && duplicateJerseyKeys.has(normalizeClubJerseyKey(matchData.jerseyNumber));
    const lineItems = [
      ...(duplicateJersey
        ? [{ text: t('clubs.roster.jerseyDup'), className: 'td-mc-pos-name td-mc-dup' }]
        : []),
      ...(position ? [{ text: position, className: 'td-mc-pos-name' }] : []),
      ...(reg > 0 ? [{ text: t('clubs.compStats.regCount', { count: reg }), className: 'td-member-num td-member-match-count' }] : []),
      ...meta.primaryItems,
    ];
    return { uid, jersey, rowGroups, meta, lineItems };
  };

  const zoomView = ((): TeamMemberZoomView | null => {
    if (!zoomUid || effectiveEditMode) return null;
    const row = roster.find((candidate) => String(candidate.uid ?? '').trim() === zoomUid);
    if (!row) return null;
    const view = buildCardView(row);
    const sectionKey = getMemberRoleSectionKey(row);
    return {
      name: getMemberDisplayName(row),
      role: getMemberUserTagRole(row),
      sectionKey,
      sectionLabel: t(SECTION_LABEL_KEY[sectionKey]),
      jersey: view.jersey,
      lineItems: view.lineItems,
      groups: view.rowGroups.map((g) => ({ id: g.id, name: g.name })),
      notes: view.meta.noteItems,
    };
  })();
  // 六邊形與進球、紅黃牌是足球數據，其他運動（含沒填）的俱樂部不顯示（站長 12-23 選精簡）。
  // 放大卡賽事數據區：用頁面已讀的那一份；刻度甲的「隊上最高」取這份文件裡的成員（投影只收目前成員）。
  const zoomComp = (() => {
    if (!zoomView || !compMembers || !zoomUid || getSportKeySafe(team.sportTag) !== 'football') return null;
    const row = roster.find((candidate) => String(candidate.uid ?? '').trim() === zoomUid);
    if (!row) return null;
    const key = memberStatsKey(row);
    const stats = (key && compMembers[key]) || {};
    const axes = normalizeTeamCategory(team.type) === 'competitive' ? HEX_DEFAULT : HEX_NON_COMPETITIVE;
    return { stats, axes: buildHexAxes(stats, Object.values(compMembers), HEX_SCALE, axes) };
  })();

  const renderCard = (row: TeamRosterRow): JSX.Element => {
    const rowKey = getMemberRowKey(row);
    const { uid, jersey, rowGroups, meta, lineItems } = buildCardView(row);
    const displayName = getMemberDisplayName(row);
    const userRole = getMemberUserTagRole(row);
    const canEditNote = canEditMemberNote(viewer, team) && Boolean(row.user);
    const up = getMemberRoleChangeTargetForUser(viewer, team, row.user, 'promote');
    const down = getMemberRoleChangeTargetForUser(viewer, team, row.user, 'demote');
    const showUp = row.isMember && Boolean(row.user) && up !== null;
    const showDown = row.isMember && Boolean(row.user) && down !== null;
    const canEditMatch = canEditMemberMatchData(viewer, team) && Boolean(row.user);
    // K4：A 對經理／教練也顯示剔除鈕（前端多步寫入）；新站只對一般隊員顯示，幹部先降職（站長 11-02）。
    const showRemove = row.isMember && Boolean(row.user) && canKickMember(viewer, team, uid);
    const showTag = canTagSg && Boolean(st) && Boolean(groups?.length) && row.isMember && Boolean(uid);
    const showActions = effectiveEditMode
      && (showTag || canEditNote || canEditMatch || showRemove || showUp || showDown);
    const showSelfMatch = !effectiveEditMode && isSelfRow(row);

    return (
      <div
        key={rowKey || uid}
        class={`td-mc-card holo-host tone-${userRole}${uid !== '' && uid === viewer.uid ? ' is-self' : ''}`}
        data-member-key={rowKey}
        data-member-section={getMemberRoleSectionKey(row)}
      >
        {/* 站長 12-06：瀏覽模式點卡片開放大卡。整張卡底下鋪一顆按鈕（鍵盤 Enter／空白鍵可開）；
            名字膠囊與「設定背號」鈕疊在它上面，各自點擊不會開放大卡。管理模式不放，避免誤觸操作。 */}
        {!effectiveEditMode && uid && (
          <button
            type="button"
            class="td-mc-open"
            aria-label={t('clubs.roster.viewCard', { name: displayName })}
            onClick={() => {
              if (actionLock.current) return;
              setZoomUid(uid);
            }}
          ></button>
        )}
        <div class="td-mc-main">
          {/* 站長 12-06 第六輪：一行一張橫卡。第一列名字膠囊在左、自己那張的「設定背號」鈕在右上；
              第二列位置與統計＋小組；第三列備註。空列也留高度，卡高一致。 */}
          <span class={`td-mc-top${showSelfMatch ? ' has-self-action' : ''}`}>
            {uid ? (
              <span class={`td-mc-name${row.isMissingName ? ' missing-name' : ''}`}>
                <UserTag
                  uid={uid}
                  name={displayName}
                  role={userRole}
                  nameClass="td-member-name-text"
                  onOpenProfile={onOpenProfile}
                />
              </span>
            ) : (
              <span class={`td-mc-name td-mc-name-static${row.isMissingName ? ' missing-name' : ''}`}>
                {displayName}
              </span>
            )}
            {showSelfMatch && (
              <span class="td-member-action-cell td-mm-actions td-member-self-actions">
                <button
                  class="td-member-row-edit-btn td-mc-self-btn td-member-match-edit-btn"
                  type="button"
                  disabled={busy}
                  onClick={(event) => {
                    event.stopPropagation();
                    openSelfMatch(row);
                  }}
                >
                  {renderMatchSvgIcon()}
                  <span class="td-mc-self-btn-text">{t('clubs.roster.setJersey')}</span>
                </button>
              </span>
            )}
          </span>
          <span class="td-mc-meta">
            <span class={`td-mc-pos${lineItems.length > 0 ? '' : ' is-empty'}`}>
              {jersey && <span class="td-mm-sr-only">{`背號 ${jersey}`}</span>}
              {lineItems.map((item, idx) => (
                <span key={`${idx}-${item.className}`} class={`td-mc-pos-item ${item.className}`}>{item.text}</span>
              ))}
            </span>
            {rowGroups.length > 0 && (
              <span class="td-mc-grp">
                {rowGroups.map((g) => <span key={g.id} class="td-mc-grp-item">{g.name}</span>)}
              </span>
            )}
          </span>
          <span class="td-mc-note">
            {meta.noteItems.length > 0 && renderNoteSvgIcon()}
            {meta.noteItems.map((note, idx) => (
              <span key={`${idx}-${note.label}`} class="td-mc-note-item">
                {note.label && <span class="td-mc-note-label">{note.label}</span>}
                {note.text}
              </span>
            ))}
          </span>
          {/* 背號浮水印在內容區右下（完整在卡內、文字下層，第六輪放大）；管理模式操作鈕在內容區下方，不會蓋到。沒背號放淡球衣。 */}
          {jersey ? (
            <span class="td-mc-wm" aria-hidden="true">{jersey}</span>
          ) : (
            <span class="td-mc-wm is-shirt" aria-hidden="true">{renderShirtSvgIcon()}</span>
          )}
        </div>
        {showActions && (
          <div class="td-member-action-cell td-mm-actions td-member-manage-actions">
            {showTag && st && (
              <button
                class="td-member-row-edit-btn td-mm-icon-btn sg-tag-btn"
                type="button"
                title={st('subgroups.tagBtn')}
                aria-label={st('subgroups.tagBtn')}
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation();
                  openTag(row);
                }}
              >
                {renderTagSvgIcon()}
                <span class="td-mm-sr-only">{st('subgroups.tagBtn')}</span>
              </button>
            )}
            {canEditNote && (
              <button
                class="td-member-row-edit-btn td-mm-icon-btn td-member-note-edit-btn"
                type="button"
                title="編輯活動備註"
                aria-label="編輯活動備註"
                onClick={(event) => {
                  event.stopPropagation();
                  openNote(row);
                }}
              >
                {renderNoteSvgIcon()}
                <span class="td-mm-sr-only">編輯活動備註</span>
              </button>
            )}
            {canEditMatch && (
              <button
                class="td-member-row-edit-btn td-mm-icon-btn td-member-match-edit-btn"
                type="button"
                title="編輯賽事資料"
                aria-label="編輯賽事資料"
                onClick={(event) => {
                  event.stopPropagation();
                  openMatch(row);
                }}
              >
                {renderMatchSvgIcon()}
                <span class="td-mm-sr-only">編輯賽事資料</span>
              </button>
            )}
            {showRemove && (
              <span class="td-member-remove-cell">
                <button
                  class="td-member-remove-btn td-mm-icon-btn td-mm-danger"
                  type="button"
                  title="剔除成員"
                  aria-label="剔除成員"
                  disabled={busy}
                  aria-busy={kickingUid === row.uid ? 'true' : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    void kickRow(row);
                  }}
                >
                  {kickingUid === row.uid ? <BusySpinner tone="current" /> : renderTrashSvgIcon()}
                  <span class="td-mm-sr-only">剔除</span>
                </button>
              </span>
            )}
            {showUp && up && renderRoleAction(row, up)}
            {showDown && down && renderRoleAction(row, down)}
          </div>
        )}
        {/* 閃卡光澤（站長 12-09）：名單卡只放靜態光澤，不跟游標與手勢。 */}
        <HoloLayers />
      </div>
    );
  };

  return (
    <section
      class={`td-member-management-panel td-member-cards${effectiveEditMode ? ' is-editing' : ''}`}
      id="team-members-section"
    >
      {reviewDenied && jt && <TeamReviewDeniedNotice text={jt('joinReview.denied')} {...reviewDenied} />}
      <div class="td-member-panel-pad">
        {/* 站長 Q1（01c）：審核、小組、成員管理三顆都出現時，人數獨立一行、三顆排下一行。 */}
        <div id="team-members-toggle" class={`td-member-top${showReviewBtn && showSgEntry && canManage ? ' is-stacked' : ''}`}>
          <div class="td-member-head-copy">
            {/* 篩選小組時顯示「篩選後／全部」（短字串，360 寬不擠右側兩鈕）。 */}
            <div class="td-member-total">
              <b>{visibleRoster.length}</b>
              {anyNarrowing ? <span class="td-mc-total-of">{`／${roster.length}`}</span> : ' 位成員'}
            </div>
          </div>
          {(canManage || showSgEntry || showReviewBtn) && (
            <div class="sg-head-actions">
              {joinReview && jt && (
                <button
                  class="td-member-edit-btn td-member-review-btn"
                  type="button"
                  disabled={busy}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (actionLock.current) return;
                    joinReview.onOpen();
                  }}
                >
                  <span class="td-member-edit-icon">{renderReviewSvgIcon()}</span>
                  <span class="td-member-edit-text">{jt('joinReview.reviewBtn')}</span>
                  {formatReviewBadge(joinReview.count) && (
                    <span class="notif-badge td-review-badge" aria-label={jt('joinReview.badgeLabel', { count: joinReview.count })}>
                      {formatReviewBadge(joinReview.count)}
                    </span>
                  )}
                </button>
              )}
              {showSgEntry && (
                <button
                  class="td-member-edit-btn sg-head-btn"
                  type="button"
                  disabled={busy}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (actionLock.current) return;
                    setDialog(null);
                    setSgDialog({ kind: 'manage' });
                  }}
                >
                  <span class="td-member-edit-icon">{renderTagSvgIcon()}</span>
                  <span class="td-member-edit-text">{st('subgroups.editBtn')}</span>
                </button>
              )}
              {canManage && (
                <button
                  class={`td-member-edit-btn${effectiveEditMode ? ' is-active' : ''}`}
                  type="button"
                  aria-pressed={effectiveEditMode ? 'true' : 'false'}
                  onClick={toggleEditMode}
                >
                  <span class="td-member-edit-icon">
                    {effectiveEditMode ? (
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path d="M20 6 9 17l-5-5"></path>
                      </svg>
                    ) : renderEditSvgIcon()}
                  </span>
                  {/* 退修 r3：走按需字典（memberCard.*）。字典到之前先顯示中文（中文字典同字，畫面不閃）；
                      不放主字典是因為 zh-TW 主字典打包進首頁入口，會吃入口預算。 */}
                  <span class="td-member-edit-text">
                    {effectiveEditMode ? (st ? st('memberCard.doneBtn') : '完成') : (st ? st('memberCard.manageBtn') : '成員管理')}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {qt && roster.length > 0 && (
        <div class="td-mc-tools">
          <div class="td-mc-search-row">
          <label class="td-mc-search">
            <svg class="td-mc-search-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <circle cx="11" cy="11" r="6.5"></circle>
              <path d="m16 16 4.5 4.5"></path>
            </svg>
            <input
              ref={searchRef}
              type="search"
              class="td-mc-search-input"
              value={query}
              maxLength={30}
              enterKeyHint="search"
              autoComplete="off"
              placeholder={qt('subgroups.searchPlaceholder')}
              aria-label={qt('subgroups.searchLabel')}
              onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)}
            />
            {query !== '' && (
              <button type="button" class="td-mc-search-clear" aria-label={qt('subgroups.searchClear')} onClick={() => { setQuery(''); searchRef.current?.focus({ preventScroll: true }); }}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 7l10 10M17 7 7 17"></path></svg>
              </button>
            )}
          </label>
            {anyCondition && (
              <button type="button" class="td-mc-clear" onClick={clearConditions}>{qt('subgroups.clearAll')}</button>
            )}
          </div>
          <div class="td-mc-filter">
            {st && groups && groups.length > 0 && (
              <TeamMemberGroupFilter
                label={st('subgroups.filterLabel')}
                value={filterGroup ? filterGroup.id : filterUngrouped ? UNGROUPED : 'all'}
                active={!!filterGroup || filterUngrouped}
                options={[
                  { value: 'all', name: st('subgroups.filterAll'), count: roster.length },
                  { value: UNGROUPED, name: st('subgroups.filterNone'), count: roster.filter((row) => !groupedUids.has(String(row.uid ?? '').trim())).length },
                  ...groups.map((g) => ({
                    value: g.id,
                    name: g.name,
                    count: g.memberUids.filter((u) => rosterUids.has(u)).length,
                  })),
                ]}
                onChange={setGroupFilter}
              />
            )}
            <TeamMemberGroupFilter
              label={qt('subgroups.sortLabel')}
              icon="sort"
              value={sortKey}
              active={sortKey !== 'default'}
              options={MEMBER_SORT_KEYS.map((key) => ({ value: key, name: qt(`subgroups.sort.${key}`) }))}
              onChange={(value) => setSortKey(value as MemberSortKey)}
            />
          </div>
        </div>
      )}
      {sections.length > 0 ? (
        <div class="td-mc-body">
          {sections.map((section) => (
            <section key={section.key} class={`td-mc-sec is-${section.key}`}>
              <h4 class="td-mc-h">
                <i class={`td-mc-dot is-${section.key}`} aria-hidden="true"></i>
                {t(SECTION_LABEL_KEY[section.key])}
                <em>{section.rows.length}</em>
              </h4>
              <div class="td-mc-grid">{section.rows.map(renderCard)}</div>
            </section>
          ))}
        </div>
      ) : (
        anyNarrowing && qt ? (
          <div class="td-mc-noresult">
            <p>{qt('subgroups.noResult')}</p>
            <button type="button" class="td-mc-clear" onClick={clearConditions}>{qt('subgroups.clearAll')}</button>
          </div>
        ) : (
          <div class="td-member-empty">{lt('teamDetail.none', '無')}</div>
        )
      )}
      {zoomView && <TeamMemberZoomDialog view={zoomView} comp={zoomComp} onClose={() => setZoomUid(null)} />}
      {effectiveEditMode && dialog?.kind === 'note' && (
        <TeamMemberNoteDialog
          key={`note:${dialog.row.uid}`}
          memberName={getMemberDisplayName(dialog.row)}
          initialNote={dialog.initialNote}
          busy={busy}
          onSave={(notes) => { void saveNote(notes); }}
          onCancel={closeDialog}
        />
      )}
      {effectiveEditMode && dialog?.kind === 'match' && (
        <TeamMemberMatchDialog
          key={`match:${dialog.row.uid}`}
          memberName={getMemberDisplayName(dialog.row)}
          initial={dialog.initial}
          busy={busy}
          checkJersey={(raw) => jerseyConflictText(dialog.row, dialog.initial.jerseyNumber, raw)}
          onSave={(value) => { void saveMatch(value); }}
          onCancel={closeDialog}
        />
      )}
      {!effectiveEditMode && dialog?.kind === 'selfMatch' && (
        <TeamMemberMatchDialog
          key={`self-match:${dialog.row.uid}`}
          variant="self"
          memberName={getMemberDisplayName(dialog.row)}
          initial={dialog.initial}
          busy={busy}
          checkJersey={(raw) => (isSelfJerseyInputValid(raw)
            ? jerseyConflictText(dialog.row, dialog.initial.jerseyNumber, raw)
            : JERSEY_FORMAT_ERROR)}
          takenError={selfTaken}
          onSave={(value) => { void saveSelfMatch(value); }}
          onCancel={closeDialog}
        />
      )}
      {effectiveEditMode && dialog?.kind === 'role' && (
        <TeamRoleConfirmDialog
          key={`role:${dialog.row.uid}:${dialog.target.direction}`}
          memberName={getMemberDisplayName(dialog.row)}
          currentRole={getTeamRoleOfMember(team, dialog.row.uid)}
          target={dialog.target}
          busy={busy}
          onConfirm={() => { void confirmRole(); }}
          onCancel={closeDialog}
        />
      )}
      {st && groups && sgDialog?.kind === 'manage' && canInviteSg && (
        <TeamSubgroupManageSheet
          st={st}
          inviteOnly={!canManageSg}
          groups={groups}
          rosterUids={rosterUids}
          busy={busy}
          deletingId={sgDeletingId}
          onAdd={addSubgroup}
          onRename={(group) => {
            if (!actionLock.current) setSgDialog({ kind: 'rename', group });
          }}
          onInvites={(group) => {
            if (!actionLock.current) setSgDialog({ kind: 'invite', group });
          }}
          onDelete={removeSubgroup}
          onClose={closeSgDialog}
        />
      )}
      {st && sgDialog?.kind === 'invite' && canInviteSg && viewer.uid && (
        <TeamSubgroupInviteSheet
          key={`sg-invite:${sgDialog.group.id}`}
          st={st}
          teamDocId={subgroupDocId}
          group={sgDialog.group}
          team={team}
          viewerUid={viewer.uid}
          nickname={inviterNickname}
          onClose={() => setSgDialog({ kind: 'manage' })}
        />
      )}
      {st && sgDeleteAsk && (
        <TeamSubgroupDeleteConfirm
          st={st}
          name={sgDeleteAsk.name}
          onSettle={(ok) => {
            const { resolve } = sgDeleteAsk;
            setSgDeleteAsk(null);
            resolve(ok);
          }}
        />
      )}
      {st && sgDialog?.kind === 'rename' && canManageSg && (
        <TeamSubgroupRenameSheet
          key={`sg-rename:${sgDialog.group.id}`}
          st={st}
          group={sgDialog.group}
          busy={busy}
          onSave={saveRename}
          onCancel={() => {
            if (!actionLock.current) setSgDialog({ kind: 'manage' });
          }}
        />
      )}
      {st && groups && effectiveEditMode && sgDialog?.kind === 'tag' && canTagSg && (
        <TeamSubgroupTagSheet
          key={`sg-tag:${sgDialog.row.uid}`}
          st={st}
          memberName={getMemberDisplayName(sgDialog.row)}
          isSelf={String(sgDialog.row.uid ?? '').trim() === viewer.uid}
          groups={groups}
          initialIds={new Set(groups.filter((g) => g.memberUids.includes(String(sgDialog.row.uid ?? '').trim())).map((g) => g.id))}
          busy={busy}
          onSave={saveTags}
          onCancel={closeSgDialog}
        />
      )}
    </section>
  );
}
