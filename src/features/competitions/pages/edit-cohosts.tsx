// 編輯賽事頁的協辦人區（站長 12-03 下午第 3 項）。編輯頁本身已經過 canEditCompetition（未取消、未結束、未刪除中、下架只留管理員），
// 這裡只再判斷「主辦或管理員才能委託／移除，協辦本人看到退出」，與人員頁同一套 canManageCoHosts。
// 讀取：listStaff 1 次查詢（筆數＝這場的 staff 文件數；建賽主辦 1＋協辦≤5＋記分員），掛載時讀一次，委託／移除成功後重讀一次。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { isCpAdmin } from '../access';
import { canManageCoHosts, coHostList, pickerExclude } from '../data/cohost';
import { compareStaffOrder, staffDisplayNames, viewerKind } from '../data/staff-assign';
import type { CompetitionDoc, StaffAssignment } from '../data/types';
import { isPrimaryHostView } from '../delete-access';
import type { CpInjectedEnv } from '../env';
import type { CompetitionsT } from '../i18n';
import { representativeClubs } from '../rep-clubs';
import { CoHostPanel, coHostPanelKey } from '../ui/cohost-panel';

export function EditCoHosts({ env, ct, cid, competition, staffRoles }: {
  env: CpInjectedEnv;
  ct: CompetitionsT;
  cid: string;
  competition: CompetitionDoc;
  /** 自己在這場的 staff 角色（EditGate 已讀，+0）。 */
  staffRoles: readonly string[];
}): JSX.Element | null {
  const { route } = useLocation();
  const uid = env.actor.uid;
  const [list, setList] = useState<StaffAssignment[] | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const rows = await env.repo.listStaff(cid);
        if (alive) setList(rows);
      } catch {
        // 讀不到名單就不畫協辦人區（編輯表單照常可用）；人員頁仍可管理
        if (alive) setList([]);
      }
    })();
    return () => { alive = false; };
  }, [cid, env.repo, tick]);

  if (!uid || !list) return null;
  const isAdmin = isCpAdmin(env.actor.role);
  const repClubIds = representativeClubs(env.actor).map((club) => club.id);
  const clubRep = competition.hostType === 'club' && isPrimaryHostView({
    hostType: competition.hostType, hostTeamId: competition.hostTeamId, staffRoles: [], repClubIds,
  });
  // 俱樂部賽事的主辦只認目前代表；staff 上的 host 在俱樂部賽事不算（同 hostAccess）
  const ownRoles = competition.hostType === 'club' ? staffRoles.filter((r) => r !== 'host') : staffRoles;
  const viewer = viewerKind(ownRoles, isAdmin, clubRep);
  const ordered = [...list].sort(compareStaffOrder);
  const names = staffDisplayNames(ordered, uid, {
    me: ct('staffMe'),
    member: ct('staffMember'),
    memberN: (n) => ct('staffMemberN', { n }),
  });
  const coHosts = coHostList(ordered, names, uid, ct('staffMember'));
  const manage = canManageCoHosts({ viewer, staffOpen: true, endedAt: competition.endedAt });
  const canLeave = list.some((s) => s.uid === uid && s.roles.includes('coHost'));
  if (!manage && !canLeave) return null;
  const reload = (): void => setTick((n) => n + 1);
  return (
    <CoHostPanel
      key={coHostPanelKey(cid, uid)}
      mode="staff"
      ct={ct}
      coHosts={coHosts}
      canManage={manage}
      canLeave={canLeave}
      excludeUids={pickerExclude(uid, list)}
      onAdd={(uids) => env.actions.addCoHosts({ cid, uids })}
      onAdded={reload}
      onRemove={async (target) => {
        await env.actions.removeStaff({ cid, uid: target, roles: ['coHost'] });
        reload();
      }}
      onLeave={async () => {
        await env.actions.leaveCoHost({ cid });
        route(`/competitions/${cid}`);
      }}
    />
  );
}
