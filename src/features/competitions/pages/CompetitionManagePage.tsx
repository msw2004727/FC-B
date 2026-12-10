// 主辦管理：待審／已核准／已拒絕。審核、繳費、鎖定只給主辦方或管理員。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { ctOrKey, useCompetitionsT, type CompetitionsT } from '../i18n';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { PageSpinner } from '@/ui/PageSpinner';
import { RadioGroup } from '@/ui/RadioGroup';
import { Switch } from '@/ui/Switch';
import { Tabs } from '@/ui/Tabs';
import { Textarea } from '@/ui/Textarea';
import { canEditCompetition, canHostOrCo, canManageCompetition, canUnlockRosters, isCpAdmin } from '../access';
import { contactNoteProblem } from '../data/flex-schedule';
import { clipCodePoints, formatFee, isFreeFee } from '../format';
import { liveCpActions } from '../actions';
import { representativeClubs } from '../rep-clubs';
import type { CpBundle, CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { LiveBoundary } from '../live';
import { buildPaymentInput, buildReviewInput } from '../payload';
import { CP_READ_LIMIT, type CompetitionCategory, type DivisionDoc, type EntryDoc, type EntryPrivateDoc, type PaymentStatus } from '../data/types';
import { rememberCompName } from '../data/comp-name-hint';
import { splitCount } from '../data/host-board';
import { dangerConfirm } from '../ui/danger-confirm';
import { CpError, CpLoadFailed, errorOf, loadFailOf } from '../ui/feedback';
import { PayButton } from '../ui/fields';
import { AlertIcon, CpCard, CpFrame, CpI18nPending, NextIcon } from '../ui/shell';
import { MoreMenu, type MoreMenuItem } from '../ui/more-menu';
import { hostNavItems } from '../ui/host-nav';
import { StatusTag } from '../ui/status-tag';
import { CoverField, type CoverShown } from '../ui/cover-field';
import { coverInput, shownCover } from '../data/cover';
import { toast } from '@/ui/Toast';
import { hasLegacySchedule, lockBlocked, lockReadiness, pendingDrawCount, withDivisionName } from '../data/slot-lock';
import { ContinueDraw } from '../ui/continue-draw';
import { defaultEntryTab, type EntryTab } from '../data/entry-tab';
import { rosterAttnCounts, type RosterAttnCounts } from '../data/roster-attn';

const INFO_TOGGLE_ID = 'cp-comp-info-toggle';
const INFO_PANEL_ID = 'cp-comp-info';

async function loadManage(env: CpInjectedEnv, cid: string): Promise<CpBundle> {
  const uid = env.actor.uid;
  const [competition, divisions, entries, staff] = await Promise.all([
    env.repo.getCompetition(cid),
    env.repo.listDivisions(cid),
    env.repo.listEntries(cid),
    uid ? env.repo.getStaff(cid, uid) : Promise.resolve(null),
  ]);
  const manage = competition ? canManageCompetition({
    staffRoles: staff?.roles ?? [],
    hostType: competition.hostType,
    hostTeamId: competition.hostTeamId,
    repClubIds: representativeClubs(env.actor).map((club) => club.id),
    isAdmin: isCpAdmin(env.actor.role),
  }) : false;
  const privates = manage ? await readPrivates(env, cid) : [];
  return { competition, divisions, entries, roster: [], privates, staff };
}

/**
 * 私有報名資料。前端的可管理判定與 Rules（俱樂部代表鏡像、token 角色）可能暫時不一致，
 * 這時被拒只當成沒有私有資料，不把讀得到的公開賽事當成不公開；不公開只看根文件那批讀取。
 */
async function readPrivates(env: CpInjectedEnv, cid: string): Promise<EntryPrivateDoc[]> {
  try {
    return await env.repo.listEntryPrivate(cid, null);
  } catch (err) {
    if (loadFailOf(err) === 'hidden') return [];
    throw err;
  }
}

function payLabel(ct: CompetitionsT, status: PaymentStatus): string {
  if (status === 'paid') return ct('paid');
  if (status === 'refunded') return ct('refunded');
  return ct('unpaid');
}

function privateOf(rows: readonly EntryPrivateDoc[], entry: EntryDoc): EntryPrivateDoc | null {
  return rows.find((row) => row.id === entry.id) ?? rows.find((row) => row.teamId === entry.teamId) ?? null;
}

function ManageView({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const [bundle, setBundle] = useState<CpBundle | null>(env.bundle ?? null);
  const [phase, setPhase] = useState(env.bundle ? 'ready' : 'loading');
  // 全部組別已排場數（組別文件已讀到的 schedule.matchCount，0 額外讀）。
  const schedTotal = (bundle?.divisions ?? []).reduce((sum, division) => sum + (division.scheduledMatches ?? 0), 0);
  // 籤位模型 S2（設計書 sched-slot §2.4、§6）：只有舊賽程（沒有 schedule.mode）的組解鎖才清空賽程、沿用 1L 確認並帶 clearSchedule；
  // 全部是籤位模式時解鎖只清對戰隊伍。
  const legacySched = hasLegacySchedule(bundle?.divisions ?? []);
  // null＝還沒決定：第一次載入完照 defaultEntryTab 定一次（取代原本固定停待審，站長 12-09）。
  const [tab, setTab] = useState<EntryTab | null>(() => {
    if (env.preview?.unlockOpen || env.preview?.lockDialog) return 'approved';
    return env.preview?.manageTab ?? null;
  });
  const [rejectId, setRejectId] = useState<string | null>(env.preview?.rejectOpen ? 'pending' : null);
  const [rejectReason, setRejectReason] = useState('');
  const [unlockOpen, setUnlockOpen] = useState(env.preview?.unlockOpen === true);
  const [unlockReason, setUnlockReason] = useState('');
  const [error, setError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [rejectError, setRejectError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [unlockError, setUnlockError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [busy, setBusy] = useState(false);
  // 底部「預貼籤位」清單開著哪一隊（enId）；null＝關著
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  // 送出中的是哪一顆（approve:<enId>／paid:<enId>／lock／contact）：只讓那顆轉圈；ref 擋重繪前的連點
  const [acting, setActingState] = useState<string | null>(null);
  const actingRef = useRef(false);
  function setActing(next: string | null): void {
    actingRef.current = next !== null;
    setActingState(next);
  }
  // 聯絡文字儲存用 lock。只看 busy 的話，連點會在重繪前再送一次。
  const contactLock = useRef(false);
  const [category, setCategory] = useState<CompetitionCategory>(env.bundle?.competition?.category ?? 'league');
  const [contactDraft, setContactDraft] = useState(env.bundle?.competition?.contactNote ?? '');
  // 站長「畫面要簡潔」：賽事分類與聯絡文字預設收成一顆按鈕，點了才展開；聯絡文字儲存成功後收回。
  const [infoOpen, setInfoOpen] = useState(false);
  // 剛上傳的封面：本機預覽，網址相同時直接顯示，不再下載一次。
  const [coverLocal, setCoverLocal] = useState<CoverShown | null>(null);
  // 封面上傳／儲存中：面板不能收（收起來封面欄會卸載，上傳完就不會存、留孤兒圖）。ref 給 saveContact await 之後讀最新值。
  const [coverBusy, setCoverBusyState] = useState(false);
  const coverBusyRef = useRef(false);
  const infoFocus = useRef<string | null>(null);
  const now = env.now ?? Date.now();
  const repKey = representativeClubs(env.actor).map((club) => club.id).join('\n');

  useEffect(() => {
    const target = infoFocus.current;
    infoFocus.current = null;
    if (target) document.querySelector<HTMLElement>(target)?.focus();
  }, [infoOpen]);

  function setCoverBusy(next: boolean): void {
    coverBusyRef.current = next;
    setCoverBusyState(next);
  }

  function toggleInfo(next: boolean): void {
    if (!next && coverBusyRef.current) return;
    // 封面欄的選檔 input 是隱藏的，聚焦跳過它（照舊落在分類第一個選項）。
    infoFocus.current = next ? `#${INFO_PANEL_ID} input:not([hidden])` : `#${INFO_TOGGLE_ID}`;
    setInfoOpen(next);
  }

  useEffect(() => {
    if (env.bundle) return;
    let alive = true;
    void loadManage(env, cid).then((next) => {
      if (!alive) return;
      setBundle(next);
      setPhase(next.competition ? 'ready' : 'error');
    }).catch((err: unknown) => {
      if (alive) setPhase(loadFailOf(err));
    });
    return () => {
      alive = false;
    };
    // repClubs 晚到要補讀 entryPrivate，否則繳費、拒絕原因、聯絡人是空的。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.actor.uid, env.actor.role, env.bundle, repKey]);

  const compName = bundle?.competition?.name;
  useEffect(() => {
    // 頁首賽事名小字：記下來給人員、指派頁用（不為名稱多讀）。
    if (compName) rememberCompName(cid, compName);
  }, [cid, compName]);

  useEffect(() => {
    const next = bundle?.competition?.category;
    if (next) setCategory(next);
  }, [bundle?.competition?.category]);

  useEffect(() => {
    setContactDraft(bundle?.competition?.contactNote ?? '');
  }, [bundle?.competition?.contactNote]);

  const competition = bundle?.competition;
  const hostInput = competition ? {
    staffRoles: bundle?.staff?.roles ?? [],
    hostType: competition.hostType,
    hostTeamId: competition.hostTeamId,
    repClubIds: representativeClubs(env.actor).map((club) => club.id),
    isAdmin: isCpAdmin(env.actor.role),
  } : null;
  const manage = hostInput ? canManageCompetition(hostInput) : false;
  // 俱樂部目前代表也算（後端 hostAccess）。
  const hostOps = hostInput ? canHostOrCo(hostInput) : false;
  const locked = competition?.rostersLockedAt != null;
  const entries = bundle?.entries ?? [];
  const pending = entries.filter((entry) => entry.status === 'pending');
  const approved = entries.filter((entry) => entry.status === 'approved');
  const rejected = entries.filter((entry) => entry.status === 'rejected');
  // 還沒定分頁時照目前數字算（第一次畫面不閃）；下面的 effect 把它固定下來，之後資料更新不再跳。
  const shownTab: EntryTab = tab ?? defaultEntryTab({ pending: pending.length, approved: approved.length, rejected: rejected.length });
  // 與名單頁一致：主辦鎖定名單後一律算已確認（只是標示，不改資料）。
  const unconfirmed = approved.filter((entry) => !entry.rosterConfirmed && !locked).length;
  // 全部已確認時不再寫「還有 0 隊尚未確認」。
  const lockKey = unconfirmed === 0 ? 'lockConfirmAll' : 'lockConfirm';
  // 籤位模型 S2：鎖定前提（沒有待審、每組核准數＝上限；空組與上限超過 16 只提示，顧問 §3.1132），與「繼續抽籤」的組數。
  const ready = lockReadiness(bundle?.divisions ?? [], pending.length);
  const drawLeft = pendingDrawCount(locked, bundle?.divisions ?? []);

  useEffect(() => {
    if (!env.preview?.lockDialog || !cpDict.ct) return;
    void dangerConfirm(cpDict.ct(lockKey, { n: unconfirmed }), {
      okText: cpDict.ct('lock'),
      danger: true,
    });
    // 只為截圖把確認框打開，不在這裡鎖定。字典晚到時補開一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cpDict.ct]);

  useEffect(() => {
    if (env.preview?.rejectOpen && rejectId === 'pending' && pending[0]) {
      setRejectId(pending[0].id);
      setTab('pending');
    }
  }, [env.preview?.rejectOpen, pending, rejectId]);

  useEffect(() => {
    if (tab === null && competition) setTab(shownTab);
  }, [tab, competition, shownTab]);

  // 主辦審核看批量加入的提醒（站長 12-09：全部只提醒、主辦看得到）：只在待審分頁、只讀有名單的待審隊，各讀一次；讀不到就不寫。
  const [attnByEntry, setAttnByEntry] = useState<Record<string, RosterAttnCounts>>({});
  const attnAsked = useRef(new Set<string>());
  const attnWant = manage && shownTab === 'pending' && !!env.repo.listRosterPrivateOfEntry
    ? pending.filter((entry) => entry.rosterCount > 0 && !attnAsked.current.has(entry.id))
    : [];
  const attnWantKey = attnWant.map((entry) => entry.id).join(',');
  useEffect(() => {
    const read = env.repo.listRosterPrivateOfEntry;
    if (!read || attnWant.length === 0) return;
    for (const entry of attnWant) {
      attnAsked.current.add(entry.id);
      const requireRealName = bundle?.divisions.find((row) => row.dvId === entry.dvId)?.requireRealName === true;
      void read.call(env.repo, cid, entry.id, entry.teamId).then(
        (rows) => setAttnByEntry((prev) => ({ ...prev, [entry.id]: rosterAttnCounts(rows, { requireRealName }) })),
        () => undefined,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attnWantKey]);

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  if (phase === 'loading') return <div class="cps-root"><PageSpinner /></div>;
  if (!competition) {
    return <CpLoadFailed title={ct('manageTitle')} fail={phase === 'hidden' ? 'hidden' : 'error'} />;
  }

  const rejectEntry = entries.find((entry) => entry.id === rejectId) ?? null;
  // 組別名稱：先找現存組別；找不到時退回 removedDivisions 的名稱；仍沒有就顯示「已移除的組別」。
  const divisionName = (dvId: string): string => {
    if (!bundle) return '';
    const active = bundle.divisions.find((row) => row.dvId === dvId)?.name;
    if (active) return active;
    const removed = bundle.competition?.removedDivisions?.find((row) => row.dvId === dvId)?.name;
    if (removed) return removed;
    return ct('divRemoved');
  };
  const divisionOf = (dvId: string): DivisionDoc | undefined => bundle?.divisions.find((row) => row.dvId === dvId);

  async function approve(enId: string): Promise<void> {
    if (!manage || busy || actingRef.current) return;
    setActing(`approve:${enId}`);
    setBusy(true);
    setError(null);
    try {
      await env.actions.review(buildReviewInput({ cid, enId, decision: 'approve' }));
      setBundle((prev) => {
        if (!prev) return prev;
        const entry = prev.entries.find((row) => row.id === enId);
        return {
          ...prev,
          entries: prev.entries.map((row) => row.id === enId ? { ...row, status: 'approved' } : row),
          divisions: prev.divisions.map((division) => (
            entry && division.dvId === entry.dvId
              ? { ...division, approvedCount: division.approvedCount + 1 }
              : division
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

  async function reject(): Promise<void> {
    if (!manage || !rejectEntry) return;
    const reason = rejectReason.trim();
    const reasonLen = [...reason].length;
    if (!reason) {
      setRejectError({ reason: 'FIELD_REQUIRED' });
      return;
    }
    if (reasonLen < 2 || reasonLen > 200) {
      setRejectError({ reason: 'FIELD_LENGTH', params: { min: 2, max: 200 } });
      return;
    }
    setBusy(true);
    setRejectError(null);
    try {
      await env.actions.review(buildReviewInput({ cid, enId: rejectEntry.id, decision: 'reject', reason }));
      setBundle((prev) => prev ? {
        ...prev,
        entries: prev.entries.map((row) => row.id === rejectEntry.id ? { ...row, status: 'rejected' } : row),
        privates: prev.privates.map((row) => row.id === rejectEntry.id || row.teamId === rejectEntry.teamId
          ? { ...row, reviewNote: reason }
          : row),
      } : prev);
      setRejectId(null);
      setRejectReason('');
      setRejectError(null);
    } catch (err) {
      setRejectError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function markPaid(entry: EntryDoc, paid: boolean): Promise<void> {
    if (!manage || busy || actingRef.current) return;
    setActing(`paid:${entry.id}`);
    setBusy(true);
    setError(null);
    try {
      await env.actions.setPaymentStatus(buildPaymentInput({ cid, enId: entry.id, paid }));
      setBundle((prev) => {
        if (!prev) return prev;
        const status: PaymentStatus = paid ? 'paid' : 'none';
        const exists = prev.privates.some((row) => row.id === entry.id || row.teamId === entry.teamId);
        const privates = exists
          ? prev.privates.map((row) => row.id === entry.id || row.teamId === entry.teamId
            ? { ...row, paymentStatus: status }
            : row)
          : [...prev.privates, {
            id: entry.id,
            teamId: entry.teamId,
            contactName: null,
            contactPhone: null,
            paymentStatus: status,
            reviewNote: null,
          } as EntryPrivateDoc];
        return { ...prev, privates };
      });
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setActing(null);
      setBusy(false);
    }
  }

  /** SLOTS_UNFILLED 只帶 dvId：補上組別名稱再顯示。 */
  function lockError(err: unknown): void {
    const info = errorOf(err);
    setError(info.reason === 'SLOTS_UNFILLED' ? { ...info, params: withDivisionName(info.params, bundle?.divisions ?? []) } : info);
  }

  async function lock(): Promise<void> {
    if (!manage || busy || locked || lockBlocked(ready)) return;
    // 危險確認框：「鎖定」紅框，預設焦點在「取消」（顧問 §3.465）。
    const ok = await dangerConfirm(ct(lockKey, { n: unconfirmed }), {
      okText: ct('lock'),
      danger: true,
    });
    if (!ok || actingRef.current) return;
    setActing('lock');
    setBusy(true);
    setError(null);
    try {
      // 籤位模型 S2：鎖定＝抽籤補位（後端逐組交易）。成功後重讀賽事與組別，拿到各組補位結果。
      await env.actions.lockRosters({ cid });
      setBundle((prev) => prev && prev.competition ? {
        ...prev,
        competition: { ...prev.competition, rostersLockedAt: now },
      } : prev);
      await refreshLock();
    } catch (err) {
      lockError(err);
      // 可能已鎖定、部分組待抽籤（中途失敗）：重讀，畫面改顯示「繼續抽籤」。
      await refreshLock();
    } finally {
      setActing(null);
      setBusy(false);
    }
  }

  /** 已鎖定但還有組待抽籤：再呼叫 lockRosters 接續補位（已補好的組不重抽）。 */
  async function continueDraw(): Promise<void> {
    if (!manage || busy || actingRef.current) return;
    setActing('draw');
    setBusy(true);
    setError(null);
    try {
      await env.actions.lockRosters({ cid });
    } catch (err) {
      lockError(err);
    } finally {
      await refreshLock();
      setActing(null);
      setBusy(false);
    }
  }

  /** 解鎖失敗後重讀賽事與組別（2 讀起，0 額外寫）。讀不到就維持畫面，後端仍會自己擋。 */
  async function refreshLock(): Promise<void> {
    try {
      const [nextComp, nextDivs] = await Promise.all([env.repo.getCompetition(cid), env.repo.listDivisions(cid)]);
      if (!nextComp) return;
      setBundle((prev) => (prev ? { ...prev, competition: nextComp, divisions: nextDivs } : prev));
    } catch {
      // 維持畫面
    }
  }

  async function unlock(): Promise<void> {
    const reason = unlockReason.trim();
    const reasonLen = [...reason].length;
    if (!reason) {
      setUnlockError({ reason: 'FIELD_REQUIRED' });
      return;
    }
    if (reasonLen < 2 || reasonLen > 200) {
      setUnlockError({ reason: 'FIELD_LENGTH', params: { min: 2, max: 200 } });
      return;
    }
    setBusy(true);
    setUnlockError(null);
    try {
      // 舊賽程（排賽程 1L）：解鎖會清空舊模式組的賽程（彈窗已說明），帶 clearSchedule；沒帶而有舊賽程，後端回 SCHEDULE_EXISTS。
      // 籤位模式的組只清對戰隊伍，場數不變、改回待抽籤。
      const clearing = legacySched;
      await env.actions.unlockRosters(clearing ? { cid, reason, clearSchedule: true } : { cid, reason });
      setBundle((prev) => prev && prev.competition ? {
        ...prev,
        competition: { ...prev.competition, rostersLockedAt: null },
        divisions: prev.divisions.map((division) => {
          if (division.slotMode === true) return { ...division, slotDrawn: false };
          return clearing ? { ...division, scheduledMatches: 0 } : division;
        }),
      } : prev);
      setUnlockOpen(false);
      setUnlockReason('');
      setUnlockError(null);
    } catch (err) {
      setUnlockError(errorOf(err));
      // 可能清到一半（仍鎖定、部分組別已清）或別人剛產生賽程：重讀賽事與組別，彈窗照最新場數說明。
      void refreshLock();
    } finally {
      setBusy(false);
    }
  }

  async function saveContact(): Promise<void> {
    if (!hostOps || contactLock.current) return;
    const problem = contactNoteProblem(contactDraft);
    if (problem) {
      setError({ reason: problem, params: problem === 'FIELD_LENGTH' ? { min: 1, max: 60 } : undefined });
      return;
    }
    const text = contactDraft.trim();
    contactLock.current = true;
    setActing('contact');
    setBusy(true);
    setError(null);
    try {
      await env.actions.update({ cid, contactNote: text ? text : null });
      setBundle((current) => (current?.competition ? {
        ...current,
        competition: { ...current.competition, contactNote: text || null },
      } : current));
      toggleInfo(false);
    } catch (err) {
      setError(errorOf(err));
    } finally {
      contactLock.current = false;
      setActing(null);
      setBusy(false);
    }
  }

  /** 封面換新或移除：按下去直接存（同分類）。失敗丟回 CoverField，錯誤畫在封面那一格、畫面維持原本的封面。 */
  async function saveCover(next: CoverShown | null): Promise<void> {
    await env.actions.update({ cid, cover: next ? coverInput(next) : null });
    setCoverLocal(next);
    setBundle((current) => current?.competition ? {
      ...current,
      competition: { ...current.competition, cover: next ? coverInput(next) : null },
    } : current);
    toast.show({ message: ct(next ? 'coverSaved' : 'coverRemoved') });
  }

  async function saveCategory(next: CompetitionCategory): Promise<void> {
    if (!manage || busy || next === category) return;
    const prev = category;
    setCategory(next);
    setBusy(true);
    setError(null);
    try {
      await env.actions.update({ cid, category: next });
      setBundle((current) => current?.competition ? {
        ...current,
        competition: { ...current.competition, category: next },
      } : current);
    } catch (err) {
      setCategory(prev);
      setError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  // 封面欄：下架時主辦看不到也改不了（後端非管理員回 COMPETITION_HIDDEN），管理員照畫；
  // 已結束／已取消只能移除，沒封面就不畫這一格。
  const isAdmin = isCpAdmin(env.actor.role);
  const coverNow = shownCover(competition, isAdmin);
  const coverClosed = competition.status === 'cancelled' || competition.endedAt != null;
  // 下架時主辦操作只留管理員（後端 lockRosters／unlockRosters／setPaymentStatus／update：hidden 且非管理員回 COMPETITION_HIDDEN，#14）。
  const hiddenBlock = competition.hidden && !isAdmin;
  // 審核走 assertRosterPhase：下架時連管理員也會被拒（#14）。
  // 籤位模型 S2-A7（顧問 §3.1133）：已鎖定時後端擋（ROSTERS_LOCKED），不畫審核鈕，改寫狀態。
  // 顧問 §3.1140：已開賽、名單未鎖時後端只放行「拒絕待審」（否則待審卡住鎖定），只畫拒絕鈕。
  const started = now >= competition.firstMatchAt;
  // 已結束、已取消（開賽後）後端回 COMPETITION_CLOSED／NOT_OPEN：照舊寫「賽事已開始」，不畫拒絕鈕（外部 AI 審 P2）。
  const reviewClosed = locked ? 'reason.ROSTERS_LOCKED' : started && coverClosed ? 'reason.COMPETITION_STARTED' : null;
  const canReview = manage && !competition.hidden && reviewClosed == null;
  const rejectOnly = canReview && started;

  // 預貼籤位（計畫書 cp-slot-preassign §4）：鎖定前、首場前，主辦在已核准卡片指定籤位；鎖定時指定的隊直接排入、其餘抽籤
  /** 這組可不可以預貼：能審核、未開賽、2～16 隊、不是舊賽程、沒在刪組。 */
  function slotPickable(dv: DivisionDoc | undefined): dv is DivisionDoc {
    return !!dv && canReview && !started && dv.maxTeams >= 2 && dv.maxTeams <= 16
      && !((dv.scheduledMatches ?? 0) > 0 && dv.slotMode !== true) && dv.removingAt !== true;
  }
  /** 這組目前的預貼籤位（只認同組已核准的隊、籤位在 1..上限；其他當空位）。 */
  function slotOwners(dv: DivisionDoc): Map<number, EntryDoc> {
    const map = new Map<number, EntryDoc>();
    for (const [key, id] of Object.entries(dv.preSlots ?? {})) {
      const n = Number(key);
      const row = approved.find((entry) => entry.id === id && entry.dvId === dv.dvId);
      if (row && Number.isInteger(n) && n >= 1 && n <= dv.maxTeams && !map.has(n)) map.set(n, row);
    }
    return map;
  }
  function slotOf(dv: DivisionDoc, enId: string): number | null {
    for (const [n, row] of slotOwners(dv)) if (row.id === enId) return n;
    return null;
  }

  async function pickSlot(entry: EntryDoc, target: number | null): Promise<void> {
    const division = divisionOf(entry.dvId);
    if (!manage || !slotPickable(division) || busy || actingRef.current) return;
    const mine = slotOf(division, entry.id);
    if (target === mine) { setSheetFor(null); return; }
    if (target !== null) {
      const other = slotOwners(division).get(target);
      if (other) {
        const ok = mine !== null
          ? await dangerConfirm(ct('preSlotSwapAsk', { a: mine, an: entry.name, b: target, bn: other.name }), { okText: ct('slotSwapOk'), danger: true })
          : await dangerConfirm(ct('preSlotTakeAsk', { b: target, bn: other.name, an: entry.name }), { okText: ct('preSlotTakeOk'), danger: true });
        if (!ok || actingRef.current) return;
      }
    }
    setActing(`slot:${entry.id}`);
    setBusy(true);
    setError(null);
    try {
      const res = await env.actions.assignSlot({ cid, dvId: division.dvId, enId: entry.id, slot: target, ver: division.preSlotsVer ?? 0 });
      setSheetFor(null);
      setBundle((prev) => prev ? {
        ...prev,
        divisions: prev.divisions.map((row) => row.dvId === res.dvId
          ? { ...row, preSlots: res.preSlots, preSlotsVer: res.ver }
          : row),
      } : prev);
    } catch (err) {
      setSheetFor(null);
      const info = errorOf(err);
      setError(info);
      if (info.reason === 'PRESLOT_CHANGED') await refreshLock();
    } finally {
      setActing(null);
      setBusy(false);
    }
  }

  async function revert(entry: EntryDoc): Promise<void> {
    if (!manage || busy || actingRef.current) return;
    const from = entry.status;
    const division = divisionOf(entry.dvId);
    const slot = from === 'approved' && division ? slotOf(division, entry.id) : null;
    const message = from === 'approved'
      ? (slot != null ? ct('unapproveAskSlot', { name: entry.name, n: slot }) : ct('unapproveAsk', { name: entry.name }))
      : ct('unrejectAsk', { name: entry.name });
    const ok = await dangerConfirm(message, { okText: ct('revertOk'), danger: true });
    if (!ok || actingRef.current) return;
    setActing(`revert:${entry.id}`);
    setBusy(true);
    setError(null);
    try {
      await env.actions.revertReview({ cid, enId: entry.id });
      setBundle((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          entries: prev.entries.map((row) => row.id === entry.id
            ? { ...row, status: 'pending', ...(from === 'rejected' ? { rosterCount: 0 } : {}) }
            : row),
          divisions: prev.divisions.map((row) => {
            if (row.dvId !== entry.dvId) return row;
            if (from === 'approved') {
              const pre = row.preSlots ?? {};
              const nextPre: Record<string, string> = {};
              let dropped = false;
              for (const [k, id] of Object.entries(pre)) {
                if (id === entry.id) dropped = true;
                else nextPre[k] = id;
              }
              return {
                ...row,
                approvedCount: Math.max(0, row.approvedCount - 1),
                ...(dropped ? { preSlots: nextPre, preSlotsVer: (row.preSlotsVer ?? 0) + 1 } : {}),
              };
            }
            return { ...row, entryCount: row.entryCount + 1 };
          }),
          // 只清這一隊的拒絕原因（privateOf：先認 enId，舊資料才退回 teamId），不動同俱樂部其他組（審查 P3）
          privates: from === 'rejected'
            ? (() => {
              const target = privateOf(prev.privates, entry);
              return prev.privates.map((row) => row === target ? { ...row, reviewNote: null } : row);
            })()
            : prev.privates,
        };
      });
      toast.show({ message: ct('revertDone', { name: entry.name }) });
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setActing(null);
      setBusy(false);
    }
  }

  // 分類與聯絡文字走 update：已結束／已取消回 COMPETITION_CLOSED（#17），下架非管理員回 COMPETITION_HIDDEN。
  const infoEditable = !coverClosed && !hiddenBlock;
  const coverField = manage && !(competition.hidden && !isAdmin) && (!coverClosed || coverNow) ? (
    <CoverField
      ct={ct}
      value={coverNow ? (coverLocal?.url === coverNow.url ? coverLocal : coverNow) : null}
      upload={env.coverUpload}
      removeOnly={coverClosed}
      onBusyChange={setCoverBusy}
      onChange={saveCover}
    />
  ) : null;

  const showUnlock = !hiddenBlock && competition.status === 'published' && canUnlockRosters({
    locked,
    canManage: manage,
    isAdmin: isCpAdmin(env.actor.role),
    firstMatchAt: competition.firstMatchAt,
    now,
  });

  // 卡片頂部第一行：隊名太長省略（省略號只在最內層的 span，連結的點擊區才不會被裁掉，3.15）。
  const teamName = (name: string): JSX.Element => <span class="cph-nm">{name}</span>;

  const pendingPanel = (
    <div class="cps-stack" style="margin-top:12px">
      {pending.map((entry) => {
        const priv = privateOf(bundle?.privates ?? [], entry);
        return (
          <CpCard key={entry.id} class="cph-team">
            <div class="cps-head-row">
              <h3 class="cps-h">{teamName(entry.name)}</h3>
              {entry.fixNeeded === true && !entry.rosterConfirmed ? <StatusTag kind="neutral" label={ct('needsFix')} /> : null}
            </div>
            {/* 隊卡緊湊化（站長 12-09）：聯絡人併進副標；拒絕（紅字、最左）｜核准（最右）同一條細列 */}
            <p class="cps-sub">{divisionName(entry.dvId)}{priv?.contactName ? <>・{ct('contact')} {priv.contactName}</> : null}</p>
            {attnByEntry[entry.id]?.ageMismatch || attnByEntry[entry.id]?.minorPending || attnByEntry[entry.id]?.realNameMissing ? (
              <div class="cph-tags" data-host-attn>
                {attnByEntry[entry.id]!.ageMismatch > 0 ? <StatusTag kind="neutral" class="cps-attn-chip" label={ct('hostAttnAge', { count: attnByEntry[entry.id]!.ageMismatch })} /> : null}
                {attnByEntry[entry.id]!.minorPending > 0 ? <StatusTag kind="neutral" class="cps-attn-chip" label={ct('hostAttnMinor', { count: attnByEntry[entry.id]!.minorPending })} /> : null}
                {attnByEntry[entry.id]!.realNameMissing > 0 ? <StatusTag kind="neutral" class="cps-attn-chip" label={ct('hostAttnRealName', { count: attnByEntry[entry.id]!.realNameMissing })} /> : null}
              </div>
            ) : null}
            {rejectOnly ? <p class="cps-cap" data-reject-only>{ct('reviewRejectOnly')}</p> : null}
            {canReview ? (
              <div class="cph-strip">
                <Button variant="danger" size="sm" onClick={() => { setRejectError(null); setRejectId(entry.id); }}>{ct('reject')}</Button>
                {rejectOnly ? null : (
                  <Button variant="primary" size="sm" class="cph-last" disabled={busy} loading={acting === `approve:${entry.id}`} onClick={() => { void approve(entry.id); }}>{ct('approve')}</Button>
                )}
              </div>
            ) : manage && reviewClosed ? <p class="cps-cap" data-review-closed>{ct(reviewClosed)}</p> : null}
          </CpCard>
        );
      })}
      {/* s4b-mempty（本頁三處）：樣式在 step4b.css，靠同一支 entry CSS 才套得到；上線後併範圍時收進 .d2- */}
      {pending.length === 0 ? <CpCard><p class="s4b-mempty">{ct('pendingEmpty')}</p></CpCard> : null}
    </div>
  );

  const approvedPanel = (
    <div class="cps-stack" style="margin-top:12px">
      {approved.map((entry) => {
        const division = divisionOf(entry.dvId);
        const priv = privateOf(bundle?.privates ?? [], entry);
        const pay = payLabel(ct, priv?.paymentStatus ?? 'none');
        // 報名費、繳費標籤、標示已繳費只限俱樂部主辦（顧問 §3.257）
        const club = competition?.hostType === 'club';
        // 站長 12-09：該隊所屬組別免費（isFreeFee，與畫面顯示「免費」同一個判斷）時不顯示繳費標籤與「標示已繳費」開關；只藏顯示，資料不動
        const paying = club && division !== undefined && !isFreeFee(division.feePerTeam);
        // 預貼籤位（計畫書 cp-slot-preassign §4）：可選時畫可點標籤；已鎖定且已補位時顯示唯讀籤位
        const pickable = !locked && slotPickable(division);
        const preSlot = pickable && division !== undefined ? slotOf(division, entry.id) : null;
        const canUnapprove = canReview && !started;
        // 隊卡緊湊化（站長 12-09 選定）：三行。①隊名 ＞｜⋮（取消核准，同賽程管理每場的 ⋮）②組別・人數・費用
        // ③名單、籤位標籤｜已繳費開關｜線上支付（未開放）（收費組才有，360 寬放不下時自己換到下一列）。
        // 繳費狀態看開關；只有已退費開關表達不了，才另掛標籤。
        return (
          <CpCard key={entry.id} class="cph-team">
            <div class="cps-head-row">
              <h3 class="cps-h">
                <a class="cps-link cph-name" href={`/competitions/${cid}/entries/${entry.id}`} onClick={(event) => { event.preventDefault(); event.stopPropagation(); route(`/competitions/${cid}/entries/${entry.id}`); }}>
                  {teamName(entry.name)}
                  <NextIcon />
                </a>
              </h3>
              {canUnapprove ? (
                <span class="cph-mmore">
                  <MoreMenu
                    label={`${ct('more')}：${ct('unapprove')}・${entry.name}`}
                    items={[{ key: 'unapprove', label: ct('unapprove'), danger: true, onSelect: () => { void revert(entry); } }]}
                  />
                </span>
              ) : null}
            </div>
            <p class="cps-sub">{divisionName(entry.dvId)}・<span class="cps-vh">{ct('rosterPeople')} </span><span>{ct('rosterCount', { n: entry.rosterCount, max: division?.rosterMax ?? 0, min: division?.rosterMin ?? 0 })}</span>{division && club ? <>・{formatFee(division.feePerTeam, ct('feeFree'))}</> : null}</p>
            <div class="cph-tags">
              {locked
                ? <StatusTag kind="neutral" label={ct('rosterLockedTag')} />
                : entry.rosterConfirmed
                  ? <StatusTag kind="neutral" label={ct('rosterConfirmed')} />
                  : <StatusTag kind="neutral" label={ct('rosterUnconfirmed')} />}
              {entry.fixNeeded === true && !entry.rosterConfirmed ? <StatusTag kind="neutral" label={ct('needsFix')} /> : null}
              {pickable ? (
                <button
                  type="button"
                  class="ui-badge ui-badge--neutral ui-badge--soft ui-badge--sm d2-tag d2-tag--neutral cph-pslot"
                  data-set={preSlot != null ? '' : undefined}
                  data-none={preSlot == null ? '' : undefined}
                  aria-haspopup="dialog"
                  disabled={busy}
                  onClick={() => setSheetFor(entry.id)}
                >
                  <span class="ui-text ui-badge__label">{preSlot != null ? ct('sideSlot', { n: preSlot }) : ct('preSlotNone')}</span>
                </button>
              ) : null}
              {locked && division?.slotDrawn && (division.drawSlots ?? []).includes(entry.id)
                ? <StatusTag kind="neutral" label={ct('sideSlot', { n: (division.drawSlots ?? []).indexOf(entry.id) + 1 })} />
                : null}
              {manage && paying && priv?.paymentStatus === 'refunded' ? <StatusTag kind="neutral" label={pay} /> : null}
              {manage && paying && !hiddenBlock ? (
                <Switch
                  class="cph-switch cph-last"
                  label={ct('paid')}
                  checked={priv?.paymentStatus === 'paid'}
                  disabled={busy}
                  loading={acting === `paid:${entry.id}`}
                  onCheckedChange={(checked) => { void markPaid(entry, checked); }}
                />
              ) : null}
              {paying ? <PayButton /> : null}
            </div>
          </CpCard>
        );
      })}
      {approved.length === 0 ? <CpCard><p class="s4b-mempty">{ct('approvedEmpty')}</p></CpCard> : null}
      {/* 鎖定只在已發布（後端 lockRosters COMPETITION_NOT_OPEN，#6）、下架只留管理員（#14）。
          籤位模型 S2：鎖定時抽籤補位；有待審或核准數不足時停用並寫原因，空組與上限超過 16 只提示（顧問 §3.1132） */}
      {manage && !locked && competition.status === 'published' && !hiddenBlock ? (
        /* cp-host 第 3 批：鎖定區改成卡內 checklist（灰字＋右側「尚未完成」標籤），紅字只留給錯誤；長組名前半可換行、後半句（.cph-nw）整塊換行 */
        <CpCard>
          <div data-lock-hints>
            <p class="cps-cap">{ct('lockDrawHint')}</p>
            {ready.pending > 0 ? (
              <div class="cph-chk"><p class="cps-cap" data-lock-block>{ct('lockPendingN', { n: ready.pending })}</p><StatusTag kind="neutral" label={ct('progTodo')} /></div>
            ) : null}
            {ready.short.map((row) => (
              <div class="cph-chk" key={`s-${row.dvId}`}><p class="cps-cap" data-lock-block>{ct('lockShort', { name: row.name, approved: row.approved, slots: row.slots })}<span class="cph-nw">{ct('lockShortTail', { slots: row.slots })}</span></p><StatusTag kind="neutral" label={ct('progTodo')} /></div>
            ))}
            {ready.empty.map((row) => (
              <div class="cph-chk" key={`e-${row.dvId}`}><p class="cps-cap">{ct('lockEmpty', { name: row.name })}<span class="cph-nw">{ct('lockEmptyTail')}</span></p></div>
            ))}
            {ready.over.map((row) => (
              <div class="cph-chk" key={`o-${row.dvId}`}><p class="cps-cap">{ct('lockOver16', { name: row.name, n: row.slots })}<span class="cph-nw">{ct('lockOver16Tail')}</span></p></div>
            ))}
          </div>
          <div class="cph-decide">
            <Button variant="danger" class="cph-last" disabled={lockBlocked(ready)} loading={acting === 'lock'} onClick={() => { void lock(); }}>{ct('lockAll')}</Button>
          </div>
        </CpCard>
      ) : null}
      {showUnlock ? (
        <div class="cph-end">
          <Button variant="secondary" onClick={() => { setUnlockError(null); setUnlockOpen(true); }}>{ct('unlock')}</Button>
        </div>
      ) : null}
    </div>
  );

  const rejectedPanel = (
    <div class="cps-stack" style="margin-top:12px">
      {rejected.map((entry) => {
        const priv = privateOf(bundle?.privates ?? [], entry);
        return (
          <CpCard key={entry.id} class="cph-team">
            <div class="cps-head-row">
              <h3 class="cps-h">{teamName(entry.name)}</h3>
            </div>
            <p class="cps-sub">{divisionName(entry.dvId)}</p>
            {priv?.reviewNote ? (
              <div class="d2-lines">
                <div class="cph-kv cph-kv--wrap"><span>{ct('rejectReason')}</span><span>{priv.reviewNote}</span></div>
              </div>
            ) : null}
            {canReview && !started ? (
              <div class="cph-strip">
                <Button variant="secondary" size="sm" class="cph-last" disabled={busy} loading={acting === `revert:${entry.id}`} onClick={() => { void revert(entry); }}>{ct('unreject')}</Button>
              </div>
            ) : null}
          </CpCard>
        );
      })}
      {rejected.length === 0 ? <CpCard><p class="s4b-mempty">{ct('rejectedEmpty')}</p></CpCard> : null}
    </div>
  );

  // 矮板（3.3）：數字都是頁面已讀到的，不增加讀取。
  // 待審：報隊讀到上限（100）時可能少算，不放這一格。已核准：組別文件的 approvedCount／maxTeams 加總；沒讀到組別不放。
  const divisions = bundle?.divisions ?? [];
  const showPendingCell = entries.length < CP_READ_LIMIT.entries;
  const approvedSum = divisions.reduce((sum, row) => sum + row.approvedCount, 0);
  const maxSum = divisions.reduce((sum, row) => sum + row.maxTeams, 0);
  const approvedSentence = ct('approvedTeams', { teams: approvedSum, max: maxSum });
  const approvedCell = divisions.length > 0
    ? splitCount((n, m) => ct('approvedTeams', { teams: n, max: m }), approvedSum, maxSum)
    : null;
  const hasBoard = showPendingCell || divisions.length > 0;
  const board = hasBoard ? (
    <div class="d2-sb d2-sb--row">
      <p class="cps-vh">
        {showPendingCell ? `${ct('tabPending', { n: pending.length })}　` : ''}
        {divisions.length > 0 ? approvedSentence : ''}
      </p>
      <div class="d2-cells d2-cells--row" aria-hidden="true">
        {showPendingCell ? (
          <div class="d2-cell">
            <span class="d2-cell__k">{ct('pending')}</span>
            <span class="d2-cell__v"><b class="d2-num">{pending.length}</b></span>
          </div>
        ) : null}
        {divisions.length > 0 ? (
          <div class="d2-cell">
            {approvedCell ? (
              <>
                <span class="d2-cell__k">{approvedCell.k}</span>
                <span class="d2-cell__v"><b class="d2-num">{approvedCell.n}</b><small>{approvedCell.tail}</small></span>
              </>
            ) : <span class="d2-cell__k">{approvedSentence}</span>}
          </div>
        ) : null}
      </div>
    </div>
  ) : null;

  // 頁首「主辦 ▾」（cp-host 第 2 批，整合稿 §4.3）：取代原本的「編輯賽事資訊 ▾」與頁中連結列 .cph-doors。
  // 順序共用 hostNavItems（與詳情頁主辦卡相同）；目前這一頁（報隊管理）不列、選單不放號碼。可見條件照舊：
  // 排賽程、賽程管理、指派工作人員、賽事規則看 hostOps，編輯賽事看 canEditCompetition。
  // 細線下面「封面與聯絡」打開原本的快速編輯面板（條件同原本的「編輯賽事資訊」）。
  const quickInfo = (manage && (infoEditable || coverField)) || (hostOps && infoEditable);
  const hostMenu: MoreMenuItem[] = hostNavItems(cid, {
    edit: canEditCompetition(competition, { canHost: hostOps, isAdmin }),
    manage: false,
    ops: hostOps,
  }).map((item) => ({ key: item.key, label: ct(item.label), onSelect: () => route(item.path) }));
  if (quickInfo) hostMenu.push({ key: 'info', label: ct('hostQuickInfo'), sep: hostMenu.length > 0, onSelect: () => toggleInfo(!infoOpen) });

  return (
    <CpFrame
      flat
      title={ct('manageTitle')}
      context={competition.name}
      menu={hostMenu.length > 0 ? <MoreMenu label={ct('hostOnly')} text={ct('host')} id={INFO_TOGGLE_ID} items={hostMenu} /> : null}
    >
      {quickInfo && infoOpen ? (
      <div id={INFO_PANEL_ID} class="cps-stack">
      {manage && (infoEditable || coverField) ? (
        <CpCard>
          {/* ASSUMPTION: 沒有獨立的編輯賽事路由。分類改在報隊管理；建立仍走精靈步驟 1。封面在分類上面（計畫書第 6 題）。 */}
          <div class="cps-fields">
          {coverField}
          {infoEditable ? (
          <RadioGroup
            label={ct('category')}
            orientation="horizontal"
            value={category}
            onValueChange={(value) => {
              if (value === 'league' || value === 'cup' || value === 'friendly') void saveCategory(value);
            }}
            options={[
              { value: 'league', label: ct('categoryLeague') },
              { value: 'cup', label: ct('categoryCup') },
              { value: 'friendly', label: ct('categoryFriendly') },
            ]}
          />
          ) : null}
          </div>
        </CpCard>
      ) : null}
      {hostOps && infoEditable ? (
        <CpCard>
          <div class="cps-fields">
            <Input
              label={ct('contactField')}
              hint={ct('publicHint')}
              value={contactDraft}
              maxLength={60}
              disabled={busy}
              onValueChange={(value) => setContactDraft(clipCodePoints(value.replace(/[\r\n]/g, ''), 60))}
            />
            {competition?.hostType === 'personal' ? <p class="cps-cap">{ct('contactEmptyHint')}</p> : null}
            <div class="cph-right">
              <Button variant="secondary" size="sm" disabled={busy} loading={acting === 'contact'} onClick={() => { void saveContact(); }}>{ct('contactSave')}</Button>
            </div>
          </div>
        </CpCard>
      ) : null}
      <div class="cph-right">
        <Button variant="secondary" size="sm" disabled={coverBusy} onClick={() => toggleInfo(false)}>{ct('editCompDone')}</Button>
      </div>
      </div>
      ) : null}
      {/* cp-host 第 3 批退修：板外不再包 .d2-hero 框；第 2 批連結列已移到頁首「主辦 ▾」 */}
      {board}
      {/* 籤位模型 S2：已鎖定但還有組待抽籤（中途失敗）時明顯顯示「繼續抽籤」（顧問 §3.1111 條件①）；下架只留管理員 */}
      {manage && drawLeft > 0 && !hiddenBlock && competition.status === 'published' ? (
        <CpCard>
          <ContinueDraw label={ct} count={drawLeft} busy={acting === 'draw'} disabled={busy && acting !== 'draw'} onDraw={() => { void continueDraw(); }} />
        </CpCard>
      ) : null}
      <div>
        {/* 只有一個組別時不畫各組小字：板上的視覺隱藏整句已經說了同一件事（終審裁定第 3 點） */}
        {divisions.length > 1 ? (
          <div class="cph-caps">
            {divisions.map((division) => (
              <p class="cps-cap" key={division.dvId} data-approved-count={division.dvId}>
                {division.name}　<span class={division.approvedCount >= division.maxTeams ? 'cph-nw cph-full' : 'cph-nw'}>{ct('approvedTeams', { teams: division.approvedCount, max: division.maxTeams })}</span>
              </p>
            ))}
          </div>
        ) : null}
        <Tabs
          label={ct('entryTabs')}
          variant="segmented"
          value={shownTab}
          onValueChange={(id) => {
            if (id === 'pending' || id === 'approved' || id === 'rejected') setTab(id);
          }}
          items={[
            { id: 'pending', label: ct('tabPending', { n: pending.length }), panel: pendingPanel },
            { id: 'approved', label: ct('tabApproved', { n: approved.length }), panel: approvedPanel },
            { id: 'rejected', label: ct('tabRejected', { n: rejected.length }), panel: rejectedPanel },
          ]}
        />
      </div>
      {error ? <CpError reason={error.reason} params={error.params} /> : null}
      {(() => {
        const sheetEntry = sheetFor ? approved.find((row) => row.id === sheetFor) ?? null : null;
        const sheetDivision = sheetEntry ? divisionOf(sheetEntry.dvId) : undefined;
        if (!sheetEntry || !sheetDivision || locked || !slotPickable(sheetDivision)) return null;
        const owners = slotOwners(sheetDivision);
        const mine = slotOf(sheetDivision, sheetEntry.id);
        return (
          <BottomSheet open class="d2-panel cph-flat" title={ct('preSlotPickTitle', { name: sheetEntry.name })} onClose={() => setSheetFor(null)}>
            <div class="cps-stack" style="gap:6px" data-slot-sheet>
              {Array.from({ length: sheetDivision.maxTeams }, (_, i) => i + 1).map((n) => (
                <button key={n} type="button" class={`cph-slot${mine === n ? ' is-picked' : ''}`} aria-pressed={mine === n} disabled={busy} onClick={() => { void pickSlot(sheetEntry, n); }}>
                  <span class="cps-sub cph-slot__n">{ct('sideSlot', { n })}</span>
                  <span class="cph-slot__t">{owners.get(n)?.name ?? ''}</span>
                </button>
              ))}
              <button type="button" class={`cph-slot${mine == null ? ' is-picked' : ''}`} aria-pressed={mine == null} disabled={busy} onClick={() => { void pickSlot(sheetEntry, null); }}>
                <span class="cph-slot__t">{ct('preSlotClear')}</span>
              </button>
            </div>
          </BottomSheet>
        );
      })()}
      {rejectEntry ? (
        <BottomSheet
          open
          class="d2-panel cph-flat"
          title={ct('rejectTitle')}
          onClose={() => { setRejectId(null); setRejectError(null); }}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" onClick={() => { setRejectId(null); setRejectError(null); }}>{ct('cancel')}</Button>
              <Button variant="danger" loading={busy} onClick={() => { void reject(); }}>{ct('rejectSubmit')}</Button>
            </div>
          )}
        >
          <div class="cps-sheet-body">
            <p class="cps-note">{rejectEntry.name}　{divisionName(rejectEntry.dvId)}</p>
            {/* 文案盤點 B2：後端拒絕時清空該隊名單（entry.ts reviewEntry prepareClearRoster），先講清楚；沒有球員不畫 */}
            {rejectEntry.rosterCount > 0 ? (
              <p class="cps-note cps-del-warn"><AlertIcon /><span>{ct('rejectClearsRoster', { n: rejectEntry.rosterCount })}</span></p>
            ) : null}
            <Textarea
              label={ct('rejectReason')}
              required
              value={rejectReason}
              maxLength={200}
              placeholder={ct('rejectPlaceholder')}
              onValueChange={setRejectReason}
            />
            {rejectError ? <CpError reason={rejectError.reason} params={rejectError.params} /> : null}
          </div>
        </BottomSheet>
      ) : null}
      {unlockOpen ? (
        <BottomSheet
          open
          class="d2-panel cph-flat"
          title={ct('unlockTitle')}
          onClose={() => { setUnlockOpen(false); setUnlockError(null); }}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" onClick={() => { setUnlockOpen(false); setUnlockError(null); }}>{ct('cancel')}</Button>
              <Button variant={schedTotal > 0 ? 'danger' : 'primary'} loading={busy} onClick={() => { void unlock(); }}>{ct(legacySched ? 'unlockClearOk' : 'unlockSubmit')}</Button>
            </div>
          )}
        >
          <div class="cps-sheet-body">
            {/* 排賽程 1L（站長 11-30）：有舊賽程時說明解鎖會清空全部組別的賽程（只有舊模式組會清空，沿用 1L 文案） */}
            {legacySched ? (
              <div class="cps-sheet-body cph-why">
                <p class="cps-note cps-del-warn"><AlertIcon /><span>{ct('unlockClearWarn', { n: schedTotal })}</span></p>
                <p>{ct('unlockClearLost')}</p>
                <p>{ct('unlockClearWhy')}</p>
                <p>{ct('unlockClearRedo')}</p>
              </div>
            ) : schedTotal > 0 ? (
              // 籤位模型 S2：全部是籤位模式時只清對戰隊伍，時間場地與記分員保留（設計書 sched-slot §6）
              <div class="cps-sheet-body cph-why" data-unlock-slot>
                <p class="cps-note cps-del-warn"><AlertIcon /><span>{ct('unlockSlotWarn')}</span></p>
              </div>
            ) : null}
            <Textarea
              label={ct('unlockReason')}
              required
              value={unlockReason}
              maxLength={200}
              onValueChange={setUnlockReason}
            />
            {unlockError ? <CpError reason={unlockError.reason} params={unlockError.params} /> : null}
          </div>
        </BottomSheet>
      ) : null}
    </CpFrame>
  );
}

export default function CompetitionManagePage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  if (injected) return <ManageView env={injected} cid={cid} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <ManageView env={{ actor, repo, actions: liveCpActions }} cid={cid} />}
    </LiveBoundary>
  );
}
