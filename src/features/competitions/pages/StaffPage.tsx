// 人員清單。主辦或共同主辦指派記分角色、邀請記分員（K11）。平面卡片，沿用 v4 清單。
// 重設計第 3 批：頁名同入口「指派工作人員」；順序 工作人員清單（卡標題）→［指派｜邀請］→ 尚未使用的邀請 → 協辦人卡。
// 尚未使用的邀請：listInvites（status open、limit 30），只在確認是主辦／共同主辦後才讀。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { PageSpinner } from '@/ui/PageSpinner';
import { hostEditsOpen, isCpAdmin } from '../access';
import { liveCpActions } from '../actions';
import {
  canRemoveStaffRow,
  compareStaffOrder,
  hasScoreRole,
  rowRole,
  staffDisplayNames,
  viewerKind,
  withRepSelf,
  type StaffViewerKind,
} from '../data/staff-assign';
import { resolveHostAccess } from '../data/host-access';
import { recallCompName, rememberCompName } from '../data/comp-name-hint';
import type { CompetitionDoc, InviteDoc, StaffAssignment, StaffAssignmentRole } from '../data/types';
import { formatTaipeiShort } from '../format';
import type { CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { ctOrKey, useCompetitionsT, type CompetitionsT } from '../i18n';
import { LiveBoundary } from '../live';
import { CoHostPanel, coHostPanelKey } from '../ui/cohost-panel';
import { canManageCoHosts, coHostList, pickerExclude } from '../data/cohost';
import { OpenInviteList, StaffDeniedScreen, StaffListScreen, type OpenInviteRow, type StaffListRow } from '../step4b/staff';
import { copyInviteText, inviteRoleText } from './StaffInvitePage';
import { buildInviteUrl } from '../data/invite-link';
import { forgetInviteCode, rememberInviteCode, savedInviteCodes } from '../data/invite-code-store';
import { toast } from '@/ui/Toast';
import { errorOf, reasonText } from '../ui/feedback';
import { CpI18nPending } from '../ui/shell';

function roleText(ct: CompetitionsT, role: StaffAssignmentRole): string {
  if (role === 'host') return ct('host');
  if (role === 'coHost') return ct('roleCoHost');
  if (role === 'scorer') return ct('roleScorer');
  return ct('roleReferee');
}

function toRows(
  ct: CompetitionsT,
  list: readonly StaffAssignment[],
  selfUid: string,
  viewer: StaffViewerKind,
): StaffListRow[] {
  const ordered = [...list].sort(compareStaffOrder);
  const names = staffDisplayNames(ordered, selfUid, {
    me: ct('staffMe'),
    member: ct('staffMember'),
    memberN: (n) => ct('staffMemberN', { n }),
  });
  const rows: StaffListRow[] = [];
  for (const item of ordered) {
    // 協辦人只列在上方協辦人區（站長 12-03）：只有協辦身分的人不進下方清單；兼記分員／裁判的只顯示記分角色，不再掛協辦人標籤。
    // 移除鈕仍用原本的 roles 判斷（後端 assertMayTouchStaff 看的是完整角色）。
    const shown = item.roles.includes('host') ? item.roles : item.roles.filter((r) => r !== 'coHost');
    const role = rowRole(shown);
    if (!role) continue;
    rows.push({
      id: item.uid,
      name: names.get(item.uid) ?? ct('staffMember'),
      role,
      roleLabel: roleText(ct, role),
      // 主辦／共同主辦本人也有記分角色：多顯示記分角色標籤，到期跟著它（顧問 11-20 測試賽 D）。
      ...(role === 'host' || role === 'coHost'
        ? (() => {
          const extra = (['scorer', 'referee'] as const)
            .filter((r) => item.roles.includes(r))
            .map((r) => ({ role: r, label: roleText(ct, r) }));
          return extra.length ? { extraRoles: extra } : {};
        })()
        : {}),
      countLabel: ct('assignedCount', { n: item.matchIds.length }),
      removable: canRemoveStaffRow(viewer, item.roles, item.uid === selfUid),
      // 只有記分角色才有到期；null＝不過期，不顯示。
      ...(hasScoreRole(item.roles) && item.expiresAt != null
        ? { expiresLabel: ct('staffExpires', { date: formatTaipeiShort(item.expiresAt) }) }
        : {}),
    });
  }
  return rows;
}

function inviteRows(ct: CompetitionsT, list: readonly InviteDoc[], saved: ReadonlyMap<string, string>): OpenInviteRow[] {
  return list.filter((row) => row.status === 'open').map((row) => ({
    id: row.id,
    saved: saved.has(row.id),
    roleLabel: inviteRoleText(ct, row.roles),
    countLabel: ct('assignedCount', { n: row.matchIds.length }),
    expiresLabel: row.expiresAt == null ? '' : ct('inviteExpires', { date: formatTaipeiShort(row.expiresAt) }),
  }));
}

type ConfirmTarget = { kind: 'staff' | 'invite' | 'rotate'; id: string };

function StaffView({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  // 返回：前面有頁就退回上一頁，直開（起點）才取代成賽事頁（取代 route(賽事頁) 多推一筆）。
  const back = useGoBack(`/competitions/${cid}`);
  const [phase, setPhase] = useState<'loading' | 'denied' | 'ready' | 'error'>('loading');
  const [list, setList] = useState<StaffAssignment[]>([]);
  const [viewer, setViewer] = useState<StaffViewerKind | null>(null);
  const [invites, setInvites] = useState<InviteDoc[]>([]);
  // 邀請讀取失敗不當成「沒有邀請」（Opus 審 P3-3）。
  const [invitesFailed, setInvitesFailed] = useState(false);
  // 本機記得代碼的邀請（ivId → 代碼）。只在這支裝置；換裝置或被清掉的列出「換新連結」。
  const [savedCodes, setSavedCodes] = useState<ReadonlyMap<string, string>>(new Map());
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  // 俱樂部目前代表：自己那一列顯示主辦（後端沒有代表的主辦 staff 文件）。
  const [clubRep, setClubRep] = useState(false);
  // 賽事主文件：判斷結束、下架、取消（後端 staff-host.ts openHost）。讀不到就是 null，按鈕照舊交給伺服器判斷。
  const [comp, setComp] = useState<CompetitionDoc | null>(null);
  // 頁首賽事名小字：代表那條路已讀到賽事就用它，否則用報隊管理、排賽程記下的名稱（不為名稱多讀）。
  const [compName, setCompName] = useState<string | undefined>(() => recallCompName(cid));
  const repKey = env.actor.repClubs.map((club) => club.id).join('\n');
  const repPending = env.actor.repClubsPending === true;

  useEffect(() => {
    // 代表清單還在讀：空清單不代表不是代表，先等（不發讀取）。
    if (env.actor.authPending || repPending) return undefined;
    let alive = true;
    setPhase('loading');
    void (async () => {
      const uid = env.actor.uid;
      if (!uid) {
        if (alive) setPhase('denied');
        return;
      }
      const staff = await env.repo.getStaff(cid, uid);
      if (!alive) return;
      const access = await resolveHostAccess({
        repo: env.repo,
        cid,
        staffRoles: staff?.roles ?? [],
        repClubIds: env.actor.repClubs.map((club) => club.id),
        isAdmin: isCpAdmin(env.actor.role),
      });
      if (!alive) return;
      if (!access.allowed) {
        setPhase('denied');
        return;
      }
      // 代表判斷已讀過賽事就沿用；主辦、管理員另讀一次（+1 讀，與名單並行），用來收起結束後一定失敗的按鈕（#11）。
      const [next, open, loadedComp] = await Promise.all([
        env.repo.listStaff(cid),
        env.repo.listInvites(cid).then((rows) => ({ ok: true as const, rows }), () => ({ ok: false as const, rows: [] as InviteDoc[] })),
        access.competition ? Promise.resolve(access.competition) : env.repo.getCompetition(cid).catch(() => null),
      ]);
      if (!alive) return;
      setComp(loadedComp);
      setList(next);
      setInvites(open.rows);
      setInvitesFailed(!open.ok);
      // 讀取失敗時不清本機（清單是空的，不能當成全部用掉）。
      if (open.ok) {
        const codes = await savedInviteCodes(cid, open.rows, env.now ?? Date.now());
        if (!alive) return;
        setSavedCodes(codes);
      }
      setClubRep(access.clubRep);
      if (access.competition) rememberCompName(cid, access.competition.name);
      setCompName(access.competition?.name ?? recallCompName(cid));
      setViewer(viewerKind(staff?.roles ?? [], isCpAdmin(env.actor.role), access.clubRep));
      setPhase('ready');
    })().catch(() => {
      if (alive) setPhase('error');
    });
    return () => {
      alive = false;
    };
    // repKey 代表 env.actor.repClubs 的內容。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.actor.authPending, env.actor.role, env.actor.uid, env.repo, repKey, repPending]);

  async function reload(): Promise<void> {
    const next = await env.repo.listStaff(cid);
    setList(next);
  }

  async function retryInvites(): Promise<void> {
    try {
      const rows = await env.repo.listInvites(cid);
      setInvites(rows);
      setInvitesFailed(false);
      setSavedCodes(await savedInviteCodes(cid, rows, env.now ?? Date.now()));
    } catch {
      setInvitesFailed(true);
    }
  }

  async function confirmRemove(): Promise<void> {
    if (!confirmTarget || busy) return;
    setBusy(true);
    setRemoveError(null);
    try {
      if (confirmTarget.kind === 'invite') {
        const revoke = env.actions.revokeInvite;
        await revoke({ cid, ivId: confirmTarget.id });
        // 撤銷成功只從畫面拿掉，不重讀（+0 讀）。
        const gone = confirmTarget.id;
        forgetInviteCode(cid, gone);
        setInvites((prev) => prev.filter((row) => row.id !== gone));
        setConfirmTarget(null);
        return;
      }
      if (confirmTarget.kind === 'rotate') {
        const ivId = confirmTarget.id;
        const res = await env.actions.rotateInvite({ cid, ivId });
        // 新代碼記在這支裝置，這一列改出「複製連結」。不重讀（+0 讀）；文件上的 codeHash 下次進頁才會是新的，所以先清掉畫面上的舊雜湊。
        rememberInviteCode(cid, ivId, res.code, res.expiresAt);
        setInvites((prev) => prev.map((row) => (row.id === ivId ? { ...row, codeHash: null } : row)));
        setSavedCodes((prev) => new Map(prev).set(ivId, res.code));
        setConfirmTarget(null);
        toast.show({ message: ct('inviteRotated'), tone: 'success' });
        return;
      }
      await env.actions.removeStaff({ cid, uid: confirmTarget.id });
      setConfirmTarget(null);
      await reload();
    } catch (err) {
      const info = errorOf(err);
      // 換新時邀請剛被接受、撤銷或已過期：這張已不能用，從畫面拿掉並清本機代碼（Opus 審 P3）。錯誤照樣顯示在確認框。
      if (confirmTarget.kind === 'rotate' && (info.reason === 'INVITE_NOT_OPEN' || info.reason === 'INVITE_EXPIRED' || info.reason === 'INVITE_NOT_FOUND')) {
        const gone = confirmTarget.id;
        forgetInviteCode(cid, gone);
        setInvites((prev) => prev.filter((row) => row.id !== gone));
      }
      setRemoveError(reasonText(ct, info.reason, info.params));
    } finally {
      setBusy(false);
    }
  }

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  if (env.actor.authPending || repPending || phase === 'loading') return <div class="cps-root"><PageSpinner /></div>;
  if (phase === 'error') {
    return (
      <StaffDeniedScreen title={ct('assignScorer')} message={ct('loadFailed')} backLabel={ct('backToCompetition')} onBack={back} failed />
    );
  }
  if (phase === 'denied' || !viewer || !env.actor.uid) {
    return (
      <StaffDeniedScreen
        title={ct('assignScorer')}
        message={ct('staffNoPermission')}
        backLabel={ct('backToCompetition')}
        onBack={back}
      />
    );
  }
  const uid = env.actor.uid;
  const isAdmin = isCpAdmin(env.actor.role);
  const now = env.now ?? Date.now();
  // 指派、移除、撤銷邀請走 openHost：下架（非管理員）、刪除中、取消、assertNotEnded（末場確認 3 天寬限、管理員不受限）。
  const staffOpen = comp == null || (
    !(comp.hidden && !isAdmin)
    && comp.deletingAt == null
    && comp.status !== 'cancelled'
    && hostEditsOpen(comp, isAdmin, now)
  );
  const ordered = [...(clubRep ? withRepSelf(list, uid) : list)].sort(compareStaffOrder);
  const names = staffDisplayNames(ordered, uid, { me: ct('staffMe'), member: ct('staffMember'), memberN: (n) => ct('staffMemberN', { n }) });
  const coHosts = coHostList(ordered, names, uid, ct('staffMember'));
  const manage = canManageCoHosts({ viewer, staffOpen, endedAt: comp?.endedAt ?? null });
  const selfCo = list.some((s) => s.uid === uid && s.roles.includes('coHost'));
  const canLeave = selfCo && comp?.deletingAt == null;
  // 產生邀請另外擋任何已結束（staff-host.ts createInvite：endedAt 有值一律 COMPETITION_ENDED，管理員也一樣）。
  const inviteOpen = staffOpen && (comp == null || comp.endedAt == null);
  const confirmCopy = confirmTarget?.kind === 'invite'
    ? { title: ct('inviteRevokeTitle'), body: ct('inviteRevokeBody'), confirmLabel: ct('inviteRevoke') }
    : confirmTarget?.kind === 'rotate'
      ? { title: ct('inviteRotateTitle'), body: ct('inviteRotateBody'), confirmLabel: ct('inviteRotate'), tone: 'primary' as const }
      : { title: ct('staffRemoveTitle'), body: ct('staffRemoveBody'), confirmLabel: ct('remove') };
  return (
    <StaffListScreen
      viewerRole={viewer}
      title={ct('assignScorer')}
      listTitle={ct('staffPeopleTitle')}
      flat
      context={compName}
      removeLabel={(name) => ct('removePlayer', { name })}
      rows={toRows(ct, clubRep ? withRepSelf(list, uid) : list, uid, viewer).map((row) => (staffOpen ? row : { ...row, removable: false }))}
      tail={(viewer === 'host' || selfCo) ? (
        <CoHostPanel key={coHostPanelKey(cid, uid)} mode="staff" ct={ct} coHosts={coHosts} canManage={manage} canLeave={canLeave}
          excludeUids={pickerExclude(uid, list)}
          onAdd={(uids) => env.actions.addCoHosts({ cid, uids })}
          onAdded={() => { void reload(); }}
          onRemove={async (target) => {
            const res = await env.actions.removeStaff({ cid, uid: target, roles: ['coHost'] }) as { revokedInviteIds?: unknown };
            // 伺服器回傳被撤銷的邀請 id：直接從畫面拿掉，不重讀邀請
            const gone = Array.isArray(res?.revokedInviteIds) ? res.revokedInviteIds.filter((x): x is string => typeof x === 'string') : [];
            if (gone.length) setInvites((prev) => prev.filter((row) => !gone.includes(row.id)));
            await reload();
          }}
          onLeave={async () => { await env.actions.leaveCoHost({ cid }); route(`/competitions/${cid}`, true); }}
        />
      ) : null}
      onBack={back}
      onAssign={staffOpen ? () => route(`/competitions/${cid}/staff/assign`) : undefined}
      onRemove={(id) => {
        setRemoveError(null);
        setConfirmTarget({ kind: 'staff', id });
      }}
      inviteLabel={ct('staffInviteAction')}
      onInvite={inviteOpen ? () => route(`/competitions/${cid}/staff/invite`) : undefined}
      confirmBusy={busy}
      confirm={confirmTarget ? {
        ...confirmCopy,
        cancelLabel: ct('cancel'),
        ...(removeError ? { error: removeError } : {}),
      } : null}
      onConfirm={() => { void confirmRemove(); }}
      onDismiss={() => {
        if (busy) return;
        setConfirmTarget(null);
        setRemoveError(null);
      }}
    >
      <OpenInviteList
        title={ct('inviteOpenList')}
        empty={ct('inviteNone')}
        rows={inviteRows(ct, invites, savedCodes)}
        revokeLabel={ct('inviteRevoke')}
        moreLabel={ct('more')}
        copyLabel={ct('inviteCopy')}
        rotateLabel={ct('inviteRotate')}
        // 賽事結束後邀請連結已不能用，不再出「複製連結」（staff-invite P3-2）。
        onCopy={inviteOpen ? (id) => {
          const code = savedCodes.get(id);
          if (!code) return;
          const origin = typeof window === 'undefined' ? '' : window.location.origin;
          void copyInviteText(buildInviteUrl(origin, cid, id, code)).then((ok) => {
            toast.show({ message: ok ? ct('inviteCopied') : ct('inviteCopyFailed'), tone: ok ? 'success' : 'error' });
          });
        } : undefined}
        onRotate={inviteOpen ? (id) => {
          setRemoveError(null);
          setConfirmTarget({ kind: 'rotate', id });
        } : undefined}
        failed={invitesFailed ? { message: ct('loadFailed'), retryLabel: ct('retry'), onRetry: () => { void retryInvites(); } } : null}
        onRevoke={staffOpen ? (id) => {
          setRemoveError(null);
          setConfirmTarget({ kind: 'invite', id });
        } : undefined}
      />
    </StaffListScreen>
  );
}

export default function StaffPage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  if (injected) return <StaffView env={injected} cid={cid} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <StaffView env={{ actor, repo, actions: liveCpActions, route: { cid } }} cid={cid} />}
    </LiveBoundary>
  );
}
