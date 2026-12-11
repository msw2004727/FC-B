// 名單頁「批量新增」（背號第三階段【五】，設計書 8.2～8.4）：重用報隊時的分段、勾選頁與結果畫面。
// 分段只有「全隊／全組 N 人」與「手動勾選」（沒有只報隊）。按下批量新增才讀成員清單與已在名單的 uid（不預載）。
// N＝候選成員扣掉已在本隊名單的人；成員或已在名單讀不到時不帶數字。已在名單讀不到時不預先停用，交給後端 ALREADY_JOINED。
// 全部加入就關閉並重讀名單；有跳過才顯示分區塊結果。
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { RadioGroup } from '@/ui/RadioGroup';
import type { CompetitionsT } from '../i18n';
import type { CpBulkAddRosterInput, CpBulkAddRosterResult, CpBulkSource } from '../data/cp-callables';
import type { EntryUnitsPort } from '../data/entry-units';
import {
  bulkHasSkip,
  bulkMembersOfGroup,
  bulkOverLimit,
  sendBulkAdd,
  type BulkGroups,
  type BulkMember,
} from '../data/bulk-roster';
import { CpError, errorOf } from './feedback';
import { BulkPickSheet, PickMembersRow } from './bulk-pick-sheet';
import { BulkResultView } from './bulk-result';

type Load = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; members: BulkMember[] };

export interface RosterBulkSheetProps {
  ct: CompetitionsT;
  cid: string;
  enId: string;
  teamId: string;
  /** 小組隊：只列小組成員、source 用 bulk-group。 */
  subgroupId?: string;
  units: EntryUnitsPort;
  /** 已在本隊名單的 uid；讀不到回 null。 */
  loadInRoster: () => Promise<ReadonlySet<string> | null>;
  /** 目前名單人數與上限（全隊加入前的超額預檢）。 */
  rosterCount: number;
  rosterMax: number;
  /** 本隊組別年齡限制（結果畫面寫「年齡不符」的範圍）；不知道就省略。 */
  ageRule?: { minAge?: number | null; maxAge?: number | null };
  bulkAdd: (input: CpBulkAddRosterInput) => Promise<CpBulkAddRosterResult>;
  onClose: () => void;
  /** 有人加入或結果畫面按完成：呼叫端關閉並重讀名單。 */
  onDone: () => void;
  onGoProxy: () => void;
}

async function loadCandidates(units: EntryUnitsPort, teamId: string, subgroupId: string | undefined): Promise<BulkMember[] | null> {
  if (!units.members) return null;
  const [members, groups] = await Promise.all([
    units.members(teamId),
    subgroupId ? units.subgroups(teamId) : Promise.resolve(null),
  ]);
  if (!members) return null;
  if (!subgroupId) return members;
  const group = groups?.find((row) => row.id === subgroupId);
  return group ? bulkMembersOfGroup(members, group.memberUids) : null;
}

export function RosterBulkSheet(props: RosterBulkSheetProps): JSX.Element {
  const { ct, cid, enId, teamId, subgroupId, units } = props;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [inRoster, setInRoster] = useState<ReadonlySet<string> | null>(null);
  const [mode, setMode] = useState<'all' | 'manual'>('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<{ groups: BulkGroups; members: BulkMember[] } | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  async function readAll(): Promise<void> {
    setLoad({ state: 'loading' });
    const [members, roster] = await Promise.all([
      loadCandidates(units, teamId, subgroupId).catch(() => null),
      props.loadInRoster().catch(() => null),
    ]);
    if (!alive.current) return;
    setInRoster(roster);
    setLoad(members ? { state: 'ready', members } : { state: 'failed' });
  }

  useEffect(() => {
    void readAll();
    // 只在開啟時讀一次；重試走按鈕。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const members = load.state === 'ready' ? load.members : [];
  const known = inRoster ?? new Set<string>();
  const addable = members.filter((member) => !known.has(member.uid));
  const allLabel = load.state === 'ready' && inRoster
    ? ct(subgroupId ? 'bulkGroupAllN' : 'bulkClubAllN', { count: addable.length })
    : ct(subgroupId ? 'bulkGroupAll' : 'bulkClubAll');
  const uids = mode === 'all' ? addable.map((member) => member.uid) : picked;

  function failWith(reason: string, params: Record<string, unknown>): void {
    if (reason === 'ROSTER_FULL') {
      setNotice(mode === 'manual'
        ? ct('bulkManualFull')
        : ct('bulkOverLimit', { count: uids.length, max: typeof params.max === 'number' ? params.max : props.rosterMax }));
      return;
    }
    if (reason === 'UNKNOWN_ACTION') {
      setNotice(ct('bulkBackendOffline'));
      return;
    }
    setError({ reason, params });
  }

  async function send(list: readonly string[]): Promise<void> {
    if (busy || list.length === 0) return;
    // 已在名單沒讀到（inRoster null）時 addable 含已在名單的人，前端預檢會重複計算：交給後端回 ROSTER_FULL。
    if (mode === 'all' && inRoster && bulkOverLimit(list.length, props.rosterCount, props.rosterMax)) {
      setNotice(ct('bulkOverLimit', { count: props.rosterCount + list.length, max: props.rosterMax }));
      return;
    }
    const source: CpBulkSource = mode === 'manual' ? 'manual-pick' : subgroupId ? 'bulk-group' : 'bulk-club';
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const groups = await sendBulkAdd(props.bulkAdd, { cid, enId, uids: list, source }, () => alive.current);
      if (!groups) return;
      setPickerOpen(false);
      if (!bulkHasSkip(groups)) props.onDone();
      else setResult({ groups, members });
    } catch (err) {
      if (!alive.current) return;
      const info = errorOf(err);
      failWith(info.reason, info.params);
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  if (result) {
    return (
      <BottomSheet
        open
        class="d2-panel"
        title={ct('bulkAdd')}
        onClose={props.onDone}
        footer={(
          <div class="cps-footer">
            <Button variant="primary" onClick={props.onDone}>{ct('bulkDone')}</Button>
          </div>
        )}
      >
        <div class="cps-sheet-body">
          <BulkResultView ct={ct} groups={result.groups} members={result.members} division={{ ...props.ageRule, rosterMax: props.rosterMax }} onGoProxy={props.onGoProxy} />
        </div>
      </BottomSheet>
    );
  }

  return (
    <>
      <BottomSheet
        open
        class="d2-panel"
        title={ct('bulkAdd')}
        busy={busy}
        onClose={props.onClose}
        footer={(
          <div class="cps-footer">
            <Button variant="secondary" onClick={props.onClose}>{ct('cancel')}</Button>
            <Button variant="primary" loading={busy} disabled={load.state !== 'ready' || uids.length === 0} onClick={() => { void send(uids); }}>{ct('submit')}</Button>
          </div>
        )}
      >
        <div class="cps-sheet-body" data-roster-bulk>
          <RadioGroup
            class="cps-seg"
            orientation="horizontal"
            label={ct('bulkMembersLabel')}
            value={mode}
            disabled={load.state === 'failed'}
            onValueChange={(next) => {
              setMode(next === 'manual' ? 'manual' : 'all');
              setPicked([]);
              setNotice(null);
            }}
            options={[
              { value: 'all', label: allLabel },
              { value: 'manual', label: ct('bulkModeManual') },
            ]}
          />
          {load.state === 'loading' ? <p class="cps-cap" role="status">…</p> : null}
          {load.state === 'failed' ? (
            <>
              <p class="cps-warn" role="alert">{ct('loadFailed')}</p>
              <Button variant="secondary" onClick={() => { void readAll(); }}>{ct('bulkRetry')}</Button>
            </>
          ) : null}
          {mode === 'manual' && load.state === 'ready' ? <PickMembersRow ct={ct} count={picked.length} onOpen={() => setPickerOpen(true)} /> : null}
          {notice ? <p class="cps-note cps-warn" role="alert">{notice}</p> : null}
          {error ? <CpError reason={error.reason} params={error.params} /> : null}
        </div>
      </BottomSheet>
      {pickerOpen ? (
        <BulkPickSheet
          ct={ct}
          members={members}
          inRoster={known}
          initialPicked={picked}
          onSubmit={(list) => { setPicked(list); setPickerOpen(false); }}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}
    </>
  );
}
