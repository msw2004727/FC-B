/**
 * 俱樂部詳情頁的入隊審核狀態（club-unify plan §10.5、§10.11）：成員頁籤／審核鈕紅點、審核清單資料、站內信深連結。
 *
 * 紅點數字（只有能審的人才讀，§10.4 同一判斷）：
 * - 自己收件匣沒有這隊的待審副本：只發 count 聚合 1 次。
 * - 有副本：另讀集中文件第一頁（≤50）與副本以 groupId 合併去重，避免同一筆申請算兩次。
 * - 每做完一筆（含發現已被別人處理）立刻少 1：以「已處理的申請人」集合扣除，副本隨伺服器更新消失也不會重複扣。
 * 清單開啟當下凍結副本快照，清單內「已由某某同意」等狀態列不會因收件匣更新而突然消失。
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { DocumentSnapshot } from 'firebase/firestore';
import { useInboxStore } from '@/features/inbox/data/inbox-store';
import type { ViewerView } from '@/features/profile/data/viewer';
import {
  canReviewJoinRequests,
  countPendingJoinRequests,
  isApplicantAlreadyMember,
  loadApplicantProfiles,
  loadCentralJoinRequests,
  mergeJoinRequests,
  pickInboxJoinCopies,
  toReviewOutcome,
  type ApplicantProfile,
  type PendingJoinRequest,
} from '../data/join-requests';
import { reviewTeamJoinRequest } from '../data/membership';
import { subgroupTeamDocId } from '../data/subgroups';
import type { TeamDoc } from '../data/types';
import type { JoinReviewDecision, JoinReviewItem, JoinReviewResult } from '../components/legacy/TeamJoinReviewSheet';

type CentralRows = Awaited<ReturnType<typeof loadCentralJoinRequests>>['rows'];

export interface JoinReviewSheetState {
  status: 'loading' | 'error' | 'ready';
  items: JoinReviewItem[];
  remaining: number;
  loadingMore: boolean;
}

export interface JoinReviewController {
  canReview: boolean;
  /** 紅點數字（未知時 0）。 */
  count: number;
  /** 清單開著時的資料；關著為 null。 */
  sheet: JoinReviewSheetState | null;
  openSheet: () => void;
  closeSheet: () => void;
  retry: () => void;
  loadMore: () => void;
  review: (applicantUid: string, decision: JoinReviewDecision) => Promise<JoinReviewResult>;
  /** 非職員從站內信「前往審核」進來：顯示一次提示。 */
  denied: boolean;
  clearDenied: () => void;
}

/** 讀取並清掉站內信深連結的 `review=1`（頁籤由呼叫端用 `tab=members` 決定）。 */
export function readJoinReviewDeepLink(): { review: boolean; tab: string | null } {
  if (typeof window === 'undefined') return { review: false, tab: null };
  const params = new URLSearchParams(window.location.search);
  return { review: params.get('review') === '1', tab: params.get('tab') };
}

export function stripJoinReviewDeepLink(): void {
  if (typeof window === 'undefined') return;
  const loc = window.location;
  const params = new URLSearchParams(loc.search);
  if (!params.has('review') && !params.has('tab')) return;
  params.delete('review');
  params.delete('tab');
  const next = params.toString();
  try {
    window.history.replaceState(window.history.state, '', `${loc.pathname}${next ? `?${next}` : ''}${loc.hash}`);
  } catch {
    // 歷史 API 不可用時不清網址。
  }
}

function toItem(entry: PendingJoinRequest, profile: ApplicantProfile | undefined, team: TeamDoc): JoinReviewItem {
  // 退修 r2（Opus P3）：只讀 users/{uid} 查不到不代表帳號不存在（伺服器還會用 uid／lineUserId 欄位查舊格式文件），
  // 照常給同意與拒絕，只收掉「看資料」；伺服器回 APPLICANT_NOT_FOUND 時清單才改成「帳號已不存在」。
  const noProfile = profile?.exists === false;
  return {
    applicantUid: entry.applicantUid,
    name: profile?.name || entry.fallbackName || '—',
    pictureUrl: profile?.pictureUrl ?? null,
    requestedAtMs: entry.requestedAtMs,
    ...(noProfile ? { noProfile: true } : {}),
    ...(isApplicantAlreadyMember(profile, team) ? { initialState: { kind: 'member' as const, settled: false } } : {}),
  };
}

export function useJoinReview({
  team,
  viewer,
  enabled,
  deepLink,
  roleReady,
  onMembershipChanged,
}: {
  team: TeamDoc | null;
  viewer: ViewerView;
  /** 俱樂部文件已由伺服器確認（非快取）且已登入。 */
  enabled: boolean;
  /** 從站內信「前往審核」進來（?review=1）。 */
  deepLink: boolean;
  /** 角色與權限已讀完（不是登入當下的暫時最小權限）；沒讀完前深連結不判定「不能審」，避免 admin 先看到非職員提示。 */
  roleReady: boolean;
  /** 有人被同意加入：頁面重讀成員。 */
  onMembershipChanged: () => void;
}): JoinReviewController {
  const canReview = enabled && canReviewJoinRequests(viewer, team);
  const docId = team ? subgroupTeamDocId(team) : '';
  const store = useInboxStore();
  const copies = useMemo(
    () => (canReview && team && store.uid === viewer.uid ? pickInboxJoinCopies(store.messages, team) : []),
    [canReview, team, store.uid, store.messages, viewer.uid],
  );

  const [centralCount, setCentralCount] = useState<number | null>(null);
  const [central, setCentral] = useState<{ rows: CentralRows; cursor: DocumentSnapshot | null } | null>(null);
  const [handled, setHandled] = useState<ReadonlySet<string>>(() => new Set());
  const [sheet, setSheet] = useState<JoinReviewSheetState | null>(null);
  const [denied, setDenied] = useState(false);
  // 每次開清單（或重試）重讀一次待審數與集中文件；載入更多只加 mergeTick。
  const [openTick, setOpenTick] = useState(0);
  const [mergeTick, setMergeTick] = useState(0);
  const copiesSnapshot = useRef<PendingJoinRequest[]>([]);
  const entries = useRef(new Map<string, PendingJoinRequest>());
  const profiles = useRef(new Map<string, ApplicantProfile>());
  const sequence = useRef(0);
  const mergedTick = useRef(-1);
  const deepLinkDone = useRef(!deepLink);
  const deepLinkStripped = useRef(!deepLink);
  const deniedByLink = useRef(false);
  const callbacks = useRef({ onMembershipChanged });
  callbacks.current = { onMembershipChanged };
  const sheetOpen = sheet !== null;

  // 紅點：集中文件待審數（count 1 次；開清單時重讀）。
  useEffect(() => {
    if (!canReview || !docId) return undefined;
    let alive = true;
    countPendingJoinRequests(docId).then(
      (n) => { if (alive) setCentralCount(n); },
      (err: unknown) => {
        // eslint-disable-next-line no-console
        console.warn('[join-review] count failed', err);
      },
    );
    return () => { alive = false; };
  }, [canReview, docId, openTick]);

  // 集中文件第一頁：自己有這隊的副本（紅點要合併去重）或開清單時才讀。
  // 相依含 openTick（退修 r2，Opus P2）：讀取失敗時 central 本來就是 null，按重試只有 openTick 會變，否則會一直轉圈。
  const needCentral = canReview && (copies.length > 0 || sheetOpen);
  useEffect(() => {
    if (!needCentral || central || !team) return undefined;
    let alive = true;
    loadCentralJoinRequests(team).then(
      (page) => {
        if (!alive) return;
        setCentral(page);
        setMergeTick((v) => v + 1);
      },
      (err: unknown) => {
        // eslint-disable-next-line no-console
        console.warn('[join-review] list failed', err);
        if (alive) setSheet((prev) => (prev ? { ...prev, status: 'error' } : prev));
      },
    );
    return () => { alive = false; };
  }, [needCentral, central, team, openTick]);

  const unloadedCentral = (rows: CentralRows, cursor: DocumentSnapshot | null): number =>
    cursor ? Math.max(0, (centralCount ?? 0) - rows.length) : 0;

  // 清單資料：集中文件到齊後與開啟當下的副本快照合併，再讀新出現申請人的資料；已在清單上的列保留原位。
  useEffect(() => {
    if (!sheetOpen || !central || !team || mergedTick.current === mergeTick) return;
    mergedTick.current = mergeTick;
    const seq = ++sequence.current;
    const merged = mergeJoinRequests(central.rows, copiesSnapshot.current);
    void (async () => {
      const fresh = merged.filter((e) => !profiles.current.has(e.applicantUid)).map((e) => e.applicantUid);
      const loaded = await loadApplicantProfiles(fresh).catch(() => new Map<string, ApplicantProfile>());
      if (seq !== sequence.current) return;
      loaded.forEach((p, uid) => profiles.current.set(uid, p));
      for (const e of merged) entries.current.set(e.applicantUid, e);
      setSheet((prev) => {
        if (!prev) return prev;
        const known = new Set(prev.items.map((item) => item.applicantUid));
        const added = merged
          .filter((e) => !known.has(e.applicantUid))
          .map((e) => toItem(e, profiles.current.get(e.applicantUid), team));
        return { status: 'ready', items: [...prev.items, ...added], remaining: 0, loadingMore: false };
      });
    })();
  }, [sheetOpen, central, team, mergeTick]);

  const count = !canReview
    ? 0
    : central
      ? mergeJoinRequests(central.rows, copies).filter((e) => !handled.has(e.applicantUid)).length
        + unloadedCentral(central.rows, central.cursor)
      : Math.max(0, (centralCount ?? 0) - handled.size);

  function openSheet(): void {
    if (!canReview) return;
    copiesSnapshot.current = copies;
    sequence.current += 1;
    mergedTick.current = -1;
    setCentral(null);
    setOpenTick((v) => v + 1);
    setSheet({ status: 'loading', items: [], remaining: 0, loadingMore: false });
  }

  // 深連結：能審就開清單；不能審要等角色讀完（roleReady）才提示，admin 角色晚到時不會先誤顯示（站長裁定 r1）。
  // 網址參數在第一次判定時拿掉；提示後若權限才補到（例如個別授權 team.manage_all），收掉提示改開清單。
  useEffect(() => {
    if (!enabled || !team) return;
    if (!deepLinkStripped.current) {
      deepLinkStripped.current = true;
      stripJoinReviewDeepLink();
    }
    if (deepLinkDone.current) {
      if (deniedByLink.current && canReview) {
        deniedByLink.current = false;
        setDenied(false);
        openSheet();
      }
      return;
    }
    if (canReview) {
      deepLinkDone.current = true;
      openSheet();
    } else if (roleReady) {
      deepLinkDone.current = true;
      deniedByLink.current = true;
      setDenied(true);
    }
    // openSheet 只讀當下的 copies／canReview。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, team, canReview, roleReady]);

  return {
    canReview,
    count,
    // 「還有 N 筆」每次 render 依目前的待審數重算（退修 r2，Opus P3）：清單比 count 先回來時，count 到了才補上。
    sheet: sheet && sheet.status === 'ready' && central
      ? { ...sheet, remaining: unloadedCentral(central.rows, central.cursor) }
      : sheet,
    openSheet,
    closeSheet: () => {
      sequence.current += 1;
      setSheet(null);
    },
    retry: openSheet,
    loadMore: () => {
      if (!team || !central?.cursor || !sheet || sheet.loadingMore) return;
      const base = central;
      setSheet({ ...sheet, loadingMore: true });
      loadCentralJoinRequests(team, base.cursor).then(
        (page) => {
          setCentral({ rows: [...base.rows, ...page.rows], cursor: page.cursor });
          setMergeTick((v) => v + 1);
        },
        () => {
          setSheet((prev) => (prev ? { ...prev, loadingMore: false } : prev));
        },
      );
    },
    review: async (applicantUid, decision) => {
      const entry = entries.current.get(applicantUid);
      if (!entry) throw new Error('[join-review] unknown applicant');
      const res = await reviewTeamJoinRequest(
        { teamId: entry.teamId, groupId: entry.groupId, applicantUid, teamName: String(team?.name ?? '') },
        decision,
      );
      setHandled((prev) => new Set(prev).add(applicantUid));
      if (res?.membershipAdded === true) callbacks.current.onMembershipChanged();
      return toReviewOutcome(res, decision);
    },
    denied,
    clearDenied: () => {
      deniedByLink.current = false;
      setDenied(false);
    },
  };
}
