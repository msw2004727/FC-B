import '@/styles/legacy/admin-users.css';
import '../admin-reports.css';
import type { JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';

import { useGoBack } from '@/core/back-guard';
import { drawerSuperOrPermission } from '@/core/drawer-access';
import { getLastKnownAuthUid } from '@/data/auth';
import type { ReportOutcome, ReportTargetRow } from '@/data/contract/callables';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import { useViewer } from '@/features/profile/data/viewer';
import { EmptyState } from '@/ui/EmptyState';
import { PageSpinner } from '@/ui/PageSpinner';
import { toast } from '@/ui/Toast';

import { ReportDetail, type EntriesState } from '../components/ReportDetail';
import { ResetProfileDialog } from '../components/ResetProfileDialog';
import { ResolveDialog } from '../components/ResolveDialog';
import { EMPTY_LIST, ReportList, type ListState } from '../components/ReportList';
import {
  REPORT_TARGET_ID_RE,
  listReportEntries,
  listReportTargets,
  type ReportStatus,
} from '../data/reports-data';
import { RESET_NAME, canResetProfile, currentCycleEntries, toolLinks, type ToolAccess } from '../model';

/** 入口與頁面同一判斷（對齊 Functions listReports：super_admin 或持 admin.reports.entry）。 */
export const canEnterReports = drawerSuperOrPermission('admin.reports.entry');
/** 標記結果（對齊 Functions resolveReport）；沒有時詳情唯讀。 */
export const canResolveReports = drawerSuperOrPermission('admin.reports.resolve');

/** 站內信點進來（只有 id）時往下找幾頁待處理；最近被檢舉的在上，通常第一頁就有。 */
const LOCATE_OPEN_PAGES = 3;

const BASE_PATH = '/admin/reports';

type Locate = { id: string; status: 'searching' | 'notfound' | 'error' };

function hasMoreInCycle(raw: number, kept: number, cursor: string | null): string | null {
  // 伺服器由新到舊；一旦出現以前各輪的，後面都是更早的，不再往下讀。
  return cursor && raw === kept ? cursor : null;
}

function ReportsBody({ ownerUid, id, canResolve, toolAccess }: {
  ownerUid: string; id: string | null; canResolve: boolean; toolAccess: ToolAccess;
}): JSX.Element {
  const { route } = useLocation();
  const [tab, setTab] = useState<ReportStatus>('open');
  const [lists, setLists] = useState<Record<ReportStatus, ListState>>({ open: EMPTY_LIST, resolved: EMPTY_LIST });
  const seq = useRef<Record<ReportStatus, number>>({ open: 0, resolved: 0 });
  /** 站內信直接打開、或本頁剛標記完的那一筆（優先於列表裡的舊資料）。 */
  const [extra, setExtra] = useState<ReportTargetRow | null>(null);
  const [locate, setLocate] = useState<Locate | null>(null);
  const [locateNonce, setLocateNonce] = useState(0);
  const [entries, setEntries] = useState<EntriesState & { id: string; cycle: number | null } | null>(null);
  const [entriesNonce, setEntriesNonce] = useState(0);
  const [marking, setMarking] = useState(false);
  const [resetting, setResetting] = useState(false);

  const loadFirst = useCallback(async (status: ReportStatus): Promise<void> => {
    const my = ++seq.current[status];
    setLists((prev) => ({ ...prev, [status]: { ...EMPTY_LIST, status: 'loading' } }));
    try {
      const res = await listReportTargets(status, null);
      if (my !== seq.current[status]) return;
      setLists((prev) => ({ ...prev, [status]: { status: 'ready', rows: res.items, cursor: res.nextCursor, loadingMore: false } }));
    } catch {
      if (my !== seq.current[status]) return;
      setLists((prev) => ({ ...prev, [status]: { ...EMPTY_LIST, status: 'error' } }));
    }
  }, []);

  const loadMore = async (status: ReportStatus): Promise<void> => {
    const cur = lists[status];
    if (!cur.cursor || cur.loadingMore) return;
    const my = seq.current[status];
    setLists((prev) => ({ ...prev, [status]: { ...prev[status], loadingMore: true } }));
    try {
      const res = await listReportTargets(status, cur.cursor);
      if (my !== seq.current[status]) return;
      setLists((prev) => {
        const p = prev[status];
        const seen = new Set(p.rows.map((r) => r.reportTargetId));
        const rows = [...p.rows, ...res.items.filter((r) => !seen.has(r.reportTargetId))];
        return { ...prev, [status]: { status: 'ready', rows, cursor: res.nextCursor, loadingMore: false } };
      });
    } catch {
      if (my !== seq.current[status]) return;
      setLists((prev) => ({ ...prev, [status]: { ...prev[status], loadingMore: false } }));
      toast.show({ message: '載入失敗', tone: 'error' });
    }
  };

  // 列表：切到某個頁籤時，沒讀過（或標記後要重讀）才讀。
  const tabStatus = lists[tab].status;
  useEffect(() => {
    if (id || tabStatus !== 'idle') return;
    loadFirst(tab).catch(() => undefined);
  }, [id, tab, tabStatus, loadFirst]);

  const known: ReportTargetRow | null = id
    ? (extra?.reportTargetId === id ? extra : null)
      ?? lists.open.rows.find((r) => r.reportTargetId === id)
      ?? lists.resolved.rows.find((r) => r.reportTargetId === id)
      ?? null
    : null;
  const needLocate = id !== null && known === null;

  // 站內信直接打開：列表沒有這一筆時往下找（待處理幾頁，再看已處理第一頁）。
  useEffect(() => {
    if (!needLocate || !id) return undefined;
    let alive = true;
    setLocate({ id, status: 'searching' });
    const run = async (): Promise<void> => {
      try {
        let cursor: string | null = null;
        for (let page = 0; page < LOCATE_OPEN_PAGES; page += 1) {
          const res = await listReportTargets('open', cursor);
          const hit = res.items.find((r) => r.reportTargetId === id);
          if (hit) {
            if (alive) setExtra(hit);
            return;
          }
          cursor = res.nextCursor;
          if (!cursor) break;
        }
        const res = await listReportTargets('resolved', null);
        const hit = res.items.find((r) => r.reportTargetId === id);
        if (!alive) return;
        if (hit) setExtra(hit);
        else setLocate({ id, status: 'notfound' });
      } catch {
        if (alive) setLocate({ id, status: 'error' });
      }
    };
    run().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id, needLocate, locateNonce]);

  // 詳情各筆：換一筆就重讀。
  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    setEntries({ id, cycle: null, status: 'loading', items: [], cursor: null, loadingMore: false });
    const run = async (): Promise<void> => {
      try {
        const res = await listReportEntries(id, null);
        if (!alive) return;
        const items = currentCycleEntries(res.items, res.currentCycle);
        setEntries({
          id, cycle: res.currentCycle, status: 'ready', items,
          cursor: hasMoreInCycle(res.items.length, items.length, res.nextCursor), loadingMore: false,
        });
      } catch {
        if (alive) setEntries({ id, cycle: null, status: 'error', items: [], cursor: null, loadingMore: false });
      }
    };
    run().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id, entriesNonce]);

  const moreEntries = async (): Promise<void> => {
    const cur = entries;
    if (!cur || !cur.cursor || cur.loadingMore) return;
    setEntries({ ...cur, loadingMore: true });
    try {
      const res = await listReportEntries(cur.id, cur.cursor);
      const items = currentCycleEntries(res.items, cur.cycle);
      setEntries((prev) => (prev && prev.id === cur.id
        ? { ...prev, items: [...prev.items, ...items], cursor: hasMoreInCycle(res.items.length, items.length, res.nextCursor), loadingMore: false }
        : prev));
    } catch {
      setEntries((prev) => (prev && prev.id === cur.id ? { ...prev, loadingMore: false } : prev));
      toast.show({ message: '載入失敗', tone: 'error' });
    }
  };

  if (!id) {
    return (
      <ReportList
        tab={tab}
        list={lists[tab]}
        nowMs={Date.now()}
        onTab={setTab}
        onOpen={(row) => route(`${BASE_PATH}/${row.reportTargetId}`)}
        onRetry={() => {
          loadFirst(tab).catch(() => undefined);
        }}
        onMore={() => {
          loadMore(tab).catch(() => undefined);
        }}
      />
    );
  }

  if (!known) {
    if (locate?.id === id && locate.status === 'notfound') {
      return (
        <div class="ar-state" role="status">
          <p class="ar-state-text">找不到這筆檢舉</p>
          <button type="button" class="outline-btn ar-btn" onClick={() => route(BASE_PATH)}>回列表</button>
        </div>
      );
    }
    if (locate?.id === id && locate.status === 'error') {
      return (
        <div class="ar-state" role="alert">
          <p class="ar-state-text">載入失敗</p>
          <button type="button" class="outline-btn ar-btn" onClick={() => setLocateNonce((n) => n + 1)}>重試</button>
        </div>
      );
    }
    return <div class="reg-loading ar-state" role="status">載入中…</div>;
  }

  /** 這一筆改成已處理；兩個列表都過期了，回列表時重讀。本機先顯示結果（已處理列表依最近被檢舉排序，不一定在第一頁）。 */
  const showResolved = (outcome: ReportOutcome | null, note: string | null): void => {
    seq.current.open += 1;
    seq.current.resolved += 1;
    setLists({ open: EMPTY_LIST, resolved: EMPTY_LIST });
    setExtra({ ...known, status: 'resolved', outcome, resolvedAtMs: outcome ? Date.now() : null, note });
  };

  /** 重設成功只換這一筆的顯示名與頭像，不結案。 */
  const showReset = (filesDeleted: boolean): void => {
    const next: ReportTargetRow = { ...known, display: { ...known.display, reportedName: RESET_NAME, reportedAvatar: null } };
    setExtra(next);
    setLists((prev) => ({
      ...prev,
      open: { ...prev.open, rows: prev.open.rows.map((r) => (r.reportTargetId === next.reportTargetId ? next : r)) },
    }));
    if (filesDeleted) toast.show({ message: '已重設', tone: 'success' });
    else toast.show({ message: '已重設，圖片未刪完，請再按一次', tone: 'warning' });
  };

  const entriesView: EntriesState = entries && entries.id === id
    ? entries
    : { status: 'loading', items: [], cursor: null, loadingMore: false };

  return (
    <>
      <ReportDetail
        row={known}
        entries={entriesView}
        tools={canResolve ? toolLinks(known, toolAccess) : null}
        onRetry={() => setEntriesNonce((n) => n + 1)}
        onMore={() => {
          moreEntries().catch(() => undefined);
        }}
        onTool={({ path, handoff }) => {
          const uid = known.reportedUid;
          const go = async (): Promise<void> => {
            try {
              if (handoff && uid) (await import('@/core/member-handoff')).offerMember({ ownerUid, to: handoff, uid });
            } catch { /* 載不到就不帶人，照樣前往 */ }
            route(path);
          };
          void go();
        }}
        onMark={() => setMarking(true)}
        onReset={() => setResetting(true)}
      />
      {marking && canResolve && known.status === 'open' ? (
        <ResolveDialog
          row={known}
          onClose={() => setMarking(false)}
          onDone={(outcome, note) => {
            setMarking(false);
            showResolved(outcome, outcome ? note.trim() || null : null);
            if (outcome) toast.show({ message: '已標記', tone: 'success' });
          }}
        />
      ) : null}
      {resetting && canResolve && canResetProfile(known) ? (
        <ResetProfileDialog
          row={known}
          onClose={() => setResetting(false)}
          onDone={(filesDeleted) => {
            setResetting(false);
            showReset(filesDeleted);
          }}
          onAlreadyResolved={() => {
            setResetting(false);
            showResolved(null, null);
            toast.show({ message: '這筆已處理', tone: 'error' });
          }}
        />
      ) : null}
    </>
  );
}

/**
 * 後台「檢舉處理」：列表 `/admin/reports`、某一對象 `/admin/reports/<reportTargetId>`。
 * 後台一般風格（.legacy-ui 的 page-header、tab-bar、admin-card-list、outline-btn），只做繁中（R-UI-037）。
 */
export default function AdminReportsPage(): JSX.Element {
  const viewer = useViewer();
  const { params } = useRoute();
  const rawId = typeof params.id === 'string' ? params.id : '';
  const id = REPORT_TARGET_ID_RE.test(rawId) ? rawId : null;
  const goBackHome = useGoBack('/');
  const goBackList = useGoBack(BASE_PATH);
  const waiting = !viewer.uid ? getLastKnownAuthUid() !== null : !isViewerPermissionsLoaded(viewer);
  const canAccess = !waiting && !!viewer.uid && canEnterReports(viewer);
  const detail = rawId !== '';

  let body: JSX.Element;
  if (waiting) {
    body = <PageSpinner />;
  } else if (!canAccess) {
    body = <EmptyState title="權限不足" />;
  } else if (detail && !id) {
    body = (
      <div class="ar-state" role="status">
        <p class="ar-state-text">找不到這筆檢舉</p>
      </div>
    );
  } else {
    body = (
      <ReportsBody
        key={viewer.uid}
        ownerUid={viewer.uid!}
        id={id}
        canResolve={canResolveReports(viewer)}
        toolAccess={{ restrict: viewer.hasPermission('admin.users.restrict'), message: viewer.hasPermission('admin.messages.compose') }}
      />
    );
  }

  return (
    <div class="legacy-ui ar">
      <section class="page active ar-page" id="page-admin-reports">
        <div class="page-header admin-user-page-header">
          <button type="button" class="back-btn" aria-label="返回" onClick={detail ? goBackList : goBackHome}>
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <div class="page-search-title-wrap admin-user-page-heading">
            <h2 class="page-header-title">{detail ? '檢舉內容' : '檢舉處理'}</h2>
          </div>
        </div>
        {body}
      </section>
    </div>
  );
}
