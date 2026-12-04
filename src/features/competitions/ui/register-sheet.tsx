// 報隊彈窗（詳情頁「報隊」）。俱樂部小組第三段：選了俱樂部之後，該俱樂部有小組時可選「以俱樂部／以小組報名」。
// - 代表：俱樂部沒有小組（或讀不到）時畫面跟原本一樣，只有俱樂部下拉（兩個以上才出現）與組別。
// - 只是教練（不是代表）的俱樂部：不出現方式切換，只有小組下拉，只列本人在 memberUids 裡的小組（站長定案 E2）；
//   一個都沒有時整塊換成空狀態＋「到俱樂部頁加入小組」（顧問 §3.1196）。
// - 小組報名送 subgroupId＋subgroupGen，不送 teamName（第二段契約 §2.1）；隊名預覽照後端組法。
// 小組只在打開彈窗、選到該俱樂部時讀一次（≤20 份），存在這個彈窗裡；回 SUBGROUP_NOT_FOUND 時重讀。
// FE2：俱樂部／小組報名的「報名成員」有三個選項：只報隊（預設，行為同改版前、不呼叫 bulkAddRoster）、
// 全隊／全組一鍵報名（標題附人數）、手動勾選；後兩者在報隊成功（拿到 enId）後同一次送出呼叫 bulkAddRoster。
// 報隊建好（有 enId）後，俱樂部／小組／組別鎖住不能再改，避免一鍵失敗後改選別隊、名單送進舊報隊；
// 這時關閉彈窗一律走 onDone，讓頁面重讀、看到新建的報隊。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { RadioGroup } from '@/ui/RadioGroup';
import { Select } from '@/ui/Select';
import type { CompetitionsT } from '../i18n';
import type { CpClub } from '../access';
import type {
  CpBulkAddRosterInput,
  CpBulkAddRosterResult,
  CpBulkSource,
  CpRegisterEntryInput,
} from '../data/cp-callables';
import type { DivisionDoc } from '../data/types';
import {
  previewSubgroupEntryName,
  registrableSubgroups,
  type EntryUnitsPort,
  type RegisterSubgroup,
} from '../data/entry-units';
import {
  bulkMembersOfGroup,
  bulkOverLimit,
  chunkUids,
  emptyBulkGroups,
  enIdOfRegister,
  groupBulkResult,
  mergeBulkGroups,
  type BulkGroups,
  type BulkMember,
} from '../data/bulk-roster';
import { buildRegisterInput } from '../payload';
import { CpError, CpGate, errorOf, reasonText } from './feedback';
import { dangerConfirm } from './danger-confirm';
import { AlertIcon, InfoIcon } from './shell';
import { BulkPickSheet } from './bulk-pick-sheet';
import { BulkResultView } from './bulk-result';

type Mode = 'club' | 'group';
type PickMode = 'none' | 'all' | 'manual';

/** 兩行省略：cps-sub 行高 20px。 */
const CLAMP_2 = 'display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;max-height:40px';
type GroupLoad = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; groups: RegisterSubgroup[] };
type MemberLoad = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; members: BulkMember[] };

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
  /** FE2：一鍵報名。缺這個就不出一鍵功能。 */
  bulkAdd?: (input: CpBulkAddRosterInput) => Promise<CpBulkAddRosterResult>;
  /** FE2：取消本次報名（MAIN_DB_UNAVAILABLE 時可撤回剛建立的報隊）。 */
  withdraw?: (input: { cid: string; enId: string }) => Promise<unknown>;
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
  // FE2 一鍵報名狀態
  const [memberLoads, setMemberLoads] = useState<Record<string, MemberLoad>>({});
  const [pickMode, setPickMode] = useState<PickMode>('none');
  const [picked, setPicked] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [enId, setEnId] = useState<string | null>(null);
  const [inRoster, setInRoster] = useState<Set<string>>(() => new Set());
  const [result, setResult] = useState<{ groups: BulkGroups; members: BulkMember[]; enId: string } | null>(null);
  const [overLimit, setOverLimit] = useState<{ count: number; max: number } | null>(null);
  // 手動勾選時後端回名額已滿：只提示減少人數，不叫人「改為手動勾選」。
  const [manualFull, setManualFull] = useState(false);
  const [blocked, setBlocked] = useState<'number' | 'unknown' | null>(null);
  const [dbError, setDbError] = useState(false);
  const lastBulkRef = useRef<{ uids: string[]; source: CpBulkSource } | null>(null);
  const { route } = useLocation();
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const multi = clubs.length > 1;
  const teamId = multi ? (clubs.some((club) => club.id === teamPick) ? teamPick : '') : soleId(clubs);
  const club = clubs.find((row) => row.id === teamId) ?? null;
  const coachOnly = !!club && !repClubs.some((rep) => rep.id === teamId);
  const bulkEnabled = !!units?.members && !!props.bulkAdd;
  const memberLoad = teamId ? memberLoads[teamId] : undefined;
  // 報隊已建立：俱樂部／小組／組別鎖住。
  const locked = enId !== null;

  function loadGroups(id: string): void {
    if (!units || !id) return;
    setLoads((prev) => ({ ...prev, [id]: { state: 'loading' } }));
    units.subgroups(id).then(
      (groups) => { if (alive.current) setLoads((prev) => ({ ...prev, [id]: { state: 'ready', groups } })); },
      () => { if (alive.current) setLoads((prev) => ({ ...prev, [id]: { state: 'failed' } })); },
    );
  }

  function loadMembers(id: string): void {
    if (!units?.members || !id) return;
    setMemberLoads((prev) => ({ ...prev, [id]: { state: 'loading' } }));
    units.members(id).then(
      (members) => {
        if (!alive.current) return;
        if (members === null) setMemberLoads((prev) => ({ ...prev, [id]: { state: 'failed' } }));
        else setMemberLoads((prev) => ({ ...prev, [id]: { state: 'ready', members } }));
      },
      () => { if (alive.current) setMemberLoads((prev) => ({ ...prev, [id]: { state: 'failed' } })); },
    );
  }

  useEffect(() => {
    if (teamId && !loads[teamId]) loadGroups(teamId);
    // loads 只用來判斷這個俱樂部讀過沒；不列入相依，避免重讀。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, units]);

  useEffect(() => {
    if (!bulkEnabled) return;
    if (teamId && !memberLoads[teamId]) loadMembers(teamId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, units, bulkEnabled]);

  // 成員名單讀取失敗：全隊與手動勾選用不了，退回「只報隊」，仍可送出（不讓這次改版讓原本能報的隊報不了）。
  useEffect(() => {
    if (memberLoad?.state !== 'failed' || pickMode === 'none') return;
    setPickMode('none');
    setPicked([]);
    setOverLimit(null);
    setManualFull(false);
    setPickerOpen(false);
  }, [memberLoad?.state, pickMode]);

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

  // 選中組別的 rosterMax（超額預檢用；沒有就當不限制）。
  const division = divisions.find((row) => row.dvId === dvId);
  const rosterMax = typeof division?.rosterMax === 'number' && division.rosterMax > 0
    ? division.rosterMax
    : Number.POSITIVE_INFINITY;

  function candidatesOf(): BulkMember[] {
    if (memberLoad?.state !== 'ready') return [];
    if (groupMode) {
      if (!subgroup) return [];
      return bulkMembersOfGroup(memberLoad.members, subgroup.memberUids);
    }
    return memberLoad.members;
  }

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
    setPicked([]);
    setOverLimit(null);
    setManualFull(false);
  }

  function switchToManual(): void {
    setPickMode('manual');
    setPicked([]);
    setOverLimit(null);
    setManualFull(false);
    setPickerOpen(true);
  }

  function handleBulkError(info: { reason: string; params?: Record<string, unknown> }): void {
    if (info.reason === 'ROSTER_FULL' && lastBulkRef.current?.source === 'manual-pick') {
      setManualFull(true);
      return;
    }
    if (info.reason === 'ROSTER_FULL') {
      const requested = typeof info.params?.requested === 'number'
        ? info.params.requested
        : (lastBulkRef.current?.uids.length ?? 0);
      const max = typeof info.params?.max === 'number' ? info.params.max : 0;
      setOverLimit({ count: requested, max });
      return;
    }
    if (info.reason === 'NUMBER_EXHAUSTED') {
      setBlocked('number');
      return;
    }
    if (info.reason === 'UNKNOWN_ACTION') {
      setBlocked('unknown');
      return;
    }
    if (info.reason === 'MAIN_DB_UNAVAILABLE') {
      setDbError(true);
      setError(info);
      return;
    }
    setError(info);
  }

  async function sendBulk(id: string, uids: string[], source: CpBulkSource): Promise<void> {
    const members = candidatesOf();
    let groups = emptyBulkGroups();
    const batches = source === 'manual-pick' ? chunkUids(uids) : [uids];
    for (const batch of batches) {
      const res = await props.bulkAdd!({
        cid: props.cid,
        enId: id,
        uids: batch,
        source,
        privacyAck: true,
      });
      if (!alive.current) return;
      const partial = groupBulkResult(res);
      groups = batches.length === 1 ? partial : mergeBulkGroups(groups, partial);
    }
    setInRoster((prev) => {
      const next = new Set(prev);
      for (const u of groups.added) next.add(u);
      return next;
    });
    const hasSkip =
      groups.needsProxy.length > 0 ||
      groups.inOther.length > 0 ||
      groups.notMember.length > 0 ||
      groups.full.length > 0;
    if (!hasSkip) props.onDone();
    else setResult({ groups, members, enId: id });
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
    // 成員載入中／失敗：不送。
    if (bulkEnabled && club && pickMode !== 'none' && memberLoad?.state !== 'ready') return;

    let bulkUids: string[] = [];
    if (bulkEnabled && pickMode !== 'none') {
      const candidates = candidatesOf();
      if (pickMode === 'all') {
        bulkUids = candidates.map((member) => member.uid);
        if (bulkOverLimit(bulkUids.length, 0, rosterMax)) {
          setOverLimit({ count: bulkUids.length, max: rosterMax });
          return;
        }
      } else {
        bulkUids = picked.slice();
      }
    }

    setBusy(true);
    setError(null);
    setGoneNotice(false);
    setOverLimit(null);
    setManualFull(false);
    setBlocked(null);
    setDbError(false);

    let localEnId = enId;
    try {
      if (!localEnId) {
        const res = await props.register(buildRegisterInput({
          cid: props.cid,
          dvId,
          teamId,
          subgroup: groupMode && subgroup ? { id: subgroup.id, gen: subgroup.gen } : null,
        }));
        if (!alive.current) return;
        localEnId = enIdOfRegister(res);
        if (!localEnId) {
          props.onDone();
          return;
        }
        setEnId(localEnId);
      }

      if (bulkEnabled && pickMode !== 'none' && bulkUids.length > 0) {
        const source: CpBulkSource = pickMode === 'all'
          ? (groupMode ? 'bulk-group' : 'bulk-club')
          : 'manual-pick';
        lastBulkRef.current = { uids: bulkUids, source };
        await sendBulk(localEnId, bulkUids, source);
      } else {
        props.onDone();
      }
    } catch (err) {
      if (!alive.current) return;
      const info = errorOf(err);
      if (!localEnId) {
        if (info.reason === 'SUBGROUP_NOT_FOUND') {
          // 小組剛被刪掉或刪掉重建：重讀這個俱樂部的小組，請他重選。
          setSgPick('');
          loadGroups(teamId);
        }
        // 後端鏡像未建好時先判代表會回 NOT_CLUB_REP（第二輪模擬 C-04），前端已知是代表就顯示同步中。只限俱樂部報名。
        setError(!groupMode && info.reason === 'NOT_CLUB_REP' && repClubs.some((rep) => rep.id === teamId)
          ? { ...info, reason: 'CLUB_SYNC_PENDING' }
          : info);
      } else {
        // 報隊已建立、bulk 失敗：保留 enId，只顯示 bulk 錯誤。
        handleBulkError(info);
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  async function retryBulk(): Promise<void> {
    if (busy || !enId || !lastBulkRef.current) return;
    const { uids, source } = lastBulkRef.current;
    setBusy(true);
    setError(null);
    setManualFull(false);
    setDbError(false);
    try {
      await sendBulk(enId, uids, source);
    } catch (err) {
      if (!alive.current) return;
      handleBulkError(errorOf(err));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  async function cancelEntry(): Promise<void> {
    if (busy || !enId || !props.withdraw) return;
    const ok = await dangerConfirm(ct('bulkCancelAsk'), { okText: ct('bulkCancelEntry'), danger: true });
    if (!ok || busy || !alive.current) return;
    setBusy(true);
    try {
      await props.withdraw({ cid: props.cid, enId });
      if (!alive.current) return;
      props.onClose();
    } catch (err) {
      if (!alive.current) return;
      setError(errorOf(err));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  /** 有 enId 代表報隊已建好：關閉也要通知頁面重讀。 */
  function closeSheet(): void {
    if (enId) props.onDone();
    else props.onClose();
  }

  async function handlePickerSubmit(uids: string[]): Promise<void> {
    if (busy) return;
    if (enId) {
      const source: CpBulkSource = 'manual-pick';
      lastBulkRef.current = { uids, source };
      setBusy(true);
      setError(null);
      setBlocked(null);
      setDbError(false);
      setOverLimit(null);
      setManualFull(false);
      try {
        await sendBulk(enId, uids, source);
      } catch (err) {
        if (!alive.current) return;
        handleBulkError(errorOf(err));
      } finally {
        if (alive.current) {
          setBusy(false);
          setPickerOpen(false);
        }
      }
    } else {
      setPicked(uids);
      setPickerOpen(false);
    }
  }

  // 結果畫面接管 body 與 footer
  if (result) {
    return (
      <BottomSheet
        open
        class="d2-panel"
        title={ct('registerTeam')}
        onClose={closeSheet}
        footer={(
          <div class="cps-footer">
            <Button variant="primary" onClick={props.onDone}>{ct('bulkDone')}</Button>
          </div>
        )}
      >
        <div class="cps-sheet-body">
          <BulkResultView
            ct={ct}
            groups={result.groups}
            members={result.members}
            onGoProxy={() => { props.onClose(); route(`/competitions/${encodeURIComponent(props.cid)}/entries/${encodeURIComponent(result.enId)}/add`); }}
          />
        </div>
      </BottomSheet>
    );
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
        disabled={loading || failed || locked}
        onValueChange={(next) => { setSgPick(next); setSgMissing(false); setPicked([]); }}
        error={failed ? ct('subgroupLoadFailed') : sgMissing ? reasonText(ct, 'FIELD_REQUIRED') : undefined}
        options={[
          { value: '', label: ct('pickSubgroup'), disabled: true },
          ...options.map((group) => ({ value: group.id, label: group.name })),
        ]}
      />
    );
  }

  const memberBusy = bulkEnabled && !!club && pickMode !== 'none' && memberLoad?.state !== 'ready';
  const allCount = memberLoad?.state === 'ready' && (!groupMode || !!subgroup) ? candidatesOf().length : null;
  const allLabel = allCount === null
    ? (groupMode ? ct('bulkGroupAll') : ct('bulkClubAll'))
    : ct(groupMode ? 'bulkGroupAllN' : 'bulkClubAllN', { count: allCount });
  const submitDisabled = coachBlocked || pendingGroup || memberBusy || blocked !== null;
  const pickerMembers = candidatesOf();

  return (
    <>
      <BottomSheet
        open
        class="d2-panel"
        title={ct('registerTeam')}
        onClose={closeSheet}
        footer={(
          <div class="cps-footer">
            <Button variant="secondary" onClick={closeSheet}>{ct('cancel')}</Button>
            <Button variant="primary" loading={busy} disabled={submitDisabled} onClick={() => { void send(); }}>{ct('submitRegister')}</Button>
          </div>
        )}
      >
        <div class="cps-sheet-body">
          {multi ? (
            <Select
              label={ct('club')}
              value={teamId}
              disabled={locked}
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
              disabled={locked}
              onValueChange={(next) => {
                setMode(next === 'group' ? 'group' : 'club');
                setSgMissing(false);
                setGoneNotice(false);
                setPicked([]);
                setOverLimit(null);
              }}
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
              disabled={locked}
              onValueChange={setDvId}
              options={divisions.map((division) => ({ value: division.dvId, label: division.name }))}
            />
          )}

          {bulkEnabled && club ? (
            <>
              <RadioGroup
                label={ct('bulkMembersLabel')}
                value={pickMode}
                onValueChange={(next) => {
                  setPickMode(next === 'manual' ? 'manual' : next === 'all' ? 'all' : 'none');
                  setPicked([]);
                  setOverLimit(null);
                  setManualFull(false);
                  setPickerOpen(false);
                }}
                options={[
                  { value: 'none', label: ct('bulkModeNone') },
                  { value: 'all', label: allLabel, disabled: memberLoad?.state === 'failed' },
                  { value: 'manual', label: ct('bulkModeManual'), disabled: memberLoad?.state === 'failed' },
                ]}
              />
              {pickMode !== 'none' && (!memberLoad || memberLoad.state === 'loading') ? (
                <p class="cps-cap" role="status">…</p>
              ) : null}
              {memberLoad?.state === 'failed' ? (
                <>
                  <p class="cps-warn" role="alert">{ct('bulkMembersUnavailable')}</p>
                  <Button variant="secondary" onClick={() => loadMembers(teamId)}>{ct('bulkRetry')}</Button>
                </>
              ) : null}
              {pickMode === 'manual' ? (
                <div>
                  <Button variant="secondary" onClick={() => setPickerOpen(true)}>{ct('bulkManualTitle')}</Button>
                  {' '}
                  <span class="cps-cap">{ct('bulkPickedCount', { count: picked.length })}</span>
                </div>
              ) : null}
            </>
          ) : null}

          {overLimit ? (
            <>
              <p class="cps-note cps-warn" role="alert">{ct('bulkOverLimit', { count: overLimit.count, max: overLimit.max })}</p>
              <Button variant="secondary" onClick={switchToManual}>{ct('bulkSwitchToManual')}</Button>
            </>
          ) : null}
          {manualFull ? <p class="cps-note cps-warn" role="alert">{ct('bulkManualFull')}</p> : null}
          {blocked === 'number' ? <p class="cps-note cps-warn" role="alert">{ct('bulkNumberExhausted')}</p> : null}
          {blocked === 'unknown' ? <p class="cps-note cps-warn" role="alert">{ct('bulkBackendOffline')}</p> : null}

          {entryName ? (
            // 隊名預覽最多兩行，超過才省略（顧問 §3.1197）：-webkit-line-clamp＋標準 line-clamp，不支援時以 max-height 兩行截掉。行內樣式，賽事 CSS 0 B。
            <p class="cps-sub" data-cp-entry-name style={CLAMP_2}>{ct('entryNameLabel')}<b>{entryName}</b></p>
          ) : null}
          {goneNotice ? <p class="cps-note cps-warn" role="alert" data-cp-subgroup-gone>{ct('subgroupGoneSwitch')}</p> : null}
          {error ? <CpError reason={error.reason} params={error.params} /> : null}
          {dbError ? (
            <>
              <Button variant="secondary" loading={busy} onClick={() => { void retryBulk(); }}>{ct('bulkRetry')}</Button>
              {props.withdraw ? (
                <Button variant="secondary" loading={busy} onClick={() => { void cancelEntry(); }}>{ct('bulkCancelEntry')}</Button>
              ) : null}
            </>
          ) : null}
        </div>
      </BottomSheet>
      {pickerOpen ? (
        <BulkPickSheet
          ct={ct}
          members={pickerMembers}
          inRoster={inRoster}
          initialPicked={picked}
          busy={busy}
          onSubmit={handlePickerSubmit}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}
    </>
  );
}
