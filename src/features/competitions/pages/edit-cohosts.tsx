// 編輯賽事頁的協辦人區（站長 12-03 下午第 3 項）。編輯頁本身已經過 canEditCompetition（未取消、未結束、未刪除中、下架只留管理員），
// 這裡只再判斷「主辦或管理員才能委託／移除，協辦本人看到退出」，與人員頁同一套 canManageCoHosts。
// 讀取：listStaff 1 次查詢（筆數＝這場的 staff 文件數；建賽主辦 1＋協辦≤5＋記分員），掛載時讀一次，委託／移除成功後重讀一次。
// 編輯頁換分頁會卸載這一區：父層傳 cache 時，回到這一頁沿用上次讀到的名單、不重讀（協辦人 1.5 批延後項；取代原本每次掛載都讀）。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { Button } from '@/ui/Button';
import { isCpAdmin } from '../access';
import { canManageCoHosts, coHostList, pickerExclude } from '../data/cohost';
import { compareStaffOrder, staffDisplayNames, viewerKind } from '../data/staff-assign';
import type { CompetitionDoc, StaffAssignment } from '../data/types';
import { isPrimaryHostView } from '../delete-access';
import type { CpInjectedEnv } from '../env';
import type { CompetitionsT } from '../i18n';
import { representativeClubs } from '../rep-clubs';
import { CoHostPanel, coHostPanelKey } from '../ui/cohost-panel';

/** 上次讀到的名單（記賽事代號，換賽事不沿用）。 */
export interface StaffCacheEntry { cid: string; rows: StaffAssignment[] }

export function EditCoHosts({ env, ct, cid, competition, staffRoles, cache }: {
  env: CpInjectedEnv;
  ct: CompetitionsT;
  cid: string;
  competition: CompetitionDoc;
  /** 自己在這場的 staff 角色（EditGate 已讀，+0）。 */
  staffRoles: readonly string[];
  /** 父層保存的名單（換分頁卸載後沿用）。 */
  cache?: { current: StaffCacheEntry | null };
}): JSX.Element | null {
  const { route } = useLocation();
  const uid = env.actor.uid;
  const [list, setList] = useState<StaffAssignment[] | null>(() => (cache?.current?.cid === cid ? cache.current.rows : null));
  // 讀取失敗另記，不能當成空名單（Opus 審 P2-1：否則畫面寫「還沒有協辦人」、上限照 0 算、排除清單只剩自己）
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    // 掛載時（tick 0）已有這場的名單就不重讀；委託／移除後、重試時 tick 變了照常讀
    if (tick === 0 && cache?.current?.cid === cid) return undefined;
    let alive = true;
    void (async () => {
      try {
        const rows = await env.repo.listStaff(cid);
        if (!alive) return;
        if (cache) cache.current = { cid, rows };
        setList(rows);
        setFailed(false);
      } catch {
        // 讀不到（含委託／移除後重讀失敗）：清掉舊名單、顯示讀取失敗與重試，編輯表單照常可用
        if (cache) cache.current = null;
        if (!alive) return;
        setList(null);
        setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [cid, env.repo, tick]);

  if (!uid) return null;
  if (failed) {
    return (
      <section class="cps-card cpco" aria-label={ct('cohostTitle')} data-cohost-load-failed="">
        <h2 class="cpco-h"><span>{ct('cohostTitle')}</span></h2>
        <p class="cps-warn" role="alert">{ct('loadFailed')}</p>
        <div class="cps-actions">
          <Button variant="secondary" onClick={() => { setFailed(false); setTick((n) => n + 1); }}>{ct('retry')}</Button>
        </div>
      </section>
    );
  }
  if (!list) return null;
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
        // 取代這筆紀錄：退出後已不能編輯，按返回不該回到編輯頁（Opus 審 P3-2）
        route(`/competitions/${cid}`, true);
      }}
    />
  );
}
