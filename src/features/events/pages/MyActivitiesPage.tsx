import '../legacy/activity.css';
import '@/styles/legacy/message.css';
import '@/styles/legacy/manage-status.css';
import type { ComponentChildren, JSX } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { drawerOwnActivityManage } from '@/core/drawer-access';
import { useSwipeTabs } from '@/core/use-swipe-tabs';
import { useUserRoles } from '@/data/user-roles';
import { useViewer } from '@/features/profile/data/viewer';
import { lt, useT } from '@/i18n/i18n';
import type { ActionRingControl } from '@/ui/action-ring';
import { appConfirm } from '@/ui/AppConfirm';
import { EmptyState } from '@/ui/EmptyState';
import { toast } from '@/ui/Toast';
import { BusySpinner } from '@/ui/BusySpinner';
import { EventFormModal } from '../components/EventFormModal';
import { ExternalEventEditModal } from '../components/ExternalEventEditModal';
import { useCreateEventEntry } from '../components/event-form/use-create-event-entry';
import {
  useEventFormPostSave,
  useEventFormSession,
} from '../components/event-form/use-event-form-post-save';
import {
  MyActivityCard,
  getEventCreatorName,
  getEventCreatorUid,
} from '../components/legacy/MyActivityCard';
import {
  runEventLifecycleAction,
  type LifecycleKind,
} from '../components/legacy/event-lifecycle-action';
import { MyActivityDetailModal } from '../components/legacy/MyActivityModals';
import { RangeStatsModal } from '../components/legacy/RangeStatsModal';
import { NO_SHOW_FEATURE_ENABLED } from '../data/noshow-roster';
import { operateContextFromViewer } from '../data/event-create-context';
import { getEventsRepo } from '../data/events-repo';
import {
  MY_ACTIVITY_DEFAULT_PAGE_SIZE,
  filterManageableEvents,
  getMyActivityPagingKey,
  getMyActivityVisibleLimit,
  sortMyActivitiesByNearestTime,
  type MyActivityTab,
} from '../data/my-activities-model';
import { DeleteEventConfirmDialog } from '../components/legacy/DeleteEventConfirmDialog';
import {
  DELETE_EVENT_MESSAGES,
  deleteEventViaCallable,
  getDeleteEventErrorMessage,
} from '../data/event-delete';
import { isCourseLinkedLifecycleLocked } from '../data/event-lifecycle';
import {
  canDeleteActivity,
  canEditOwnActivityBasic,
  canManageAllActivities,
} from '../data/operate-permissions';
import type { EventDoc } from '../data/types';

const UNAVAILABLE_MSG = '此功能尚未開放，請先使用舊版';

const TAB_CONFIG: readonly { id: MyActivityTab; text: string }[] = [
  { id: 'all', text: '全部' },
  { id: 'upcoming', text: '即將開放' },
  { id: 'open', text: '報名中' },
  { id: 'full', text: '已額滿' },
  { id: 'ended', text: '已結束' },
  { id: 'cancelled', text: '已取消' },
] as const;

interface SwipeableActivityTabsProps {
  activeTab: MyActivityTab;
  onTabChange: (tab: MyActivityTab) => void;
  children: ComponentChildren;
}

// T-075a：隨授權後的頁籤與列表掛載，避免 viewer 初值無權限時漏綁手勢。
// 切頁狀態留在父層，滑動與點擊共用 setActiveTab 及既有載入／分頁流程。
function SwipeableActivityTabs({
  activeTab,
  onTabChange,
  children,
}: SwipeableActivityTabsProps): JSX.Element {
  const tabsRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useSwipeTabs({
    contentRef,
    tabsRef,
    onSwitch: (key) => {
      const tab = TAB_CONFIG.find((item) => item.id === key);
      if (tab) onTabChange(tab.id);
    },
    getKey: (btn) => btn.dataset.afilter ?? null,
  });

  return (
    <>
      <div class="tab-bar" id="my-activity-tabs" ref={tabsRef}>
        {TAB_CONFIG.map((tab) => (
          <button
            key={tab.id}
            type="button"
            class={`tab${activeTab === tab.id ? ' active' : ''}`}
            data-afilter={tab.id}
            data-i18n={tab.text}
            onClick={() => onTabChange(tab.id)}
          >
            {lt(tab.text, tab.text)}
          </button>
        ))}
      </div>
      <div class="card-list" id="my-activity-list" ref={contentRef}>
        {children}
      </div>
    </>
  );
}

function eventDocIdOf(e: EventDoc): string {
  return String(e._docId ?? e.docId ?? e.id ?? '');
}

function isHistoryTab(tab: MyActivityTab): boolean {
  return tab === 'all' || tab === 'ended' || tab === 'cancelled';
}

interface CreatorOption {
  uid: string;
  name: string;
  count: number;
}

export default function MyActivitiesPage(): JSX.Element {
  const t = useT();
  const viewer = useViewer();
  const location = useLocation();
  // M-045：A App.goBack()：有上一頁就回上一頁，直接開這頁時回活動列表。
  const goBack = useGoBack('/activities');

  const canAccessPage = drawerOwnActivityManage(viewer);

  const [activeTab, setActiveTab] = useState<MyActivityTab>('all');
  const [events, setEvents] = useState<EventDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({});
  const [hasRemoteMore, setHasRemoteMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [creatorQuery, setCreatorQuery] = useState('');
  const [selectedCreatorUid, setSelectedCreatorUid] = useState('');
  const [creatorDropdownOpen, setCreatorDropdownOpen] = useState(false);

  const createEntry = useCreateEventEntry(viewer);
  const [editingEvent, setEditingEvent] = useState<EventDoc | null>(null);
  const [editingExternal, setEditingExternal] = useState<EventDoc | null>(null);
  useEventFormSession(editingEvent !== null || editingExternal !== null);
  const [statsModalOpen, setStatsModalOpen] = useState(false);
  const [detailEvent, setDetailEvent] = useState<EventDoc | null>(null);

  const loadSeqRef = useRef(0);
  const lifecycleBusyRef = useRef<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<EventDoc | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleteBusyRef = useRef(false);
  const historyLoadedRef = useRef(false);

  const syncFromRepo = useCallback(() => {
    const snap = getEventsRepo().getSnapshot();
    setEvents([...snap.active, ...snap.terminal]);
    // 以 Repo 的「已全部載完」為準，不必多按一次拿到 0 筆才收起「查看更多」。
    setHasRemoteMore(snap.terminalAllLoaded !== true);
  }, []);

  const loadAll = useCallback(
    async (tab: MyActivityTab, force = false): Promise<void> => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setError(false);
      if (force) {
        // 強制刷新會替換 Repo 的歷史清單與游標，畫面也必須回到第一頁並重新允許展開。
        // 在 await 前重設：即使 active 失敗、terminal 成功，分頁仍與新快照一致。
        setVisibleCounts({});
        setHasRemoteMore(true);
      }
      try {
        const repo = getEventsRepo();
        if (isHistoryTab(tab)) {
          await repo.ensureTerminalEventsLoaded({ mode: 'history', force });
          historyLoadedRef.current = true;
        } else {
          await repo.loadEventsStatic({ terminalMode: 'preview', forceTerminalRefresh: force });
        }
        if (seq !== loadSeqRef.current) return;
        syncFromRepo();
        setLoading(false);
      } catch {
        if (seq !== loadSeqRef.current) return;
        syncFromRepo();
        setError(true);
        setLoading(false);
      }
    },
    [syncFromRepo],
  );

  useEffect(() => {
    if (!canAccessPage) return;
    void loadAll(activeTab, false);
  }, [canAccessPage, loadAll]);

  // 切換到 all / ended / cancelled 時確保 history 模式已載入（對應 A `_ensureManageHistoryEventsLoaded`）
  useEffect(() => {
    if (!canAccessPage) return;
    if (!isHistoryTab(activeTab) || historyLoadedRef.current) return;
    const repo = getEventsRepo();
    repo
      .ensureTerminalEventsLoaded({ mode: 'history' })
      .then(() => {
        historyLoadedRef.current = true;
        syncFromRepo();
      })
      .catch((err: unknown) => {
        console.warn('[MyActivitiesPage] ensureTerminalEventsLoaded failed:', err);
      });
  }, [activeTab, canAccessPage, syncFromRepo]);

  const showCreateButton = createEntry.canCreate;
  const onCreateSaved = useEventFormPostSave({
    viewer,
    close: createEntry.closeForm,
    refresh: () => loadAll(activeTab, true),
  });
  const onEditSaved = useEventFormPostSave({
    viewer,
    close: () => setEditingEvent(null),
    refresh: () => loadAll(activeTab, true),
  });
  const operateCtx = useMemo(() => operateContextFromViewer(viewer), [viewer]);
  const isAdmin = useMemo(
    () => canManageAllActivities(operateCtx) || viewer.hasPermission('event.edit_all'),
    [operateCtx, viewer],
  );
  const isSuperAdmin = viewer.role === 'super_admin' || viewer.roleLevel >= 5;

  // 有效狀態以這次畫面計算時的時間為準（A 每次 renderMyActivities 都重新同步）。
  const nowMs = Date.now();

  // 所有此用戶可管理的活動（不分頁、不套用主辦人篩選，供統計彈窗與主辦人下拉計算）
  const allManageableEvents = useMemo(
    () => filterManageableEvents(events, viewer, 'all'),
    [events, viewer],
  );

  // 主辦人下拉清單：以 creatorUid 分組統計，顯示用名稱（遵守 R-ID-002：身分比對只用 UID）
  const creatorOptions = useMemo<CreatorOption[]>(() => {
    const map = new Map<string, CreatorOption>();
    for (const ev of allManageableEvents) {
      const uid = getEventCreatorUid(ev);
      if (!uid) continue;
      const name = getEventCreatorName(ev) || uid;
      const existing = map.get(uid);
      if (existing) {
        existing.count += 1;
        if (!existing.name && name) existing.name = name;
      } else {
        map.set(uid, { uid, name, count: 1 });
      }
    }
    return Array.from(map.values());
  }, [allManageableEvents]);

  const matchedCreatorOptions = useMemo<CreatorOption[]>(() => {
    const kw = creatorQuery.trim().toLowerCase();
    if (!kw) return [];
    return creatorOptions
      .filter((c) => c.name.toLowerCase().includes(kw))
      .slice(0, 8);
  }, [creatorOptions, creatorQuery]);

  const sortedFiltered = useMemo(() => {
    let filtered = filterManageableEvents(events, viewer, activeTab);
    if (selectedCreatorUid) {
      filtered = filtered.filter((ev) => getEventCreatorUid(ev) === selectedCreatorUid);
    }
    return sortMyActivitiesByNearestTime(filtered);
  }, [events, viewer, activeTab, selectedCreatorUid]);

  const visibleLimit = useMemo(
    () =>
      getMyActivityVisibleLimit(
        activeTab,
        visibleCounts,
        MY_ACTIVITY_DEFAULT_PAGE_SIZE,
        selectedCreatorUid,
      ),
    [activeTab, visibleCounts, selectedCreatorUid],
  );

  const visibleEvents = useMemo(
    () => sortedFiltered.slice(0, visibleLimit),
    [sortedFiltered, visibleLimit],
  );

  // 主辦標籤照 A 顯示角色配色：依 creatorUid 查角色（R-ID-002：不用名字）。
  const roles = useUserRoles(
    canAccessPage ? visibleEvents.map((e) => getEventCreatorUid(e)).filter(Boolean) : [],
  );

  const hiddenLocalCount = Math.max(0, sortedFiltered.length - visibleEvents.length);
  const remoteMoreAvailable = isHistoryTab(activeTab) && hasRemoteMore;
  // 照 A：清單空也要能往後翻。非管理員是從全站歷史頁裡篩自己的活動，第一頁可能一筆都沒有。
  const showLoadMore = hiddenLocalCount > 0 || remoteMoreAvailable;

  function handleCreatorInput(value: string): void {
    setCreatorQuery(value);
    const kw = value.trim().toLowerCase();
    if (!kw) {
      setCreatorDropdownOpen(false);
      if (selectedCreatorUid) {
        setSelectedCreatorUid('');
      }
      return;
    }
    const hasMatch = creatorOptions.some((c) => c.name.toLowerCase().includes(kw));
    setCreatorDropdownOpen(hasMatch);
  }

  function handleSelectCreator(option: CreatorOption): void {
    setCreatorQuery(option.name);
    setSelectedCreatorUid(option.uid);
    setCreatorDropdownOpen(false);
  }

  function handleClearCreator(): void {
    setCreatorQuery('');
    setSelectedCreatorUid('');
    setCreatorDropdownOpen(false);
  }

  async function handleLoadMore(): Promise<void> {
    if (loading || loadingMore) return;
    const seq = loadSeqRef.current;
    const key = getMyActivityPagingKey(activeTab, selectedCreatorUid);
    const nextLimit = visibleLimit + MY_ACTIVITY_DEFAULT_PAGE_SIZE;
    setVisibleCounts((prev) => ({
      ...prev,
      [key]: Math.max(
        nextLimit,
        sortedFiltered.length > visibleLimit ? nextLimit : (prev[key] ?? nextLimit),
      ),
    }));

    if (isHistoryTab(activeTab) && hiddenLocalCount <= 0 && hasRemoteMore) {
      setLoadingMore(true);
      try {
        const added = await getEventsRepo().loadMoreTerminalEvents();
        if (seq !== loadSeqRef.current) return; // 刷新前的分頁回應不能覆寫新的分頁狀態。
        syncFromRepo();
        if (added === 0) {
          setHasRemoteMore(false);
        }
      } catch (err: unknown) {
        console.warn('[MyActivitiesPage] loadMoreTerminalEvents failed:', err);
        toast.show({ message: '載入失敗，請稍後再試', tone: 'error' });
      } finally {
        setLoadingMore(false);
      }
    }
  }

  /**
   * A `cancelMyActivity`／`reopenMyActivity`／`relistMyActivity` 的畫面流程：
   * 課程連結 → 權限 →（重開／上架）時間已過提示 → 確認框 → 寫入 → 重新整理列表 → 成功提示。
   */
  async function handleLifecycle(kind: LifecycleKind, e: EventDoc, ring: ActionRingControl): Promise<void> {
    await runEventLifecycleAction(kind, e, {
      viewer,
      operateCtx,
      busy: lifecycleBusyRef.current,
      ring,
      onDone: () => {
        void loadAll(activeTab, true);
      },
    });
  }

  /**
   * A `deleteMyActivity` 的畫面流程：課程連結 → 權限 → 第一次確認（A 文案）→ 第二次確認（B 新增，勾選後才能刪）
   * → Callable deleteEvent → 從清單移除並重新整理 → 成功提示。
   */
  async function handleDelete(e: EventDoc): Promise<void> {
    if (deleteBusyRef.current || deleteTarget) return;
    if (isCourseLinkedLifecycleLocked(e)) {
      toast.show({ message: DELETE_EVENT_MESSAGES.courseLinked, tone: 'error' });
      return;
    }
    if (!canDeleteActivity(operateCtx, e)) {
      toast.show({ message: DELETE_EVENT_MESSAGES.denied, tone: 'error' });
      return;
    }
    if (!(await appConfirm(t('events.manage.delete.confirmFirst'), { danger: true }))) return;
    setDeleteTarget(e);
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget;
    if (!target || deleteBusyRef.current) return;
    deleteBusyRef.current = true;
    setDeleteBusy(true);
    try {
      await deleteEventViaCallable(target);
      const docId = eventDocIdOf(target);
      const publicId = String(target.id ?? '');
      setEvents((prev) => prev.filter((ev) => eventDocIdOf(ev) !== docId
        && (!publicId || String(ev.id ?? '') !== publicId)));
      toast.show({ message: DELETE_EVENT_MESSAGES.done, tone: 'success' });
      void loadAll(activeTab, true);
    } catch (err: unknown) {
      console.error('[MyActivitiesPage.delete]', err instanceof Error ? err.message : 'unknown');
      toast.show({ message: getDeleteEventErrorMessage(err), tone: 'error' });
    } finally {
      deleteBusyRef.current = false;
      setDeleteBusy(false);
      setDeleteTarget(null);
    }
  }

  function handleEdit(event: EventDoc): void {
    if (event.type !== 'external') { setEditingEvent(event); return; }
    if (!canEditOwnActivityBasic(operateCtx, event)) {
      toast.show({ message: '您只能編輯自己的活動', tone: 'error' });
      return;
    }
    setEditingExternal(event);
  }

  function handleUnavailable(): void {
    // 下一批補：置頂、外部活動分享
    toast.show({ message: UNAVAILABLE_MSG });
  }

  if (!canAccessPage) {
    return (
      <div class="legacy-ui">
        <section class="page active" id="page-my-activities">
          <EmptyState
            title={t('events.manage.permissionDenied')}
            body={t('events.manage.permissionDeniedBody')}
          />
        </section>
      </div>
    );
  }

  const displayedCount = Math.min(visibleEvents.length, sortedFiltered.length);
  const totalLabel =
    remoteMoreAvailable && hiddenLocalCount <= 0
      ? `${sortedFiltered.length}+`
      : String(sortedFiltered.length);
  const loadMoreRow = showLoadMore && (
    <div class="my-activity-load-more">
      <div class="my-activity-load-more-note">
        {`已顯示 ${displayedCount} / ${totalLabel}`}
      </div>
      <button
        type="button"
        class="outline-btn my-activity-load-more-btn"
        disabled={loading || loadingMore}
        onClick={() => {
          void handleLoadMore();
        }}
      >
        {loadingMore ? '讀取中...' : '查看更多'}
      </button>
    </div>
  );

  return (
    <div class="legacy-ui">
      <section class="page active" id="page-my-activities">
        <div class="page-header">
          <button
            type="button"
            class="back-btn"
            aria-label={lt('返回', '返回')}
            data-i18n-aria-label="返回"
            onClick={goBack}
          >
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                d="M15 6l-6 6 6 6"
                fill="none"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <h2 data-i18n="活動管理">{lt('活動管理', '活動管理')}</h2>
          <button
            type="button"
            class="page-header-doc-btn"
            title={lt('活動統計', '活動統計')}
            style="margin-left:.35rem;width:28px;height:28px"
            data-i18n-title="活動統計"
            onClick={(ev) => {
              ev.stopPropagation();
              setStatsModalOpen(true);
            }}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M4 19.5A2.5 2.5 0 016.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" />
              <line x1="8" y1="7" x2="16" y2="7" />
              <line x1="8" y1="11" x2="14" y2="11" />
            </svg>
          </button>
          <div
            id="my-activity-creator-wrap"
            style={isAdmin ? 'position:relative' : 'display:none;position:relative'}
          >
            <input
              type="text"
              id="my-activity-creator-input"
              value={creatorQuery}
              placeholder={lt('篩選主辦人...', '篩選主辦人...')}
              autocomplete="off"
              style="padding:.25rem 1.4rem .25rem .4rem;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg-card);color:var(--text-primary);width:110px"
              data-i18n-placeholder="篩選主辦人..."
              onInput={(ev) => handleCreatorInput(ev.currentTarget.value)}
            />
            <span
              id="my-activity-creator-clear"
              style={
                selectedCreatorUid || creatorQuery
                  ? 'position:absolute;right:4px;top:50%;transform:translateY(-50%);cursor:pointer;font-size:.7rem;color:var(--text-muted);line-height:1'
                  : 'display:none;position:absolute;right:4px;top:50%;transform:translateY(-50%);cursor:pointer;font-size:.7rem;color:var(--text-muted);line-height:1'
              }
              onClick={handleClearCreator}
            >
              ✕
            </span>
            <div
              id="my-activity-creator-dropdown"
              class={`ce-delegate-dropdown${creatorDropdownOpen && matchedCreatorOptions.length > 0 ? ' open' : ''}`}
              style="min-width:140px"
            >
              {creatorDropdownOpen &&
                matchedCreatorOptions.map((opt) => (
                  <div
                    key={opt.uid}
                    class="ce-delegate-item"
                    onClick={() => handleSelectCreator(opt)}
                  >
                    <span class="ce-delegate-item-name">{opt.name}</span>
                    <span style="color:var(--text-muted);font-size:.68rem">
                      {`${opt.count} 場`}
                    </span>
                  </div>
                ))}
            </div>
          </div>
          <button
            type="button"
            class={`primary-btn small${createEntry.buttonProps.lockedClass ? ` ${createEntry.buttonProps.lockedClass}` : ''}`}
            id="my-activity-create-btn"
            style={showCreateButton ? undefined : 'display:none'}
            aria-disabled={createEntry.buttonProps['aria-disabled']}
            data-profile-incomplete={createEntry.buttonProps['data-profile-incomplete']}
            title={createEntry.buttonProps.title}
            data-i18n="＋ 新增"
            aria-busy={createEntry.busy ? 'true' : undefined}
            onClick={createEntry.onClick}
          >
            {/* 按下後讀個人資料中：開頭的「＋」換成轉圈（站長 12-01，與首頁同做法；取代原本固定「＋」、按下沒回饋）。
                「＋」在譯文裡，各語系都去掉開頭的 ＋／+ 再接轉圈。 */}
            {createEntry.busy ? (
              <>
                <BusySpinner class="busy-spinner--gap" />
                {lt('＋ 新增', '＋ 新增').replace(/^[＋+]\s*/, '')}
              </>
            ) : lt('＋ 新增', '＋ 新增')}
          </button>
        </div>

        {/* stats moved to modal: _showActivityStatsModal */}
        <SwipeableActivityTabs activeTab={activeTab} onTabChange={setActiveTab}>
          {loading && events.length === 0 ? (
            <div aria-busy="true">
              <div class="reg-loading" role="status" data-i18n="活動資料載入中..." style="white-space:nowrap">
                {lt('活動資料載入中...', '活動資料載入中...')}
              </div>
              <div class="reg-loading-skeleton" aria-hidden="true">
                <div class="reg-loading-skeleton-row" />
                <div class="reg-loading-skeleton-row" />
                <div class="reg-loading-skeleton-row" />
              </div>
            </div>
          ) : error && events.length === 0 ? (
            <div
              role="alert"
              style="padding:1rem;font-size:.82rem;color:var(--text-muted);text-align:center"
            >
              <div>{t('events.manage.loadError')}</div>
              <button
                type="button"
                class="outline-btn"
                style="margin-top:.65rem"
                onClick={() => {
                  void loadAll(activeTab, true);
                }}
              >
                {t('events.manage.retry')}
              </button>
            </div>
          ) : sortedFiltered.length === 0 ? (
            <>
              <div style="padding:1rem;font-size:.82rem;color:var(--text-muted);text-align:center">
                {lt('此分類沒有活動')}
              </div>
              {loadMoreRow}
            </>
          ) : (
            <>
              {visibleEvents.map((e, idx) => {
                const cardKey = e.id ?? e._docId ?? e.docId ?? `idx-${idx}`;
                const creatorUid = getEventCreatorUid(e);
                return (
                  <MyActivityCard
                    key={cardKey}
                    event={e}
                    nowMs={nowMs}
                    operateCtx={operateCtx}
                    creatorRole={roles[creatorUid]}
                    onEdit={handleEdit}
                    onLifecycle={(kind, evDoc, ring) => {
                      void handleLifecycle(kind, evDoc, ring);
                    }}
                    onDelete={(evDoc) => {
                      void handleDelete(evDoc);
                    }}
                    onPin={handleUnavailable}
                    onUnavailable={handleUnavailable}
                    showFeeSummary={isSuperAdmin}
                    onNavigate={(href) => location.route(href)}
                  />
                );
              })}

              {loadMoreRow}
            </>
          )}
        </SwipeableActivityTabs>

        {/* 查看名單彈窗 */}
        <MyActivityDetailModal
          event={detailEvent}
          isSuperAdmin={isSuperAdmin}
          nowMs={nowMs}
          onClose={() => setDetailEvent(null)}
        />

        {/* 活動統計彈窗 */}
        {/* 2026-11-23 站長核可：區間統計取代原本只算狀態場數的統計彈窗。 */}
        <RangeStatsModal
          open={statsModalOpen}
          viewer={viewer}
          manageAll={isAdmin}
          canViewNoShow={viewer.hasPermission('activity.view_noshow') && NO_SHOW_FEATURE_ENABLED}
          onClose={() => setStatsModalOpen(false)}
        />

        {deleteTarget && (
          <DeleteEventConfirmDialog
            title={String(deleteTarget.title ?? '')}
            busy={deleteBusy}
            onCancel={() => setDeleteTarget(null)}
            onConfirm={() => {
              void confirmDelete();
            }}
          />
        )}

        {editingExternal && <ExternalEventEditModal
          key={eventDocIdOf(editingExternal)}
          event={editingExternal}
          viewer={viewer}
          onClose={() => setEditingExternal(null)}
          onSaved={() => { void loadAll(activeTab, true); }}
        />}

        {createEntry.overlays}
        <EventFormModal
          open={createEntry.formOpen}
          mode="create"
          viewer={viewer}
          initialIntensity={createEntry.intensity}
          onClose={createEntry.closeForm}
          onSaved={onCreateSaved}
        />

        <EventFormModal
          open={editingEvent !== null}
          mode="edit"
          existing={editingEvent ?? undefined}
          viewer={viewer}
          onClose={() => setEditingEvent(null)}
          onSaved={onEditSaved}
        />
      </section>
    </div>
  );
}
