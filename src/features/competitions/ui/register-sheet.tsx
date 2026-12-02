// 報隊彈窗（詳情頁「報隊」）。俱樂部小組第三段：選了俱樂部之後，該俱樂部有小組時可選「以俱樂部／以小組報名」。
// - 代表：俱樂部沒有小組（或讀不到）時畫面跟原本一樣，只有俱樂部下拉（兩個以上才出現）與組別。
// - 只是教練（不是代表）的俱樂部：不出現方式切換，只有小組下拉，只列本人在 memberUids 裡的小組（站長定案 E2）；
//   一個都沒有時整塊換成空狀態＋「到俱樂部頁加入小組」（顧問 §3.1196）。
// - 小組報名送 subgroupId＋subgroupGen，不送 teamName（第二段契約 §2.1）；隊名預覽照後端組法。
// 小組只在打開彈窗、選到該俱樂部時讀一次（≤20 份），存在這個彈窗裡；回 SUBGROUP_NOT_FOUND 時重讀。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { RadioGroup } from '@/ui/RadioGroup';
import { Select } from '@/ui/Select';
import type { CompetitionsT } from '../i18n';
import type { CpClub } from '../access';
import type { CpRegisterEntryInput } from '../data/cp-callables';
import type { DivisionDoc } from '../data/types';
import { previewSubgroupEntryName, registrableSubgroups, type EntryUnitsPort, type RegisterSubgroup } from '../data/entry-units';
import { buildRegisterInput } from '../payload';
import { CpError, CpGate, errorOf, reasonText } from './feedback';
import { AlertIcon, InfoIcon } from './shell';

type Mode = 'club' | 'group';

/** 兩行省略：cps-sub 行高 20px。 */
const CLAMP_2 = 'display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;max-height:40px';
type GroupLoad = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; groups: RegisterSubgroup[] };

export interface RegisterSheetProps {
  ct: CompetitionsT;
  cid: string;
  uid: string;
  divisions: readonly DivisionDoc[];
  /** 代表的俱樂部（文件路徑 id）。 */
  repClubs: readonly CpClub[];
  /** 只是教練、不是代表的俱樂部（已扣掉 repClubs）。 */
  coachClubs: readonly CpClub[];
  /** 省略＝不讀小組（測試與 harness 的舊行為）。 */
  units?: EntryUnitsPort;
  register: (input: CpRegisterEntryInput) => Promise<unknown>;
  onClose: () => void;
  /** 送出成功（彈窗由呼叫端關掉並重讀）。 */
  onDone: () => void;
}

/** 只有一個選項才自動帶入；兩個以上要自己選，避免手快報錯。 */
function soleId(rows: readonly { id: string }[]): string {
  return rows.length === 1 ? rows[0]?.id ?? '' : '';
}

export function RegisterSheet(props: RegisterSheetProps): JSX.Element {
  const { ct, divisions, repClubs, coachClubs, units, uid } = props;
  const clubs: CpClub[] = [...repClubs, ...coachClubs.filter((club) => !repClubs.some((rep) => rep.id === club.id))];
  const [teamPick, setTeamPick] = useState('');
  const [clubMissing, setClubMissing] = useState(false);
  const [dvId, setDvId] = useState(divisions[0]?.dvId ?? '');
  const [mode, setMode] = useState<Mode>('club');
  const [sgPick, setSgPick] = useState('');
  const [sgMissing, setSgMissing] = useState(false);
  const [loads, setLoads] = useState<Record<string, GroupLoad>>({});
  const [error, setError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  // 小組被刪、重讀後已沒有可報的小組：退回俱樂部模式並明講，讓使用者自己確認後再送（Opus 審 P2）。
  const [goneNotice, setGoneNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const { route } = useLocation();
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const multi = clubs.length > 1;
  const teamId = multi ? (clubs.some((club) => club.id === teamPick) ? teamPick : '') : soleId(clubs);
  const club = clubs.find((row) => row.id === teamId) ?? null;
  const coachOnly = !!club && !repClubs.some((rep) => rep.id === teamId);

  function loadGroups(id: string): void {
    if (!units || !id) return;
    setLoads((prev) => ({ ...prev, [id]: { state: 'loading' } }));
    units.subgroups(id).then(
      (groups) => { if (alive.current) setLoads((prev) => ({ ...prev, [id]: { state: 'ready', groups } })); },
      () => { if (alive.current) setLoads((prev) => ({ ...prev, [id]: { state: 'failed' } })); },
    );
  }

  useEffect(() => {
    if (teamId && !loads[teamId]) loadGroups(teamId);
    // loads 只用來判斷這個俱樂部讀過沒；不列入相依，避免重讀。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, units]);

  const load = teamId ? loads[teamId] : undefined;
  const options = load?.state === 'ready' ? registrableSubgroups(load.groups, uid, coachOnly) : [];
  // 代表：有可報的小組才出現方式切換；讀取中、讀不到、沒有小組都維持原畫面。
  // 已在小組模式時（例如 SUBGROUP_NOT_FOUND 後重讀中、或重讀失敗）維持小組模式、送出鈕停用，不會悄悄變成俱樂部報名（Opus 審 P2）。
  const pendingGroup = !!club && !coachOnly && mode === 'group' && load?.state !== 'ready';
  const repWithGroups = !!club && !coachOnly && options.length > 0;
  const groupMode = coachOnly || (mode === 'group' && (repWithGroups || pendingGroup));
  const sgId = groupMode
    ? (options.some((group) => group.id === sgPick) ? sgPick : soleId(options))
    : '';
  const subgroup = options.find((group) => group.id === sgId) ?? null;
  const coachBlocked = coachOnly && (load?.state !== 'ready' || options.length === 0);
  const coachFailed = coachOnly && load?.state === 'failed';
  // 只是教練、讀完了但自己不在任何小組：整塊換成空狀態（不畫空下拉、組別與隊名）。
  const coachEmpty = coachOnly && load?.state === 'ready' && options.length === 0;
  const entryName = !club || !(repWithGroups || coachOnly)
    ? ''
    : groupMode
      ? (subgroup ? previewSubgroupEntryName(club.name, subgroup.name) : '')
      : club.name;

  // 重讀回來已沒有可報的小組：明確切回俱樂部模式並提示，不自動送出。
  useEffect(() => {
    if (!club || coachOnly || mode !== 'group' || load?.state !== 'ready' || options.length > 0) return;
    setMode('club');
    setSgPick('');
    setError(null);
    setGoneNotice(true);
    // options 由 load 推出；只看 load 與 mode 的變化。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, mode, club?.id, coachOnly]);

  function pickTeam(next: string): void {
    setTeamPick(next);
    setClubMissing(false);
    setMode('club');
    setSgPick('');
    setSgMissing(false);
    setGoneNotice(false);
  }

  async function send(): Promise<void> {
    if (busy) return;
    if (multi && !teamId) {
      setClubMissing(true);
      return;
    }
    if (!teamId || !dvId) {
      setError({ reason: 'FIELD_REQUIRED' });
      return;
    }
    if (pendingGroup || coachBlocked) return;
    if (groupMode && !subgroup) {
      setSgMissing(true);
      return;
    }
    setBusy(true);
    setError(null);
    setGoneNotice(false);
    try {
      await props.register(buildRegisterInput({
        cid: props.cid,
        dvId,
        teamId,
        subgroup: groupMode && subgroup ? { id: subgroup.id, gen: subgroup.gen } : null,
      }));
      props.onDone();
    } catch (err) {
      const info = errorOf(err);
      if (!alive.current) return;
      if (info.reason === 'SUBGROUP_NOT_FOUND') {
        // 小組剛被刪掉或刪掉重建：重讀這個俱樂部的小組，請他重選。
        setSgPick('');
        loadGroups(teamId);
      }
      // 後端鏡像未建好時先判代表會回 NOT_CLUB_REP（第二輪模擬 C-04），前端已知是代表就顯示同步中。只限俱樂部報名。
      setError(!groupMode && info.reason === 'NOT_CLUB_REP' && repClubs.some((rep) => rep.id === teamId)
        ? { ...info, reason: 'CLUB_SYNC_PENDING' }
        : info);
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  let sgField: JSX.Element | null = null;
  if (club && groupMode && !coachEmpty && !coachFailed) {
    const loading = load?.state === 'loading' || !load;
    const failed = load?.state === 'failed';
    sgField = (
      <Select
        label={ct('subgroup')}
        value={failed || loading ? '' : sgId}
        loading={loading}
        disabled={loading || failed}
        onValueChange={(next) => { setSgPick(next); setSgMissing(false); }}
        error={failed ? ct('subgroupLoadFailed') : sgMissing ? reasonText(ct, 'FIELD_REQUIRED') : undefined}
        options={[
          { value: '', label: ct('pickSubgroup'), disabled: true },
          ...options.map((group) => ({ value: group.id, label: group.name })),
        ]}
      />
    );
  }

  return (
    <BottomSheet
      open
      class="d2-panel"
      title={ct('registerTeam')}
      onClose={props.onClose}
      footer={(
        <div class="cps-footer">
          <Button variant="secondary" onClick={props.onClose}>{ct('cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={coachBlocked || pendingGroup} onClick={() => { void send(); }}>{ct('submitRegister')}</Button>
        </div>
      )}
    >
      <div class="cps-sheet-body">
        {multi ? (
          <Select
            label={ct('club')}
            value={teamId}
            onValueChange={pickTeam}
            error={clubMissing ? reasonText(ct, 'FIELD_REQUIRED') : undefined}
            options={[
              { value: '', label: ct('pickClub'), disabled: true },
              ...clubs.map((row) => ({ value: row.id, label: row.name })),
            ]}
          />
        ) : null}
        {repWithGroups || pendingGroup ? (
          <RadioGroup
            label={ct('regMode')}
            value={mode}
            onValueChange={(next) => { setMode(next === 'group' ? 'group' : 'club'); setSgMissing(false); setGoneNotice(false); }}
            options={[
              { value: 'club', label: ct('regModeClub') },
              { value: 'group', label: ct('regModeGroup') },
            ]}
          />
        ) : null}
        {coachEmpty && club ? (
          <CpGate icon={<InfoIcon />} text={ct('coachNoSubgroup')} alert={false} load="coach-no-subgroup">
            <Button variant="secondary" onClick={() => { props.onClose(); route(`/teams/${encodeURIComponent(club.id)}`); }}>
              {ct('coachJoinSubgroup')}
            </Button>
          </CpGate>
        ) : null}
        {coachFailed ? (
          // 教練讀小組失敗：錯誤加重試，不畫停用的空下拉（Opus 審 P3-1）。
          <CpGate icon={<AlertIcon />} text={ct('subgroupLoadFailed')} load="coach-subgroup-failed">
            <Button variant="secondary" onClick={() => loadGroups(teamId)}>{ct('retry')}</Button>
          </CpGate>
        ) : null}
        {sgField}
        {coachEmpty || coachFailed ? null : (
          <RadioGroup
            label={ct('pickDivision')}
            value={dvId}
            onValueChange={setDvId}
            options={divisions.map((division) => ({ value: division.dvId, label: division.name }))}
          />
        )}
        {entryName ? (
          // 隊名預覽最多兩行，超過才省略（顧問 §3.1197）：-webkit-line-clamp＋標準 line-clamp，不支援時以 max-height 兩行截掉。行內樣式，賽事 CSS 0 B。
          <p class="cps-sub" data-cp-entry-name style={CLAMP_2}>{ct('entryNameLabel')}<b>{entryName}</b></p>
        ) : null}
        {goneNotice ? <p class="cps-note cps-warn" role="alert" data-cp-subgroup-gone>{ct('subgroupGoneSwitch')}</p> : null}
        {error ? <CpError reason={error.reason} params={error.params} /> : null}
      </div>
    </BottomSheet>
  );
}
