// 代表看的名單。背號、顯示名、位置同一行。人數不足不能確認。鎖定後唯讀。
// 球員本人：自己那一列有「退出」（CP-PO-08；站長 12-04 由「退出名單」改短）。公開名單沒有 uid，靠 cpMine 的 plIds 認出自己。
// 背號第三階段：代表與報隊教練每列有編輯鈕（刪除鈕左邊，名單內編輯）；球員標題列加「批量新增」；
// 組別規則要求球衣號碼且有人沒背號時，只給代表看一行提醒（設計書 6.4、7.8、8.1）。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { useT } from '@/i18n/i18n';
import { ctOrKey, useCompetitionsT, type CompetitionsT } from '../i18n';
import { Button } from '@/ui/Button';
import { PageSpinner } from '@/ui/PageSpinner';
import { BusySpinner } from '@/ui/BusySpinner';
import { BottomSheet } from '@/ui/BottomSheet';
import { Input } from '@/ui/Input';
import { canHostOrCo, isCpAdmin, rosterPhaseOpen } from '../access';
import { liveCpActions } from '../actions';
import type { CpBundle, CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { positionLabel } from '../format';
import { LiveBoundary } from '../live';
import { isClubMemberByKeys, loadClubMemberKeys, useClubMemberKeys } from '../club-member-keys';
import { nicknameShapeOk, rosterNameParts, rosterRoleOf } from '../data/names';
import { runFirstLoad } from '../data/first-load';
import type { EntryStatus, RosterPublicDoc } from '../data/types';
import { CpError, CpLoadFailed, errorOf, loadFailOf, type CpLoadFail } from '../ui/feedback';
import { dangerConfirm } from '../ui/danger-confirm';
import { loadMyRosterProfile, representativeClubs } from '../rep-clubs';
import { RosterNameTags } from '../ui/roster-name-tags';
import { staffLabels } from '../ui/staff-labels';
import { CpCard, CpFrame, CpI18nPending, PencilIcon, TrashIcon } from '../ui/shell';
import { StatusTag } from '../ui/status-tag';
import { toast } from '@/ui/Toast';
import { appConfirm } from '@/ui/AppConfirm';
import { TeamCrest } from '../ui/TeamCrest';
import { ShareCompetitionButton } from '../ui/share-button';
import { EntryTitle } from '../ui/entry-name';
import { useCoachManager } from '../coach-manage';
import { liveEntryUnits } from '../data/entry-units';
import { jerseyInputOf, jerseyText } from '../data/jersey';
import type { RosterPrivateOfEntry } from '../data/types';
import { RosterEditSheet, editErrorOf, type NoteState, type RosterFill } from '../ui/roster-edit-sheet';
import type { CpBulkAttn } from '../data/cp-callables';
import { isBulkSource, rosterAttnOf } from '../data/roster-attn';
import { bulkAgeRange } from '../ui/bulk-result';
import { RosterBulkSheet } from '../ui/roster-bulk-sheet';

/** 我在這場賽事的名單列 id。讀不到（沒登入、沒文件、讀取失敗）就當空：只是不顯示退出鍵，名單照常顯示。 */
async function loadMyPlIds(env: CpInjectedEnv, cid: string): Promise<string[]> {
  const uid = env.actor.uid;
  if (!uid) return [];
  try {
    const mine = await env.repo.getMine(uid, cid);
    return mine?.plIds ?? [];
  } catch {
    return [];
  }
}

async function loadRoster(env: CpInjectedEnv, cid: string, enId: string): Promise<CpBundle> {
  const uid = env.actor.uid;
  const [competition, divisions, entries, roster, staff, myPlIds] = await Promise.all([
    env.repo.getCompetition(cid),
    env.repo.listDivisions(cid),
    env.repo.listEntries(cid),
    env.repo.listRoster(cid, enId),
    uid ? env.repo.getStaff(cid, uid) : Promise.resolve(null),
    loadMyPlIds(env, cid),
  ]);
  return { competition, divisions, entries, roster, privates: [], staff, myPlIds };
}

/** 照背號排，同號再比 id（與記分頁選人同一套；live/ 不能動，這裡另寫一份）。 */
function byNumber(a: RosterPublicDoc, b: RosterPublicDoc): number {
  const an = a.number;
  const bn = b.number;
  if (an == null || bn == null) {
    if (an != null) return -1;
    if (bn != null) return 1;
  } else if (an !== bn) {
    return an - bn;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 報隊狀態的字。新外觀卡 3-2：四種都是中性標籤（3.0.5），不再分色。 */
function entryStatusLabel(ct: CompetitionsT, status: EntryStatus): string {
  if (status === 'approved') return ct('approved');
  if (status === 'pending') return ct('pending');
  if (status === 'rejected') return ct('rejected');
  return ct('withdrawn');
}

function PlayerRow({
  player,
  canEdit,
  canLeave,
  canRename,
  busy,
  acting,
  flagged,
  dupMark,
  attn,
  onRemove,
  onLeave,
  onRename,
  onEditPlayer,
}: {
  player: RosterPublicDoc;
  canEdit: boolean;
  /** 這一列是我自己，而且還能退出（rosterPhaseOpen：已發布、未下架、未結束、名單未鎖、首場前；與後端 leaveRoster 的 assertRosterPhase 一致）。 */
  canLeave: boolean;
  /** 這一列是我自己（myPlIds）而且名單階段開放、報隊有效：本人編輯背號、暱稱的筆（站長 12-09，含未成年與舊列）。 */
  canRename: boolean;
  busy: boolean;
  /** 這一列正在送出的動作：只讓那顆轉圈（busy 只負責停用）。 */
  acting: 'remove' | 'leave' | null;
  /** 重新核對年齡時，伺服器回報這一位需要調整（缺真名／未成年等）。 */
  flagged?: boolean;
  /** 組別不允許重複背號、本隊有同號，且看的人能管理名單（站長 12-07：只給主辦與幹部看）。 */
  dupMark?: boolean;
  /** 補資料提醒（站長 12-09，只給能編輯名單的人）：第一項畫黃色標籤，名字下一行寫要怎麼補。 */
  attn?: CpBulkAttn[];
  onRemove: () => void;
  onLeave: () => void;
  onRename: () => void;
  /** 名單內編輯（canEditPlayer）；省略＝沒有編輯鈕。本人列有它時取代本人編輯（背號、暱稱）的筆。 */
  onEditPlayer?: () => void;
}): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const tr = useT();
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const pos = positionLabel(player.position, player.positionText, {
    none: ct('positionNone'),
    GK: ct('positionGK'),
    DF: ct('positionDF'),
    MF: ct('positionMF'),
    FW: ct('positionFW'),
    custom: ct('positionCustom'),
  });
  const labs = staffLabels(player, tr, ct);
  const tint = (labs.find((l) => l.club) ?? labs[0])?.key;
  // crs-m（多標籤時位置欄先讓位、名字縮到 3em、最後才縮職稱）只給單行列；有提醒的列名字那行本來就會換行，不套。
  const chipText = attn && attn.length > 0 ? ct(ROSTER_CHIP[attn[0]!]) : '';
  const noteJoined = attn && attn.length > 0 ? attn.map((code) => ct(ROSTER_NOTE[code])).join('；') : '';
  // 只有一項提醒、說明和黃色標籤同字（例如「待補真名」）時不寫第二行，該列回到單行（顧問 §3.1556 F1）
  const noteText = noteJoined && !(attn!.length === 1 && noteJoined === chipText) ? noteJoined : null;
  return (
    <li class={labs[0] ? `cps-li cps-player crs${labs.length > 1 && !attn?.length ? ' crs-m' : ''} crs-${tint}` : 'cps-li cps-player'} data-roster-row>
      <span class="cps-num">{jerseyText(player.number)}</span>
      {/* 顧問 §3.471 X-02：20 字暱稱把這列撐出卡片。只在名單頁暱稱加 --fit：可縮、超過省略（單行列）。 */}
      {/* 外層沿用 --fit 讓位與省略；標籤放裡面，身分顏色才不會被 .cps-player__name 的字色蓋掉。 */}
      {attn && attn.length > 0 ? (
        // 名字＋職稱標籤＋黃色標籤一行，下一行一句短說明（站長 12-10：縮成一行、360 寬不斷行）；詳細改善方式在結果彈窗與編輯彈窗。
        <span class="cps-player__main">
          <span class="cps-player__top">
            <span class="cps-player__name cps-player__name--fit"><RosterNameTags row={player} /></span>
            {labs.map((l) => <span key={l.key} class={`crs-lab crs-${l.key}`} data-staff-label>{l.text}</span>)}
            <StatusTag kind="neutral" class="cps-attn-chip" label={chipText} />
          </span>
          {noteText !== null ? <span class="cps-player__note" data-roster-attn>{noteText}</span> : null}
        </span>
      ) : labs.length > 1 ? (
        // 多職稱（B6 預覽）：名字一行、職稱完整排第二行，位置欄不再被擠掉。
        <span class="cps-player__main crs-two">
          <span class="cps-player__name cps-player__name--fit"><RosterNameTags row={player} /></span>
          <span class="crs-labs">{labs.map((l) => <span key={l.key} class={`crs-lab crs-${l.key}`} data-staff-label>{l.text}</span>)}</span>
        </span>
      ) : (
        <>
          <span class="cps-player__name cps-player__name--fit"><RosterNameTags row={player} /></span>
          {labs.map((l) => <span key={l.key} class={`crs-lab crs-${l.key}`} data-staff-label>{l.text}</span>)}
        </>
      )}
      <span class="cps-player__pos">{pos}</span>
      {!attn?.length && player.isMinor ? <StatusTag kind="neutral" label={ct('minor')} /> : null}
      {flagged ? <StatusTag kind="neutral" label={ct('needsFix')} /> : null}
      {dupMark ? <StatusTag kind="neutral" label={ct('jerseyDup')} /> : null}
      {/* 自己那一列給「退出名單」（本人退出），代表移除別人仍是垃圾桶：兩者是不同動作，退出用字說清楚。
          紅字放在與垃圾桶同寬的 44px 框內置中，筆才和其他列對齊（站長 12-04 改字為『退出』的目的），不縮（flex:none，長暱稱由名字省略讓位）；
          用行內樣式是因為賽事樣式已到 check:cp-css 上限，不為一行版面調上限。 */}
      {canLeave ? (
        <>
          {/* 本人列只放一顆筆：能編輯名單就是名單內編輯，否則是改暱稱 */}
          {onEditPlayer ? (
            <button type="button" class="cps-iconbtn cps-iconbtn--flat cps-edit" aria-label={ct('edit')} disabled={busy} onClick={onEditPlayer}><PencilIcon /></button>
          ) : canRename ? (
            <button type="button" class="cps-iconbtn cps-iconbtn--flat cps-edit" aria-label={ct('edit')} onClick={onRename}><PencilIcon /></button>
          ) : null}
          <Button variant="danger" size="sm" disabled={busy} loading={acting === 'leave'} style={canRename || onEditPlayer ? 'flex:none;min-inline-size:44px;padding-inline:4px;margin:0 -13px 0 0' : 'flex:none;min-inline-size:44px;padding-inline:4px;margin:0 -13px 0 auto'} onClick={onLeave}>{ct('leave')}</Button>
        </>
      ) : canEdit ? (
        <>
          {onEditPlayer ? (
            <button type="button" class="cps-iconbtn cps-iconbtn--flat cps-edit" aria-label={ct('edit')} disabled={busy} onClick={onEditPlayer}><PencilIcon /></button>
          ) : null}
          <button type="button" class="cps-iconbtn cps-iconbtn--flat" aria-label={ct('removePlayer', { name: rosterNameParts(player).main })} disabled={busy} aria-busy={acting === 'remove' ? 'true' : undefined} onClick={onRemove}>
            {acting === 'remove' ? <BusySpinner tone="current" /> : <TrashIcon />}
          </button>
        </>
      ) : onEditPlayer ? (
        // 能編輯但不能移除的人（主辦、協辦、管理員、俱樂部其他教練，站長 12-09）：只有筆，靠右
        <button type="button" class="cps-iconbtn cps-iconbtn--flat cps-edit" style="margin-inline-start:auto" aria-label={ct('edit')} disabled={busy} onClick={onEditPlayer}><PencilIcon /></button>
      ) : null}
    </li>
  );
}

/** 名單列的短標籤（年齡範圍寫在編輯彈窗，不塞進這一列）。 */
const ROSTER_CHIP: Record<CpBulkAttn, string> = {
  minor: 'rosterChipMinor',
  birthdayMissing: 'bulkAttnBirthday',
  ageMismatch: 'rosterChipAge',
  realName: 'bulkAttnRealName',
  noName: 'bulkAttnNoName',
};

/** 名單列下一行的補資料說明：每項一句短語，多項以「；」相接、單行不換行（站長 12-10）；完整改善方式在編輯彈窗。 */
const ROSTER_NOTE: Record<CpBulkAttn, string> = {
  minor: 'rosterNoteMinor',
  birthdayMissing: 'rosterNoteBirthday',
  ageMismatch: 'rosterNoteAge',
  realName: 'rosterNoteRealName',
  noName: 'rosterNoteNoName',
};

function RosterView({ env, cid, enId }: { env: CpInjectedEnv; cid: string; enId: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  // 直接開名單頁時「<」退到賽事詳情，不跳出賽事。
  const back = useGoBack(`/competitions/${cid}`);
  const [bundle, setBundle] = useState<CpBundle | null>(env.bundle ?? null);
  const [phase, setPhase] = useState<'loading' | 'ready' | CpLoadFail>(env.bundle ? 'ready' : 'loading');
  const [error, setError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  // 重新核對年齡的結果（成功才會有值）；needsProxy 內是球員 id 陣列。
  const [recheck, setRecheck] = useState<{ updated: number; needsProxy: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  // 只收緊「要求真名」時，標出缺真名的球員：只在 fixNeeded 且組別要求真名時讀一次（只留 id，不留真名）。
  const [missingReal, setMissingReal] = useState<string[]>([]);
  const [missingFailed, setMissingFailed] = useState(false);
  // 送出中的是哪一顆（remove:<plId>／leave:<plId>／confirm／withdraw）：只讓那顆轉圈；ref 擋重繪前的連點
  const [acting, setActingState] = useState<string | null>(null);
  const actingRef = useRef(false);
  function setActing(next: string | null): void {
    actingRef.current = next !== null;
    setActingState(next);
  }
  // 本人編輯面板（B 版斜方標籤，站長 11-27；12-09 加背號）：按筆開，存檔後重讀名單。
  const [renaming, setRenaming] = useState<RosterPublicDoc | null>(null);
  const [nickDraft, setNickDraft] = useState('');
  const [numDraft, setNumDraft] = useState('');
  const [renameError, setRenameError] = useState<{ field: 'number' | 'nickname' | 'note' | 'realName' | null; text: string } | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  // 名單內編輯與批量新增（背號第三階段）：私密欄（uid、備註）按下才讀，一份共用；名單有變就作廢重讀。
  const [editing, setEditing] = useState<RosterPublicDoc | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [privates, setPrivates] = useState<{ state: 'loading' } | { state: 'failed' } | { state: 'rows'; rows: RosterPrivateOfEntry[] } | null>(null);
  const privReq = useRef<Promise<RosterPrivateOfEntry[] | null> | null>(null);
  const syncTried = useRef(false);
  const loadSeq = useRef(0);
  // 成員雙鍵（顧問 §3.846）：hook 要在提早 return 之前叫。
  const entryTeamId = bundle?.entries.find((row) => row.id === enId)?.teamId ?? '';
  const clubKeys = useClubMemberKeys(env.actor, entryTeamId, env.clubKeys);
  // 教練管理自己報的隊（顧問 §3.1199）：hook 也要在提早 return 之前叫。總開關關閉時一筆都不讀。
  const coach = useCoachManager(env, cid, bundle?.entries.find((row) => row.id === enId));
  // 該俱樂部任何教練都能編輯名單列（站長 12-09；後端 canEditRosterPlayer 認鏡像 coachUids）。代表不必讀。
  // 教練俱樂部清單登入期間快取，不另讀 Firestore 以外的東西。
  const [clubCoach, setClubCoach] = useState(false);
  const coachUid = env.actor.uid ?? '';
  const coachIsRep = !!entryTeamId && env.actor.repClubs.some((club) => club.id === entryTeamId);
  useEffect(() => {
    setClubCoach(false);
    const units = env.entryUnits;
    // 名單階段沒開放就不會有編輯鍵，不查（Opus 交叉審 P3-1：一般觀眾不必多一次查詢）。
    const comp = bundle?.competition;
    const phaseOpen = !!comp && rosterPhaseOpen(comp, env.now ?? Date.now());
    if (!entryTeamId || !coachUid || coachIsRep || !units || !phaseOpen) return undefined;
    let alive = true;
    void units.coachClubs(coachUid).then(
      (clubs) => { if (alive) setClubCoach(clubs.some((club) => club.id === entryTeamId)); },
      () => undefined,
    );
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryTeamId, coachUid, coachIsRep, !!bundle?.competition]);

  useEffect(() => {
    if (env.bundle) return;
    // 換帳號：新資料回來前先清掉上一個帳號的「我的名單列」，不讓退出鍵掛在別人的列上（L-43）
    setBundle((prev) => (prev?.myPlIds?.length ? { ...prev, myPlIds: [] } : prev));
    const seq = ++loadSeq.current;
    const run = runFirstLoad('roster', () => loadRoster(env, cid, enId), undefined, { authSettled: !env.actor.authPending });
    void run.promise.then((next) => {
      if (seq !== loadSeq.current) return;
      setBundle(next);
      setPhase(next.competition ? 'ready' : 'error');
    }).catch((err: unknown) => {
      if (seq === loadSeq.current) setPhase(loadFailOf(err));
    });
    return () => {
      run.cancel();
      loadSeq.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, enId, env.actor.uid, env.bundle]);

  const fixEntry = bundle?.entries.find((row) => row.id === enId);
  const fixDivision = bundle?.divisions.find((row) => row.dvId === fixEntry?.dvId);
  const wantMissingReal = phase === 'ready'
    && fixEntry?.fixNeeded === true
    && (fixEntry.status === 'pending' || fixEntry.status === 'approved')
    && fixDivision?.requireRealName === true;
  async function readMissingReal(isAlive: () => boolean): Promise<void> {
    const read = env.repo.listRosterMissingRealName;
    if (!read) return;
    try {
      const ids = await read.call(env.repo, cid, enId, fixEntry?.teamId ?? '');
      if (isAlive()) { setMissingReal(ids); setMissingFailed(false); }
    } catch {
      if (isAlive()) setMissingFailed(true);
    }
  }
  useEffect(() => {
    setMissingReal([]);
    setMissingFailed(false);
    if (!wantMissingReal) return;
    let alive = true;
    void readMissingReal(() => alive);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantMissingReal, cid, enId, env.repo]);

  // 補資料提醒（站長 12-09）：能管理這一隊、而且組別有年齡限制／要求真名／名單有遮名列時，讀一次本隊私密欄（與編輯、批量新增共用同一份）。
  const [attnSeq, setAttnSeq] = useState(0);
  const attnTeamRep = !!fixEntry && env.actor.repClubs.some((club) => club.id === fixEntry.teamId);
  const wantAttn = phase === 'ready'
    && !!fixEntry
    && (fixEntry.status === 'pending' || fixEntry.status === 'approved')
    && (attnTeamRep || coach.mine)
    && (fixDivision?.minAge != null || fixDivision?.maxAge != null || fixDivision?.requireRealName === true
      || (bundle?.roster.some((row) => row.enId === enId && row.isMinor) ?? false));
  useEffect(() => {
    if (!wantAttn || !env.repo.listRosterPrivateOfEntry) return;
    let alive = true;
    void readPrivates().then((rows) => {
      if (alive && rows) setPrivates((prev) => (prev?.state === 'rows' && prev.rows === rows ? prev : { state: 'rows', rows }));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantAttn, attnSeq, cid, enId, env.repo]);
  /** 名單或私密欄可能變了：作廢共用的私密欄並重讀提醒。 */
  function refreshAttn(): void {
    dropPrivates();
    setAttnSeq((n) => n + 1);
  }

  // 名字補正（B 卡）：env 帶 myRosterProfile 且有自己那一列時補一次；失敗吞掉不影響名單顯示。
  useEffect(() => {
    if (syncTried.current) return;
    const fn = env.myRosterProfile;
    const uid = env.actor.uid;
    if (!fn || !uid) return;
    if (phase !== 'ready' || !bundle?.competition) return;
    syncTried.current = true;
    const nowMs = env.now ?? Date.now();
    if (!rosterPhaseOpen(bundle.competition, nowMs)) return;
    const mineIds = bundle.myPlIds ?? [];
    const mine = bundle.roster.find((p) => p.enId === enId && mineIds.includes(p.id) && !!p.originalName && !p.isMinor);
    if (!mine) return;
    const plId = mine.id;
    void (async () => {
      try {
        const p = await fn(uid);
        const wantSync = (mine.nameSource === 'profile' && !!p.lineDisplayName)
          || rosterRoleOf(p.role, p.stealth) !== rosterRoleOf(mine.role);
        if (!wantSync) return;
        const result = await env.actions.syncRosterName({ cid, plId });
        if (!result.changed) return;
        const next = await env.repo.listRoster(cid, enId);
        setBundle((prev) => prev ? { ...prev, roster: next } : prev);
      } catch {
        /* 補正失敗不影響名單顯示 */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, bundle, env, cid, enId]);

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  if (phase === 'loading') return <div class="cps-root"><PageSpinner /></div>;
  const competition = bundle?.competition;
  const entry = bundle?.entries.find((row) => row.id === enId);
  const division = bundle?.divisions.find((row) => row.dvId === entry?.dvId);
  if (!competition || !entry || !division || phase === 'error' || phase === 'hidden') {
    return <CpLoadFailed title={ct('rosterTitle')} fail={phase === 'hidden' ? 'hidden' : 'error'} />;
  }

  const players = (bundle?.roster.filter((row) => row.enId === enId) ?? []).sort(byNumber);
  const now = env.now ?? Date.now();
  const locked = competition.rostersLockedAt != null;
  const isRep = env.actor.repClubs.some((club) => club.id === entry.teamId);
  // 代表（主席、經理）也能自己登錄：後端 joinRoster 認成員或代表（與 JoinRosterPage 的 isMember || isRep 一致）。
  // 只能代填自己的話那筆 uid 是 null，不受一人一隊限制、退出鍵也認不出自己（CP-PO-08）。
  // 成員改用雙鍵換算（顧問 §3.846）：換算中先不出「登錄名單」，換算完再出（不閃錯誤）；代表不必等換算。
  // !pending 目前是保險：換算中 hook 只回 [teamId] 且成員清單不含它，結果本來就是 false；防日後 hook 改成換算中回部分鍵（Opus 審）。
  const isMember = !clubKeys.pending && isClubMemberByKeys(env.actor.memberClubIds, entry.teamId, clubKeys.keys);
  // 能管理這一隊的人＝代表，或報這隊的教練（後端 canManageEntry；前端另要求總開關與主站教練身分，只會比後端嚴）。
  const canManage = isRep || coach.mine;
  const canSelfJoin = canManage || isMember;
  const min = division.rosterMin;
  const max = division.rosterMax;
  const short = players.length < min;
  // 對齊後端 entry.ts assertRosterPhase（已發布、沒下架、沒結束、名單沒鎖、首場前）。
  // 代表刪人（leaveRoster）後端不看報隊狀態；撤隊（withdrawEntry）要審核中或已核准。
  // 新增與登錄（addRosterByRep／joinRoster）也走 assertRosterPhase：延期、下架、結束時一併不顯示（DeepSeek 初審 P2）。
  const open = rosterPhaseOpen(competition, now);
  const activeEntry = entry.status === 'pending' || entry.status === 'approved';
  const canEdit = canManage && open;
  const canWithdraw = canManage && open && activeEntry;
  // 報隊狀態不加條件：flows.test 鎖住「代表任何狀態都有代填入口」（既有設計；後端被拒時回 ENTRY_STATE，另案回報）。
  const canAdd = canManage && open;
  const myPlIds = bundle?.myPlIds ?? [];
  const isMine = (player: RosterPublicDoc): boolean => myPlIds.includes(player.id);
  // 本人退出（leaveRoster）同樣走 assertRosterPhase：用 rosterPhaseOpen，延期、下架、結束時也不顯示（整合 po-host×CP-PO-08，顧問 §3.852）。
  const canLeave = open;
  // 本人編輯（背號、暱稱，站長 12-09）：自己那一列就有筆，含未成年與舊列；代填的列不在 myPlIds。
  // 走 updateRosterPlayer，後端要求報隊審核中或已核准（ENTRY_STATE），這裡同步。
  const canRename = (player: RosterPublicDoc): boolean => canLeave && activeEntry && isMine(player);
  const inThisRoster = players.some(isMine);
  const teamName = entry.name;
  const canJoin = canSelfJoin && !inThisRoster && open && activeEntry;
  // 名單內編輯（站長 12-09）：代表、報隊教練、該俱樂部任何教練、主辦、協辦、管理員；名單階段開放。
  // 對齊後端 updateRosterPlayer 的 canEditRosterPlayer（裁判、記分員不算）。
  const hostOps = canHostOrCo({
    staffRoles: bundle?.staff?.roles ?? [],
    hostType: competition.hostType,
    hostTeamId: competition.hostTeamId,
    repClubIds: representativeClubs(env.actor).map((club) => club.id),
    isAdmin: isCpAdmin(env.actor.role),
  });
  const canEditPlayer = (canManage || clubCoach || hostOps) && open && activeEntry;
  // 讀得到本隊 rosterPrivate 的人（Rules：代表、報隊教練、主辦／協辦／管理員）才看備註欄。
  const noteReadable = canManage || hostOps;
  const equipment = division.rulesRaw?.equipment;
  const jerseyRequired = !!equipment && typeof equipment === 'object' && (equipment as Record<string, unknown>).jerseyNumber === 'required';
  const noNumber = players.filter((p) => p.number == null).length;
  // 不允許重複的組，名單上仍留著的同號（允許改成不允許前就有的，站長 12-07 選保留），只給能管理名單的人看。
  const numberCount = new Map<number, number>();
  for (const p of players) if (p.number != null) numberCount.set(p.number, (numberCount.get(p.number) ?? 0) + 1);
  const showDup = canManage && !division.allowDupJersey;
  const isDup = (p: RosterPublicDoc): boolean => showDup && p.number != null && (numberCount.get(p.number) ?? 0) > 1;
  const dupCount = players.filter(isDup).length;
  // 補資料提醒：只給能編輯名單的人；私密欄沒讀到就不標。
  const privRows = privates?.state === 'rows' ? privates.rows : [];
  const attnRange = bulkAgeRange(ct, division.minAge, division.maxAge);
  const requireRealName = division.requireRealName;
  const attnOf = (player: RosterPublicDoc): CpBulkAttn[] => (canEditPlayer
    ? rosterAttnOf(privRows.find((row) => row.id === player.id), { requireRealName })
    : []);
  // 重新核對年齡、補真名與監護人同意只給代表或報隊教練（後端 canManageEntry；顧問 §3.1543 R5a），放寬後的編輯者看得到提醒但沒有這些欄位
  const hasAgeUnknown = canManage && privRows.some((row) => row.ageUnknown && isBulkSource(row.source));
  function fillOf(player: RosterPublicDoc): RosterFill | undefined {
    if (!canManage) return undefined;
    const row = privRows.find((item) => item.id === player.id);
    if (!row) return undefined;
    const attn = attnOf(player);
    const bulk = isBulkSource(row.source);
    const consent = attn.includes('minor');
    const realName = bulk && !row.hasRealName && (consent || requireRealName);
    if (attn.length === 0 && !realName) return undefined;
    return { attn, range: attnRange, realName, consent };
  }

  /** 本隊私密欄（rosterPrivate where teamId == && enId ==）：只讀一次，失敗回 null（下次按下再讀）。 */
  function readPrivates(): Promise<RosterPrivateOfEntry[] | null> {
    const read = env.repo.listRosterPrivateOfEntry;
    if (!read) return Promise.resolve(null);
    if (!privReq.current) {
      const req = read.call(env.repo, cid, enId, entryTeamId).catch(() => null);
      privReq.current = req;
      void req.then((rows) => { if (!rows && privReq.current === req) privReq.current = null; });
    }
    return privReq.current;
  }

  function dropPrivates(): void {
    privReq.current = null;
    setPrivates(null);
  }

  function openEdit(player: RosterPublicDoc): void {
    setEditing(player);
    // 只靠俱樂部教練身分能編輯的人讀不到 rosterPrivate（Rules），不發注定被拒的查詢，面板也不顯示備註。
    if (!noteReadable) return;
    setPrivates({ state: 'loading' });
    void readPrivates().then((rows) => setPrivates(rows ? { state: 'rows', rows } : { state: 'failed' }));
  }

  function noteOf(player: RosterPublicDoc): NoteState {
    if (!privates || privates.state === 'loading') return { state: 'loading' };
    if (privates.state !== 'rows') return { state: 'failed' };
    return { state: 'ready', note: privates.rows.find((row) => row.id === player.id)?.note ?? null };
  }

  /** 改完重讀名單（不自行拼公開文件）；批量新增會動到報隊人數與確認狀態，連報隊一起重讀。 */
  async function reloadRoster(withEntries = false): Promise<void> {
    try {
      const [next, entries] = await Promise.all([
        env.repo.listRoster(cid, enId),
        withEntries ? env.repo.listEntries(cid) : Promise.resolve(null),
      ]);
      setBundle((prev) => prev ? { ...prev, roster: next, ...(entries ? { entries } : {}) } : prev);
    } catch (err) {
      setError(errorOf(err));
    }
  }

  async function remove(player: RosterPublicDoc, self = false): Promise<void> {
    if (busy || actingRef.current) return;
    const ok = self
      ? await dangerConfirm(ct('leaveRosterConfirm', { team: teamName }), { okText: ct('leave'), danger: true })
      : await dangerConfirm(ct('removePlayerConfirm', { name: rosterNameParts(player).main }), { okText: ct('remove'), danger: true });
    if (!ok || actingRef.current) return;
    setActing(`${self ? 'leave' : 'remove'}:${player.id}`);
    setBusy(true);
    setError(null);
    try {
      await env.actions.leaveRoster({ cid, plId: player.id });
      setBundle((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          roster: prev.roster.filter((row) => row.id !== player.id),
          myPlIds: (prev.myPlIds ?? []).filter((plId) => plId !== player.id),
          entries: prev.entries.map((row) => (
            row.id === enId
              ? { ...row, rosterConfirmed: false, rosterCount: Math.max(0, row.rosterCount - 1) }
              : row
          )),
        };
      });
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setActing(null);
      setBusy(false);
    }
  }

  async function withdraw(): Promise<void> {
    if (busy || actingRef.current || !entry) return;
    const ok = await dangerConfirm(ct('withdrawEntryConfirm', { name: entry.name }), {
      okText: ct('withdrawEntry'),
      danger: true,
    });
    if (!ok || actingRef.current) return;
    setActing('withdraw');
    setBusy(true);
    setError(null);
    try {
      await env.actions.withdrawEntry({ cid, enId });
      toast.show({ message: ct('withdrawDone'), tone: 'success' });
      // 後端已把這隊改成已退出、名單清空：回賽事詳情（取代這筆，返回不會回到已撤回的名單）。
      route(`/competitions/${cid}`, true);
    } catch (err) {
      setError(errorOf(err));
      setActing(null);
      setBusy(false);
    }
  }

  async function confirm(): Promise<void> {
    if (busy || actingRef.current || short || locked) return;
    setActing('confirm');
    setBusy(true);
    setError(null);
    try {
      await env.actions.confirmRoster({ cid, enId });
      setBundle((prev) => prev ? {
        ...prev,
        entries: prev.entries.map((row) => row.id === enId ? { ...row, rosterConfirmed: true } : row),
      } : prev);
    } catch (err) {
      const info = errorOf(err);
      setError(info);
      // 後端說缺真名（fixNeeded 已清掉、球員被去識別後留在名單上也會到這裡）：讀一次，標出是哪幾位；失敗不擋頁
      if (info.reason === 'ROSTER_NEEDS_FIX' && info.params.reason === 'realName') await readMissingReal(() => true);
    } finally {
      setActing(null);
      setBusy(false);
    }
  }

  // 重新核對年齡：只放行能證明的人；其餘以 needsProxy 回傳球員 id，畫面標「需調整」。
  async function recheckAge(): Promise<void> {
    if (busy || actingRef.current) return;
    setActing('recheck');
    setBusy(true);
    setError(null);
    try {
      const result = await env.actions.recheckRosterAge({ cid, enId });
      setRecheck({ updated: result.updated, needsProxy: result.needsProxy });
      refreshAttn();
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setActing(null);
      setBusy(false);
    }
  }

  // 賽事回饋 ⑤：已確認的名單改回未確認。可以再確認回來，所以確認框用一般樣式（訊息含「取消」會被自動判成危險，要明寫 danger:false）。
  // 後端回 changed:false（原本就未確認）也算成功，畫面一樣改成未確認。
  async function unconfirm(): Promise<void> {
    if (busy || actingRef.current || locked) return;
    const ok = await appConfirm(ct('unconfirmRosterAsk'), { okText: ct('unconfirmRoster'), danger: false });
    if (!ok || actingRef.current) return;
    setActing('confirm');
    setBusy(true);
    setError(null);
    try {
      await env.actions.unconfirmRoster({ cid, enId });
      setBundle((prev) => prev ? {
        ...prev,
        entries: prev.entries.map((row) => row.id === enId ? { ...row, rosterConfirmed: false } : row),
      } : prev);
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setActing(null);
      setBusy(false);
    }
  }

  async function saveSelf(): Promise<void> {
    if (renameBusy || !renaming) return;
    const input: { cid: string; plId: string; number?: number | null; nickname?: string | null } = { cid, plId: renaming.id };
    const parsed = jerseyInputOf(numDraft);
    if (parsed === 'bad') {
      setRenameError({ field: 'number', text: ct('jerseyRange') });
      return;
    }
    if (parsed !== renaming.number) input.number = parsed;
    const trimmed = nickDraft.trim();
    if (trimmed !== (renaming.nickname ?? '')) {
      if (trimmed && !nicknameShapeOk(trimmed)) {
        setRenameError({ field: 'nickname', text: ct('nicknameShape') });
        return;
      }
      input.nickname = trimmed || null;
    }
    if (input.number === undefined && input.nickname === undefined) {
      setRenaming(null);
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      await env.actions.updateRosterPlayer(input);
      setRenaming(null);
      void reloadRoster();
    } catch (err) {
      const e = errorOf(err);
      setRenameError(editErrorOf(ct, e.reason, e.params));
    } finally {
      setRenameBusy(false);
    }
  }

  return (
    <CpFrame title={ct('rosterTitle')} context={competition.name} onBack={back}>
      {/* 新外觀卡 3-2：隊伍卡順序改成 隊徽＋隊名 → 兩顆標籤 → 人數 → 進度條 → 說明句（標記順序＝讀螢幕順序） */}
      <CpCard>
        <div class="cp3-roster-head">
          {/* ASSUMPTION: 名單這頁的 listEntries 已經帶 teamLogo，不再多打一筆 listEntriesForCrest。 */}
          <TeamCrest teamId={entry.teamId} name={entry.name} teamLogo={entry.teamLogo} size={48} />
          <div class="cp3-roster-head__t">
            <h2 class="cps-title"><EntryTitle name={entry.name} subgroupName={entry.subgroupName} /></h2>
            <p class="cps-sub">{division.name}　{ct('formatN', { n: division.playersOnField })}</p>
          </div>
          {/* 邀請隊員登錄：連結直接開這一隊的登錄名單頁（成員資格由登錄頁與後端 joinRoster 判斷）。 */}
          {open && activeEntry ? (
            <ShareCompetitionButton
              ct={ct}
              competition={competition}
              loggedIn={!!env.actor.uid}
              invite={{ enId, teamName: entry.name, divisionName: division.name }}
            />
          ) : null}
        </div>
        <div class="cps-badges cp3-roster-tags">
          <StatusTag kind="neutral" label={entryStatusLabel(ct, entry.status)} />
          {locked
            ? <StatusTag kind="neutral" label={ct('rosterLockedTag')} />
            : <StatusTag kind="neutral" label={entry.rosterConfirmed ? ct('rosterConfirmed') : ct('rosterUnconfirmed')} />}
        </div>
        <div class="cps-kv cp3-roster-count">
          <span>{ct('currentCount')}</span>
          {/* 顧問巡視：下面「還需 N 人」那句已寫最少人數時，這一行不重複 */}
          <span>{!locked && short ? ct('rosterCountShort', { n: players.length, max }) : ct('rosterCount', { n: players.length, max, min })}</span>
        </div>
        <div class="cps-bar cp3-roster-bar" aria-hidden="true">
          <i class={short ? 'low' : ''} style={`width:${Math.min(100, (players.length / max) * 100)}%`} />
        </div>
        {!locked && short ? <p class="cps-note cps-warn cp3-roster-note">{ct('needMore', { n: min - players.length, min })}</p> : null}
        {dupCount > 0 ? <p class="cps-note cps-warn cp3-roster-note" data-jersey-dup>{ct('jerseyDupNote', { n: dupCount })}</p> : null}
        {canAdd && jerseyRequired && noNumber > 0 ? <p class="cps-note cps-warn cp3-roster-note" data-jersey-missing>{ct('jerseyMissing', { n: noNumber })}</p> : null}
        {entry.fixNeeded === true && (entry.status === 'pending' || entry.status === 'approved') && !locked && canAdd ? (
          <>
            <p class="cps-note cps-warn cp3-roster-note" data-needs-fix>{ct('needsFixBar')}</p>
            {/* 沒開年齡限制的組別，重新核對年齡沒有東西可核（後端直接略過），不給按鈕 */}
            {division.minAge != null || division.maxAge != null ? (
              <Button variant="secondary" size="sm" loading={acting === 'recheck'} disabled={busy} onClick={() => { void recheckAge(); }}>{ct('recheckAge')}</Button>
            ) : null}
          </>
        ) : null}
        {/* 生日不明的批量加入者補好生日後，代表按這顆解除遮名（後端 recheckRosterAge 也處理沒年齡限制的組別） */}
        {hasAgeUnknown && !locked && canAdd && !(entry.fixNeeded === true && (division.minAge != null || division.maxAge != null)) ? (
          <Button variant="secondary" size="sm" loading={acting === 'recheck'} disabled={busy} onClick={() => { void recheckAge(); }}>{ct('recheckAge')}</Button>
        ) : null}
        {missingFailed ? <p class="cps-cap cp3-roster-note">{ct('loadFailed')}</p> : null}
        {recheck ? (
          <>
            <p class="cps-cap cp3-roster-note">{ct('recheckDone', { n: recheck.updated })}</p>
            {recheck.needsProxy.length > 0 ? <p class="cps-cap cp3-roster-note">{ct('recheckProxy', { n: recheck.needsProxy.length })}</p> : null}
          </>
        ) : null}
        {locked ? <p class="cps-note cp3-roster-note">{ct('rosterLocked')}</p> : null}
        {error ? <CpError reason={error.reason} params={error.params} /> : null}
      </CpCard>
      {coach.mine && (coach.priv?.contactName || coach.priv?.contactPhone) ? (
        // 教練讀自己報的隊的聯絡資料（entryPrivate，Rules isCoachRegistrant）。沿用「目前人數」那列的 .cps-kv。
        <CpCard>
          <div data-coach-contact>
            <h2 class="cps-h">{ct('contactCard')}</h2>
            {coach.priv?.contactName ? <div class="cps-kv"><span>{ct('contact')}</span><span>{coach.priv.contactName}</span></div> : null}
            {coach.priv?.contactPhone ? <div class="cps-kv"><span>{ct('contactPhone')}</span><span>{coach.priv.contactPhone}</span></div> : null}
          </div>
        </CpCard>
      ) : null}
      <CpCard class="cp3-roster-list">
        <div class="cp3-roster-list__h">
          <h2 class="cps-h">{ct('players')}</h2>
          {canAdd ? (
            <div class="cps-btn2">
              <Button variant="secondary" size="sm" onClick={() => route(`/competitions/${cid}/entries/${enId}/add`)}>{ct('addPlayer')}</Button>
              {env.entryUnits?.members ? <Button variant="secondary" size="sm" onClick={() => setBulkOpen(true)}>{ct('bulkAdd')}</Button> : null}
            </div>
          ) : null}
        </div>
        <ul class="cps-list">
          {players.map((player) => (
            <PlayerRow
              key={player.id}
              player={player}
              canEdit={canEdit}
              canLeave={canLeave && isMine(player)}
              canRename={canRename(player)}
              busy={busy}
              acting={acting === `remove:${player.id}` ? 'remove' : acting === `leave:${player.id}` ? 'leave' : null}
              flagged={recheck?.needsProxy.includes(player.id) === true || missingReal.includes(player.id)}
              dupMark={isDup(player)}
              attn={attnOf(player)}
              onRemove={() => { void remove(player); }}
              onLeave={() => { void remove(player, true); }}
              onRename={() => { setRenaming(player); setNickDraft(player.nickname ?? ''); setNumDraft(player.number == null ? '' : String(player.number)); setRenameError(null); }}
              onEditPlayer={canEditPlayer ? () => openEdit(player) : undefined}
            />
          ))}
        </ul>
      </CpCard>
      {canAdd ? (
        <div class="cps-actions cp3-roster-act">
          {entry.rosterConfirmed ? (
            <Button variant="secondary" disabled={entry.status !== 'approved'} loading={acting === 'confirm'} onClick={() => { void unconfirm(); }}>{ct('unconfirmRoster')}</Button>
          ) : (
            <Button variant="primary" disabled={short || entry.status !== 'approved'} loading={acting === 'confirm'} onClick={() => { void confirm(); }}>{ct('confirmRoster')}</Button>
          )}
        </div>
      ) : null}
      {canJoin ? (
        <div class="cps-actions cp3-roster-act">
          {/* 代表這頁的主要動作是確認名單；自己登錄放次要鈕，不讓兩顆主要鈕疊在一起。一般成員仍是主要鈕。 */}
          <Button variant={canAdd ? 'secondary' : 'primary'} onClick={() => route(`/competitions/${cid}/entries/${enId}/join`)}>{ct('joinAction')}</Button>
        </div>
      ) : null}
      {/* 撤回報名：沿用刪除賽事的危險區外觀（置中、上面一條細線），放在最後。 */}
      {canWithdraw ? (
        <div class="cps-del-zone">
          <Button variant="danger" disabled={busy} loading={acting === 'withdraw'} onClick={() => { void withdraw(); }}>{ct('withdrawEntry')}</Button>
        </div>
      ) : null}
      {editing ? (
        <RosterEditSheet
          key={editing.id}
          ct={ct}
          cid={cid}
          player={editing}
          note={noteOf(editing)}
          hideNote={!noteReadable}
          fill={fillOf(editing)}
          save={(input) => env.actions.updateRosterPlayer(input)}
          onClose={() => setEditing(null)}
          onSaved={(note, filled) => {
            const plId = editing.id;
            setEditing(null);
            if (filled) refreshAttn();
            else if (note !== undefined && privates?.state === 'rows') {
              const rows = privates.rows.map((row) => row.id === plId ? { ...row, note } : row);
              privReq.current = Promise.resolve(rows);
              setPrivates({ state: 'rows', rows });
            }
            void reloadRoster();
          }}
        />
      ) : null}
      {bulkOpen && env.entryUnits?.members ? (
        <RosterBulkSheet
          ct={ct}
          cid={cid}
          enId={enId}
          teamId={entry.teamId}
          subgroupId={entry.subgroupId}
          units={env.entryUnits}
          loadInRoster={async () => {
            const rows = await readPrivates();
            return rows ? new Set(rows.flatMap((row) => (row.uid ? [row.uid] : []))) : null;
          }}
          rosterCount={players.length}
          rosterMax={max}
          ageRule={{ minAge: division.minAge, maxAge: division.maxAge }}
          bulkAdd={(input) => env.actions.bulkAddRoster(input)}
          onClose={() => setBulkOpen(false)}
          onDone={() => {
            setBulkOpen(false);
            refreshAttn();
            void reloadRoster(true);
          }}
          onGoProxy={() => { setBulkOpen(false); route(`/competitions/${cid}/entries/${enId}/add`); }}
        />
      ) : null}
      {renaming ? (
        <BottomSheet
          open
          title={ct('editPlayer')}
          busy={renameBusy}
          onClose={() => setRenaming(null)}
          footer={(
            <div class="cps-actions">
              <Button variant="secondary" onClick={() => setRenaming(null)}>{ct('cancel')}</Button>
              <Button variant="primary" loading={renameBusy} onClick={() => { void saveSelf(); }}>{ct('save')}</Button>
            </div>
          )}
        >
          <div class="cps-fields">
            <div class="cps-grid-nn">
              <Input
                label={ct('number')}
                type="number"
                value={numDraft}
                min={0}
                max={999}
                placeholder="—"
                error={renameError?.field === 'number' ? renameError.text : undefined}
                onValueChange={(v) => { setNumDraft(v); setRenameError(null); }}
              />
              <Input
                label={ct('nickname')}
                value={nickDraft}
                placeholder={renaming.originalName ?? renaming.displayName}
                maxLength={20}
                error={renameError?.field === 'nickname' ? renameError.text : undefined}
                onValueChange={(v) => { setNickDraft(v); setRenameError(null); }}
              />
            </div>
            {renameError && renameError.field !== 'number' && renameError.field !== 'nickname' ? <p class="cps-note cps-warn" role="alert">{renameError.text}</p> : null}
            <div class="cps-sub cpn-preview">
              {ct('publicShown')}
              {/* 未成年與舊列沒有原始暱稱：後端存成「暱稱，清空回遮罩名」、不帶第二段，預覽照這樣畫 */}
              <RosterNameTags row={{
                displayName: renaming.originalName ?? (nickDraft.trim() || renaming.displayName),
                originalName: renaming.originalName ?? null,
                nickname: nickDraft.trim() || null,
                role: renaming.role ?? null,
              }} />
            </div>
          </div>
        </BottomSheet>
      ) : null}
    </CpFrame>
  );
}

export default function RosterPage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  const enId = injected?.route?.enId ?? routed.params?.enId ?? '';
  if (injected) return <RosterView env={injected} cid={cid} enId={enId} />;
  return (
    <LiveBoundary>
      {(actor, repo) => (
        <RosterView env={{ actor, repo, actions: liveCpActions, route: { cid, enId }, clubKeys: loadClubMemberKeys, myRosterProfile: loadMyRosterProfile, entryUnits: liveEntryUnits }} cid={cid} enId={enId} />
      )}
    </LiveBoundary>
  );
}
