import '@/styles/legacy/reg-loading.css';
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { lazy, Suspense } from 'preact/compat';
import { t, useLegacyT } from '@/i18n/i18n';
import { useLocation } from 'preact-iso';
import { useViewer } from '@/features/profile/data/viewer';
import {
  ensureMessageAction,
  type MessageActionEntry,
  type MessageActionHandler,
} from '@/core/action-registry';
import {
  applyInboxView,
  clearAll,
  deleteMessage,
  effectiveActionStatus,
  filterByDate,
  getMessageDisplayTime,
  inboxSenderName,
  isPendingActionMessage,
  isUnread,
  markAllRead,
  markRead,
  type InboxMessage,
} from '../data/inbox-repo';
import { pmUnreadTotal as sumPmUnread, type PmThread } from '../data/pm-repo';
import {
  beginOptimisticInboxRead,
  ensureInboxStore,
  getInboxStoreState,
  retryInboxMessages,
  retryInboxThreads,
  useInboxStore,
} from '../data/inbox-store';
import { openPmDialog } from '../components/pm-dialog-store';
import { formatPmTime } from '../components/pm-message-format';
import { renderSiteLinks } from '../components/site-links';
import { appConfirm } from '@/ui/AppConfirm';
import { pushOverlay } from '@/core/overlay-back';
import { toast } from '@/ui/Toast';
import { getUserFacingMessage } from '@/features/clubs/data/user-team-errors';
import { FRIENDS_ENABLED } from '@/core/hidden-features';
import { FollowNoticeList, isFollowNotice } from '@/features/profile/friends/FollowNoticeList';
import { useTeamJoinInboxT } from '../team-join-i18n';

// 封鎖與檢舉（3c）：moderation 一律 lazy 載入，不讓入口的動態依賴表多出新檔（入口 +0）。
const ModBlockedTag = lazy(() => import('@/features/moderation/components/menus').then((m) => ({ default: m.BlockedTag })));

// 「關注的人開團」一區（2026-12-08 預覽 07）：延後載入（含 friends-cache），沒關注任何人時不畫。
const FollowOpenSection = lazy(() => import('@/features/profile/friends/FollowOpenSection'));

const STORAGE_TOTAL = 50;
const SEARCH_DEBOUNCE_MS = 180;

/** 照 A `message-actions-team.js` 審核成功提示文字；其餘 key 不顯示（本單項目 2）。 */
const ACTION_SUCCESS_MESSAGE: Record<string, string> = {
  approve: '已同意加入申請',
  reject: '已拒絕加入申請',
  ignore: '已忽略此申請',
};
/** 依 actionType 覆寫成功文字（好友申請，plan-v2 §7 第 1 點）；沒列的 actionType 照上表。 */
const ACTION_SUCCESS_BY_TYPE: Record<string, Record<string, string>> = {
  friend_request: { approve: '已成為好友', reject: '已拒絕好友申請' },
};

type InboxTabKey = 'all' | 'system' | 'activity' | 'tournament' | 'pm-conversation';

interface ActionUiState {
  status: 'idle' | 'checking' | 'ready';
  canAct: boolean;
  actions: MessageActionEntry[];
  runningKey: string | null;
}

// 照 A `message-render.js#133-273` team_join_request 分支的狀態樣式與標籤
const TEAM_JOIN_STATUS: Record<string, { style: string; label: string }> = {
  approved: { style: 'background:var(--success);color:#fff', label: '已同意' },
  rejected: { style: 'background:var(--danger);color:#fff', label: '已拒絕' },
  ignored: { style: 'background:var(--border);color:var(--text-secondary)', label: '已忽略' },
  // 好友申請（2026-12-08 預覽 06）：申請者取消、14 天過期。
  cancelled: { style: 'background:var(--border);color:var(--text-secondary)', label: '已取消' },
  expired: { style: 'background:var(--border);color:var(--text-secondary)', label: '已過期' },
};
/** 列表不掛審核標籤的終態（預覽 06：已取消、已過期不掛「已審核」）。 */
const NO_RIBBON_STATUS = new Set(['cancelled', 'expired']);

// 連結類動作（不是審核）：不掛審核標籤。event_comment＝活動留言通知「前往活動」（計畫書 v3 §3.7）。
const LINK_ACTION_TYPES = new Set(['event_comment']);

/**
 * 列表審核標籤：pending → 待審核；其他非空狀態 → 已審核。
 * 不掛：連結類動作，以及 actionStatus 空值——審核類訊息建立時一律帶狀態
 * （A 寫入端與 FC deliverToInbox 白名單都要求非空），空值代表不是審核。
 * A message-render.js 只看 actionType，留言通知在 A 會顯示「已審核」（A 凍結，§3.7 已知副作用）。
 */
function reviewRibbon(msg: InboxMessage): 'pending' | 'reviewed' | null {
  const actionType = String(msg.actionType ?? '').trim();
  if (!actionType || LINK_ACTION_TYPES.has(actionType)) return null;
  const status = effectiveActionStatus(msg);
  if (!status || NO_RIBBON_STATUS.has(status)) return null;
  return status === 'pending' ? 'pending' : 'reviewed';
}

const EMPTY_MESSAGES: InboxMessage[] = [];
const EMPTY_THREADS: PmThread[] = [];

/** 名單還沒到：圈＋兩條骨架。busy 放外層列表，不跟 role="status" 疊在同一節點。 */
function InboxListLoading(props: { label: string }): JSX.Element {
  return (
    <>
      <div class="reg-loading" role="status" style="white-space:nowrap">{props.label}</div>
      <div class="reg-loading-skeleton" aria-hidden="true">
        <div class="reg-loading-skeleton-row" />
        <div class="reg-loading-skeleton-row" />
      </div>
    </>
  );
}

/** 共用訂閱狀態 → 畫面狀態（尚未啟動視同載入中）。 */
function toViewStatus(status: string): 'loading' | 'ready' | 'error' {
  if (status === 'ready' || status === 'error') return status;
  return 'loading';
}

/** 照 A `_pmTimeMs`：取時間毫秒，用於私訊對話卡排序。 */
function pmTimeMs(value: unknown): number {
  if (value && typeof value === 'object') {
    const maybeToDate = (value as { toDate?: () => Date }).toDate;
    if (typeof maybeToDate === 'function') {
      try {
        return maybeToDate().getTime();
      } catch {
        return 0;
      }
    }
    const seconds = (value as { seconds?: number }).seconds;
    if (typeof seconds === 'number') return seconds * 1000;
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === 'number') return value;
  return 0;
}

/**
 * 檢舉通知（FC functions/moderation.js：系統寄、id `rpt_<對象前 16 碼>_<輪>`、meta.reportTargetId）→ 後台檢舉處理該對象；
 * 每日上限通知 `rpt_cap_<日期>` 沒有對象 → 列表。其他訊息回 null。
 */
export function reportNoticePath(msg: InboxMessage): string | null {
  const docId = String(msg._docId ?? msg.id ?? '');
  if (!docId.startsWith('rpt_') || msg['fromUid'] !== 'system') return null;
  if (docId.startsWith('rpt_cap_')) return '/admin/reports';
  const targetId = msg.meta?.['reportTargetId'];
  return typeof targetId === 'string' && /^[a-f0-9]{40}$/.test(targetId) ? `/admin/reports/${targetId}` : null;
}

/** 對話列頭像：沒有圖或載不到時顯示首字。 */
function ThreadAvatar({ url, name }: { url: string; name: string }): JSX.Element {
  const [failed, setFailed] = useState<string | null>(null);
  return url && failed !== url
    ? <img src={url} alt="" class="pm-thread-avatar-img" onError={() => setFailed(url)} />
    : <span>{name.slice(0, 1)}</span>;
}

export default function InboxPage(): JSX.Element {
  const lt = useLegacyT();
  const teamJoinT = useTeamJoinInboxT();
  const { route } = useLocation();
  const viewer = useViewer();
  const uid = viewer.uid;

  // 收件匣與私訊對話：讀 App 層共用訂閱（inbox-store），不再自己訂閱。
  const store = useInboxStore();
  const storeReady = uid !== null && store.uid === uid;
  const baseMessages = storeReady ? store.messages : EMPTY_MESSAGES;
  const inboxStatus = toViewStatus(storeReady ? store.messagesStatus : 'loading');
  const threads = storeReady ? store.threads : EMPTY_THREADS;
  const threadsStatus = toViewStatus(storeReady ? store.threadsStatus : 'loading');

  // 已讀／全讀的即時畫面更新：綁在當下那份訂閱資料上；下一次快照到來即以伺服器資料為準（同原本行為）。
  const [optimistic, setOptimistic] = useState<{
    base: InboxMessage[];
    list: InboxMessage[];
  } | null>(null);
  const messages = optimistic && optimistic.base === baseMessages ? optimistic.list : baseMessages;
  const setMessages = (update: (prev: InboxMessage[]) => InboxMessage[]): void => {
    setOptimistic((prev) => {
      const current = prev && prev.base === baseMessages ? prev.list : baseMessages;
      return { base: baseMessages, list: update(current) };
    });
  };

  // 篩選與頁籤
  const [activeTab, setActiveTab] = useState<InboxTabKey>('all');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [debouncedSearchKeyword, setDebouncedSearchKeyword] = useState('');
  const [filterDate, setFilterDate] = useState('');

  // 詳情彈窗
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);

  // 目前詳情訊息的可執行審核動作
  const [actionUi, setActionUi] = useState<ActionUiState>({
    status: 'idle',
    canAct: false,
    actions: [],
    runningKey: null,
  });

  const mountedRef = useRef(true);
  const busyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // App 層 lazy 主機尚未載入（或還在等閒置時間）時立即啟動；已啟動（含其他 uid 過渡期）不重訂。
  // 進頁時共用訂閱若停在錯誤（背景太久、權杖失效），自動重訂一次。
  useEffect(() => {
    if (!uid) return;
    ensureInboxStore(uid);
    const current = getInboxStoreState();
    if (current.uid !== uid) return;
    if (current.messagesStatus === 'error') retryInboxMessages();
    if (current.threadsStatus === 'error') retryInboxThreads();
  }, [uid]);

  // U-043：搜尋 180ms 去抖；計時器卸載清掉
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchKeyword(searchKeyword);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [searchKeyword]);

  // 篩選後的收件匣列表（照 A renderMessageList 的篩選、排序）
  const visibleMessages = useMemo(() => {
    if (activeTab === 'pm-conversation') return [];
    let list = applyInboxView(messages, activeTab);
    const kw = debouncedSearchKeyword.trim().toLowerCase();
    if (kw) {
      list = list.filter(
        (m) =>
          String(m.title ?? '').toLowerCase().includes(kw) ||
          String(m.preview ?? '').toLowerCase().includes(kw) ||
          String(m.body ?? '').toLowerCase().includes(kw) ||
          inboxSenderName(m).toLowerCase().includes(kw),
      );
    }
    const df = filterDate.trim();
    if (df) {
      list = filterByDate(list, df);
    }
    return list;
  }, [messages, activeTab, debouncedSearchKeyword, filterDate]);

  // 私訊對話依 lastMessageAt 降冪（照 A renderPmThreadList）
  const sortedThreads = useMemo(() => {
    return [...threads].sort((a, b) => pmTimeMs(b.lastMessageAt) - pmTimeMs(a.lastMessageAt));
  }, [threads]);

  const pmUnreadTotal = useMemo(() => sumPmUnread(threads), [threads]);

  const selectedMessage = useMemo(
    () => messages.find((m) => m.id === selectedMsgId) ?? null,
    [messages, selectedMsgId],
  );
  const selectedSenderName = selectedMessage ? inboxSenderName(selectedMessage) : '';
  const selectedFollowNotice = FRIENDS_ENABLED && isFollowNotice(selectedMessage);

  // 檢查目前選取訊息的可執行動作（沿用既有 ensureMessageAction 呼叫與錯誤處理）
  const actionCheckSeq = useRef(0);
  useEffect(() => {
    const seq = ++actionCheckSeq.current;
    if (!selectedMessage || !selectedMessage.actionType || !uid) {
      setActionUi({ status: 'idle', canAct: false, actions: [], runningKey: null });
      return;
    }
    const status = effectiveActionStatus(selectedMessage);
    if (status && status !== 'pending') {
      setActionUi({ status: 'ready', canAct: false, actions: [], runningKey: null });
      return;
    }

    let cancelled = false;
    setActionUi({ status: 'checking', canAct: false, actions: [], runningKey: null });

    ensureMessageAction(selectedMessage.actionType)
      .then(async (handler: MessageActionHandler | null) => {
        if (cancelled || actionCheckSeq.current !== seq) return;
        if (!handler) {
          setActionUi({ status: 'ready', canAct: false, actions: [], runningKey: null });
          return;
        }
        const allowed = await handler.canAct(
          {
            uid,
            role: viewer.role,
            displayName: viewer.displayName ?? undefined,
            hasPermission: viewer.hasPermission,
          },
          selectedMessage,
        );
        if (cancelled || actionCheckSeq.current !== seq) return;
        setActionUi({
          status: 'ready',
          canAct: !!allowed,
          actions: allowed ? handler.actions : [],
          runningKey: null,
        });
      })
      .catch(() => {
        if (cancelled || actionCheckSeq.current !== seq) return;
        setActionUi({ status: 'ready', canAct: false, actions: [], runningKey: null });
      });

    return () => {
      cancelled = true;
    };
  }, [
    selectedMessage?.id,
    selectedMessage?.actionType,
    selectedMessage?.actionStatus,
    uid,
    viewer.role,
    viewer.displayName,
    viewer.hasPermission,
  ]);

  // U-045：詳情彈窗 Esc / Tab 循環 / 焦點返回 / pushOverlay 返回鍵
  useEffect(() => {
    if (!selectedMsgId) return;
    const previousActive = (typeof document !== 'undefined'
      ? document.activeElement
      : null) as HTMLElement | null;

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSelectedMsgId(null);
        return;
      }
      if (e.key === 'Tab') {
        const modal = document.getElementById('msg-inbox-detail-modal');
        if (!modal) return;
        const focusables = Array.from(
          modal.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    const releaseOverlay = pushOverlay(() => {
      setSelectedMsgId(null);
      return true;
    });
    document.addEventListener('keydown', onKeyDown);

    // 彈窗剛 render 完成，把焦點移到第一個可聚焦元素
    const modal = document.getElementById('msg-inbox-detail-modal');
    const firstFocusable = modal?.querySelector<HTMLElement>(
      'button:not([disabled]), [href], input, select, textarea',
    );
    firstFocusable?.focus();

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      releaseOverlay();
      previousActive?.focus?.();
    };
  }, [selectedMsgId]);

  const handleOpenMessage = (msg: InboxMessage): void => {
    if (isUnread(msg, uid ?? undefined)) {
      if (msg._docId && uid) {
        // 照 A readMessage：先改快取、鈴鐺立刻扣（共用訂閱樂觀已讀，列表同步變已讀）；寫入失敗不跳提示、
        // 不干擾閱讀，紅點與列表回到伺服器資料（Firestore 被拒的寫入本來就會回滾）。
        // 不再疊頁面自己的已讀標記：還原時共用訂閱會交回同一份伺服器陣列，頁面標記會被誤套回去。
        const settleRead = beginOptimisticInboxRead(uid, [msg.id]);
        void (async () => {
          try {
            await markRead(uid, msg);
            settleRead(true);
          } catch {
            settleRead(false);
          }
        })();
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, read: true, unread: false } : m)),
        );
      }
    }
    // 檢舉通知（系統寄的 rpt_*）：直接開後台檢舉處理該對象；權限由該頁與 Functions 判斷。
    const reportPath = reportNoticePath(msg);
    if (reportPath) {
      route(reportPath);
      return;
    }
    // 照 A readMessage：無 body 不開詳情彈窗
    if (msg.body) {
      setSelectedMsgId(msg.id);
    }
  };

  // M-138 + U-044：一鍵全讀，等 markAllRead 完成才 toast；失敗還原
  const handleMarkAllRead = async (): Promise<void> => {
    if (busyRef.current) return;
    if (!uid) {
      toast.show({ message: lt('Please login first', 'Please login first') });
      return;
    }
    const unreadMsgs = messages.filter((m) => isUnread(m, uid));
    if (unreadMsgs.length === 0) {
      toast.show({ message: lt('沒有未讀訊息', '沒有未讀訊息') });
      return;
    }

    busyRef.current = true;
    const snapshot = messages;
    setMessages((prev) =>
      prev.map((m) => (isUnread(m, uid) ? { ...m, read: true, unread: false } : m)),
    );
    const settleRead = beginOptimisticInboxRead(
      uid,
      unreadMsgs.map((m) => m.id),
    );
    try {
      await markAllRead(uid, unreadMsgs);
      settleRead(true);
      if (!mountedRef.current) return;
      // 照 A `markAllRead`：已將 N 則訊息標為已讀。
      toast.show({
        message: lt('已將 {count} 則訊息標為已讀', '已將 {count} 則訊息標為已讀', {
          count: unreadMsgs.length,
        }),
      });
    } catch {
      settleRead(false);
      if (!mountedRef.current) return;
      const snapshotMap = new Map(snapshot.map((m) => [m.id, m]));
      setMessages((prev) => prev.map((m) => snapshotMap.get(m.id) ?? m));
      // ASSUMPTION: A markAllRead 失敗僅 console.error 仍顯示成功；本單改良為 toast 失敗文字，
      // 用 A clearAllMessages「清空失敗，請重試」的失敗句型類推為「標記失敗，請重試」。
      toast.show({ message: lt('標記失敗，請重試', '標記失敗，請重試') });
    } finally {
      busyRef.current = false;
    }
  };

  // M-138：清空訊息照 A `clearAllMessages`（message-actions.js#1-90）
  const handleClearAll = async (): Promise<void> => {
    if (busyRef.current) return;
    if (!uid) {
      toast.show({ message: lt('Please login first', 'Please login first') });
      return;
    }
    if (messages.length === 0) {
      toast.show({ message: lt('沒有訊息可清空', '沒有訊息可清空') });
      return;
    }
    // deletable 條件逐字照 A `_isPendingActionMessage`（即 !isPendingActionMessage）。
    const deletable = messages.filter((m) => !isPendingActionMessage(m));
    if (deletable.length === 0) {
      toast.show({
        message: lt(
          '沒有可清空的訊息；待審核通知請開啟內容後單封移除。',
          '沒有可清空的訊息；待審核通知請開啟內容後單封移除。',
        ),
      });
      return;
    }
    let confirmed = false;
    try {
      confirmed = await appConfirm(
        lt('確定要清空 {count} 則訊息？此操作無法恢復。', '確定要清空 {count} 則訊息？此操作無法恢復。', {
          count: deletable.length,
        }),
      );
    } catch {
      return;
    }
    if (!confirmed) return;

    busyRef.current = true;
    try {
      // 照 A：只刪 deletable（clearAll 內部亦過濾；此處顯式傳遞以維持 A 語意）。
      await clearAll(uid, deletable);
      if (!mountedRef.current) return;
      setSelectedMsgId(null);
      toast.show({ message: lt('已清空所有訊息', '已清空所有訊息') });
    } catch {
      if (!mountedRef.current) return;
      toast.show({ message: lt('清空失敗，請重試', '清空失敗，請重試') });
    } finally {
      busyRef.current = false;
    }
  };

  // 從我的收件匣移除（單封，照 A message-actions.js 移除流程）
  const handleRemoveMessage = async (msg: InboxMessage): Promise<void> => {
    if (busyRef.current || !uid) return;
    const confirmText = isPendingActionMessage(msg)
      ? lt(
          '這只會將這封通知從你的收件匣移除，不會取消報名、不會通過或拒絕審核，也不會刪除賽事或俱樂部申請。確定要移除嗎？',
          '這只會將這封通知從你的收件匣移除，不會取消報名、不會通過或拒絕審核，也不會刪除賽事或俱樂部申請。確定要移除嗎？',
        )
      : lt('確定要將這封訊息從你的收件匣移除嗎？', '確定要將這封訊息從你的收件匣移除嗎？');
    let confirmed = false;
    try {
      confirmed = await appConfirm(confirmText);
    } catch {
      return;
    }
    if (!confirmed) return;

    busyRef.current = true;
    try {
      await deleteMessage(uid, msg);
      if (!mountedRef.current) return;
      if (selectedMsgId === msg.id) setSelectedMsgId(null);
    } catch {
      if (!mountedRef.current) return;
      // ASSUMPTION: A 段未附 removeInboxMessage 失敗 toast，沿用 A clearAll 失敗句型。
      toast.show({ message: lt('移除失敗，請重試', '移除失敗，請重試') });
    } finally {
      busyRef.current = false;
    }
  };

  const handleRunAction = async (entry: MessageActionEntry): Promise<void> => {
    if (!selectedMessage || !uid || actionUi.runningKey) return;
    setActionUi((prev) => ({ ...prev, runningKey: entry.key }));
    try {
      await entry.run(
        selectedMessage,
        {
          uid,
          role: viewer.role,
          displayName: viewer.displayName ?? undefined,
          hasPermission: viewer.hasPermission,
        },
        {
          navigate: (path) => {
            setSelectedMsgId(null);
            route(path);
          },
        },
      );
      if (!mountedRef.current) return;
      // 照 A `message-actions-team.js`：成功後依動作 key 顯示對應文字；
      // 無對照的動作（其他 actionType/未知 key）不顯示。
      const successKey =
        ACTION_SUCCESS_BY_TYPE[String(selectedMessage.actionType ?? '').trim()]?.[entry.key]
        ?? ACTION_SUCCESS_MESSAGE[entry.key];
      if (successKey) {
        toast.show({ message: lt(successKey, successKey) });
      }
    } catch (error) {
      // T-090：reviewTeamJoin 等已轉成使用者文案的錯誤優先顯示（不含原始錯誤）。
      // ASSUMPTION: A message-actions-*.js 未附至此，暫用 B/A 通用失敗文字
      toast.show({
        message: getUserFacingMessage(error) ?? lt('操作失敗，請重試。', '操作失敗，請重試。'),
      });
    } finally {
      if (mountedRef.current) {
        setActionUi((prev) => ({ ...prev, runningKey: null }));
      }
    }
  };

  const resolveTypeLabel = (msg: InboxMessage): string => {
    if (msg.typeName) return lt(String(msg.typeName));
    const rawType = String(msg.type ?? 'system').trim();
    const map: Record<string, string> = {
      system: lt('系統', '系統'),
      activity: lt('活動', '活動'),
      tournament: lt('賽事', '賽事'),
      trade: lt('交易', '交易'),
      private: lt('私訊', '私訊'),
    };
    return map[rawType] ?? rawType;
  };

  const renderActionSection = (msg: InboxMessage): JSX.Element | null => {
    const actionType = String(msg.actionType ?? '').trim();
    if (!actionType) return null;
    const status = effectiveActionStatus(msg);

    // 入隊申請（club-unify plan §10.11）：站內信只當提醒，不在這裡審；一律給「前往審核」，已審的信另顯示「已由某某同意／拒絕」。
    if (actionType === 'team_join_request') {
      const teamId = String(msg.meta?.teamId ?? '').trim();
      const entry = status && status !== 'pending' ? TEAM_JOIN_STATUS[status] : null;
      const reviewer = String((msg as { reviewerName?: unknown }).reviewerName ?? '').trim();
      const reviewedKey = status === 'approved' ? 'teamJoin.approvedBy' : status === 'rejected' ? 'teamJoin.rejectedBy' : '';
      return (
        <>
          {entry && (
            <div class="msg-action-status" style={entry.style} data-no-translate>
              {reviewer && reviewedKey ? teamJoinT(reviewedKey, { name: reviewer }) : lt(entry.label, entry.label)}
            </div>
          )}
          {teamId && (
            <div class="msg-action-btns">
              <button
                type="button"
                class="primary-btn"
                style={{ whiteSpace: 'nowrap' }}
                onClick={() => {
                  setSelectedMsgId(null);
                  route(`/teams/${encodeURIComponent(teamId)}?tab=members&review=1`);
                }}
              >
                {teamJoinT('teamJoin.goReview')}
              </button>
            </div>
          )}
        </>
      );
    }

    // 非 pending：顯示狀態標籤（照 A message-render.js#133-273 team_join 分支）
    if (status && status !== 'pending') {
      const entry = TEAM_JOIN_STATUS[status];
      if (!entry) return null;
      const reviewer = String((msg as { reviewerName?: unknown }).reviewerName ?? '').trim();
      return (
        <div class="msg-action-status" style={entry.style} data-no-translate>
          {lt(entry.label, entry.label)}
          {reviewer ? `（${reviewer}）` : ''}
        </div>
      );
    }

    // pending：只在有註冊 handler 且 canAct 時顯示按鈕
    if (actionUi.canAct && actionUi.actions.length > 0) {
      return (
        <div class="msg-action-btns">
          {actionUi.actions.map((act) => {
            const btnClass =
              act.key === 'approve'
                ? 'msg-action-approve'
                : act.key === 'reject'
                ? 'msg-action-reject'
                : act.key === 'ignore'
                ? 'msg-action-ignore'
                : 'primary-btn';
            const label =
              act.key === 'approve'
                ? lt('同意', '同意')
                : act.key === 'reject'
                ? lt('拒絕', '拒絕')
                : act.key === 'ignore'
                ? lt('忽略', '忽略')
                : t(act.labelKey);
            const running = actionUi.runningKey === act.key;
            return (
              <button
                key={act.key}
                type="button"
                class={btnClass}
                style={btnClass === 'primary-btn' ? { whiteSpace: 'nowrap' } : undefined}
                disabled={!!actionUi.runningKey}
                onClick={() => {
                  handleRunAction(act).catch(() => {
                    // 已於 handleRunAction 內 toast
                  });
                }}
              >
                {running ? lt('處理中...', '處理中...') : label}
              </button>
            );
          })}
        </div>
      );
    }

    return null;
  };

  const isPmTab = activeTab === 'pm-conversation';
  const remainingCapacity = Math.max(0, STORAGE_TOTAL - messages.length);

  const backButton = (
    <button
      class="back-btn"
      type="button"
      onClick={() => {
        if (typeof history !== 'undefined') history.back();
      }}
      aria-label={lt('返回', '返回')}
    >
      <svg
        class="back-btn-icon"
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
      >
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
  );

  if (!uid) {
    return (
      <div class="legacy-ui">
        <section class="page active" id="page-messages">
          <div class="page-header">
            {backButton}
            <h2 class="page-header-title">{lt('訊息', '訊息')}</h2>
          </div>
          {/* L-43：登入狀態還沒判定（authPending）時沿用列表載入中畫面，確定未登入才請他登入。 */}
          {viewer.authPending ? (
            <InboxListLoading label={lt('common.loading', '載入中...')} />
          ) : (
            <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              {lt('請先登入以查看訊息', '請先登入以查看訊息')}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div class="legacy-ui">
      <section class="page active" id="page-messages">
        <div class="page-header">
          {backButton}
          <h2 class="page-header-title">{lt('訊息', '訊息')}</h2>
        </div>

        {/* 私訊頁籤只隱藏不卸載：卸載會寫入「已看過」，切回來紅點就沒了（Opus 審查 P3-10，取代原本 !isPmTab 才渲染）。 */}
        {FRIENDS_ENABLED && uid && (
          <div style={{ display: isPmTab ? 'none' : undefined }}>
            <Suspense fallback={null}>
              <FollowOpenSection owner={uid} viewer={viewer} onOpenEvent={(id) => route(`/events/${encodeURIComponent(id)}`)} />
            </Suspense>
          </div>
        )}

        {/* 工具列（私訊頁籤隱藏，照 A _togglePmConversationUI） */}
        <div
          id="msg-toolbar-row"
          style={{
            display: isPmTab ? 'none' : 'flex',
            alignItems: 'center',
            gap: '.4rem',
            padding: '0 .5rem .4rem',
            flexWrap: 'wrap',
          }}
        >
          <button
            class="primary-btn small"
            type="button"
            style={{ fontSize: '.75rem', padding: '.28rem .6rem' }}
            onClick={() => {
              handleMarkAllRead().catch(() => {
                // 已於 handleMarkAllRead 內處理
              });
            }}
          >
            {lt('一鍵全讀', '一鍵全讀')}
          </button>
          <button
            type="button"
            style={{
              fontSize: '.75rem',
              padding: '.28rem .6rem',
              border: 'none',
              borderRadius: 'var(--radius-sm)',
              background: '#ef4444',
              color: '#fff',
              cursor: 'pointer',
              fontWeight: 600,
            }}
            onClick={() => {
              handleClearAll().catch(() => {
                // 已於 handleClearAll 內處理
              });
            }}
          >
            {lt('清空訊息', '清空訊息')}
          </button>
          <span
            id="storage-bar"
            style={{
              fontSize: '.75rem',
              padding: '.28rem .6rem',
              borderRadius: 'var(--radius-sm)',
              background: '#fff',
              border: '1px solid var(--border)',
              color: '#3b82f6',
              fontWeight: 600,
            }}
          >
            {lt('剩餘容量：', '剩餘容量：')}
            <strong style={{ color: '#111' }}>{remainingCapacity}</strong>
            {`/${STORAGE_TOTAL}`}
          </span>
        </div>

        {/* 分類頁籤 */}
        <div class="tab-bar" id="msg-inbox-tabs">
          {(
            [
              { key: 'all', label: '全部' },
              { key: 'system', label: '系統' },
              { key: 'activity', label: '活動' },
              { key: 'tournament', label: '賽事' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              class={`tab${activeTab === tab.key ? ' active' : ''}`}
              data-msgtype={tab.key}
              onClick={() => setActiveTab(tab.key)}
            >
              {lt(tab.label, tab.label)}
            </button>
          ))}
          <button
            type="button"
            class={`tab${activeTab === 'pm-conversation' ? ' active' : ''}${
              pmUnreadTotal > 0 ? ' has-pm-unread' : ''
            }`}
            data-msgtype="pm-conversation"
            data-pm-unread={
              pmUnreadTotal > 0 ? (pmUnreadTotal > 99 ? '99+' : String(pmUnreadTotal)) : undefined
            }
            aria-label={
              pmUnreadTotal > 0
                ? lt('私訊對話，有 {count} 則未讀', '私訊對話，有 {count} 則未讀', {
                    count: pmUnreadTotal,
                  })
                : lt('私訊對話', '私訊對話')
            }
            onClick={() => setActiveTab('pm-conversation')}
          >
            {lt('私訊', '私訊')}
          </button>
        </div>

        {/* 搜尋 / 日期篩選列（私訊頁籤隱藏） */}
        <div
          id="msg-filter-row"
          style={{
            display: isPmTab ? 'none' : 'flex',
            gap: '.3rem',
            padding: '.3rem .5rem',
            flexWrap: 'nowrap',
            alignItems: 'center',
          }}
        >
          <input
            type="text"
            id="msg-search-keyword"
            placeholder={lt('搜尋...', '搜尋...')}
            value={searchKeyword}
            onInput={(e) => setSearchKeyword(e.currentTarget.value)}
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: '.78rem',
              padding: '.3rem .5rem',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
            }}
          />
          <input
            type="date"
            id="msg-filter-date"
            value={filterDate}
            onChange={(e) => setFilterDate(e.currentTarget.value)}
            style={{
              maxWidth: '150px',
              fontSize: '.78rem',
              padding: '.3rem .4rem',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            class="outline-btn"
            type="button"
            style={{ fontSize: '.72rem', padding: '.28rem .5rem', flexShrink: 0 }}
            onClick={() => {
              setSearchKeyword('');
              setFilterDate('');
              setDebouncedSearchKeyword('');
            }}
          >
            {lt('清除', '清除')}
          </button>
        </div>

        {/* 訊息列表（照 A #message-list） */}
        <div
          class={`card-list${isPmTab ? ' pm-thread-list' : ''}`}
          id="message-list"
          role={isPmTab ? 'list' : undefined}
          aria-busy={
            (isPmTab
              ? threadsStatus === 'loading' && threads.length === 0
              : inboxStatus === 'loading' && messages.length === 0)
              ? true
              : undefined
          }
        >
          {isPmTab && threadsStatus === 'loading' && threads.length === 0 && (
            <InboxListLoading label={lt('common.loading', '載入中...')} />
          )}
          {isPmTab
            ? sortedThreads.map((thread) => {
                const conversationId = String(
                  thread.conversationId ?? thread.id ?? thread._docId ?? '',
                );
                const peerUid = String(thread.peerUid ?? '');
                const unreadCount = Math.max(0, Number(thread.unreadCount ?? 0));
                // 名字缺值顯示「未知用戶」，不露出 UID（2026-12-11 站長）；開對話框時也不帶這個代稱當名字。
                const realName = String(thread.peerName || '');
                const peerName = realName || lt('未知用戶', '未知用戶');
                const statusText =
                  thread.lastMessageStatus === 'recalled'
                    ? lt('訊息已撤回', '訊息已撤回')
                    : String(thread.lastMessageBody ?? '');
                return (
                  <button
                    key={thread.id}
                    type="button"
                    role="listitem"
                    class={`pm-thread-card${unreadCount > 0 ? ' is-unread' : ''}`}
                    data-user-card="pm-thread"
                    data-peer-uid={peerUid}
                    data-conversation-id={conversationId}
                    aria-label={lt('開啟私訊對話', '開啟私訊對話')}
                    onClick={() => {
                      if (!peerUid) return;
                      openPmDialog({
                        uid: peerUid,
                        ...(realName ? { name: realName } : {}),
                        ...(thread.peerAvatar
                          ? { pictureUrl: String(thread.peerAvatar) }
                          : {}),
                      });
                    }}
                  >
                    <span class="pm-thread-avatar">
                      <ThreadAvatar url={String(thread.peerAvatar || '')} name={peerName} />
                    </span>
                    <span class="pm-thread-main">
                      <span class="pm-thread-top">
                        <span class="pm-thread-name" data-no-translate>
                          {peerName || lt('未知用戶', '未知用戶')}
                        </span>
                        {peerUid && <Suspense fallback={null}><ModBlockedTag uid={peerUid} class="pm-thread-tag" /></Suspense>}
                        <span class="pm-thread-time">
                          {formatPmTime(thread.lastMessageAt)}
                        </span>
                      </span>
                      <span class="pm-thread-preview">{statusText}</span>
                    </span>
                    {unreadCount > 0 && (
                      <span class="pm-thread-badge">
                        {unreadCount > 99 ? '99+' : String(unreadCount)}
                      </span>
                    )}
                  </button>
                );
              })
            : null}
          {isPmTab && threadsStatus === 'ready' && sortedThreads.length === 0 && (
            <div class="pm-empty">{lt('目前沒有私訊對話', '目前沒有私訊對話')}</div>
          )}

          {!isPmTab && inboxStatus === 'loading' && messages.length === 0 && (
            <InboxListLoading label={lt('common.loading', '載入中...')} />
          )}
          {!isPmTab &&
            visibleMessages.map((msg) => {
              const unread = isUnread(msg, uid);
              const ribbon = reviewRibbon(msg);
              // 關注通知（預覽 10）：標題直接寫「小明 等 3 人關注了你」，不另列預覽行。
              const followNotice = FRIENDS_ENABLED && isFollowNotice(msg);
              return (
                <div
                  key={msg.id}
                  class={`msg-card${unread ? ' msg-unread' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpenMessage(msg)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenMessage(msg);
                    }
                  }}
                >
                  {ribbon && (
                    <div class={`msg-ribbon msg-ribbon-${ribbon}`}>
                      {ribbon === 'pending' ? lt('待審核', '待審核') : lt('已審核', '已審核')}
                    </div>
                  )}
                  <div class="msg-card-header">
                    <span class={`msg-dot ${unread ? 'unread' : 'read'}`} />
                    <span class={`msg-type msg-type-${String(msg.type ?? 'system')}`}>
                      {resolveTypeLabel(msg)}
                    </span>
                    <span class="msg-title">{String((followNotice ? msg.body : msg.title) ?? '')}</span>
                  </div>
                  {!followNotice && <div class="msg-preview">{String(msg.preview ?? '')}</div>}
                  <div class="msg-time">{getMessageDisplayTime(msg)}</div>
                </div>
              );
            })}
          {!isPmTab && inboxStatus === 'ready' && visibleMessages.length === 0 && (
            <div
              style={{
                textAlign: 'center',
                padding: '1.5rem',
                color: 'var(--text-muted)',
                fontSize: '.82rem',
              }}
            >
              {lt('此分類沒有訊息', '此分類沒有訊息')}
            </div>
          )}
          {!isPmTab && inboxStatus === 'error' && (
            <div
              style={{
                textAlign: 'center',
                padding: '1.5rem',
                color: 'var(--danger)',
                fontSize: '.82rem',
              }}
            >
              <div>{lt('載入訊息失敗，請重試。', '載入訊息失敗，請重試。')}</div>
              <button
                type="button"
                class="outline-btn"
                style={{ fontSize: '.72rem', padding: '.28rem .5rem', marginTop: '.4rem' }}
                onClick={retryInboxMessages}
              >
                {lt('重試', '重試')}
              </button>
            </div>
          )}
          {isPmTab && threadsStatus === 'error' && (
            <div
              style={{
                textAlign: 'center',
                padding: '1.5rem',
                color: 'var(--danger)',
                fontSize: '.82rem',
              }}
            >
              <div>{lt('載入私訊列表失敗，請重試。', '載入私訊列表失敗，請重試。')}</div>
              <button
                type="button"
                class="outline-btn"
                style={{ fontSize: '.72rem', padding: '.28rem .5rem', marginTop: '.4rem' }}
                onClick={retryInboxThreads}
              >
                {lt('重試', '重試')}
              </button>
            </div>
          )}
        </div>

        {/* 詳情彈窗（照 A #msg-inbox-detail-modal） */}
        {selectedMessage && (
          <div
            id="msg-inbox-detail-modal"
            style={{
              display: 'flex',
              position: 'fixed',
              inset: 0,
              zIndex: 1200,
              background: 'rgba(0,0,0,.35)',
              WebkitBackdropFilter: 'blur(10px)',
              backdropFilter: 'blur(10px)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedMsgId(null);
            }}
          >
            <div
              style={{
                background: 'var(--bg-card)',
                borderRadius: 'var(--radius-lg)',
                maxWidth: '400px',
                width: '90%',
                maxHeight: '80vh',
                overflowY: 'auto',
                padding: '1.2rem',
                position: 'relative',
              }}
            >
              <button
                type="button"
                style={{
                  position: 'absolute',
                  top: '.6rem',
                  right: '.8rem',
                  background: 'none',
                  border: 'none',
                  fontSize: '1.2rem',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                }}
                aria-label={lt('關閉', '關閉')}
                onClick={() => setSelectedMsgId(null)}
              >
                {'✕'}
              </button>
              <div id="msg-inbox-detail-content">
                <h3 style={{ margin: '0 0 .6rem', fontSize: '1rem' }}>
                  {String((selectedFollowNotice ? selectedMessage.body : selectedMessage.title) ?? '')}
                </h3>
                <div
                  style={{
                    fontSize: '.75rem',
                    color: 'var(--text-muted)',
                    marginBottom: '.5rem',
                  }}
                >
                  <span
                    class={`msg-type msg-type-${String(selectedMessage.type ?? 'system')}`}
                  >
                    {resolveTypeLabel(selectedMessage)}
                  </span>
                  <span style={{ marginLeft: '.4rem' }}>
                    {getMessageDisplayTime(selectedMessage)}
                  </span>
                  {selectedSenderName && (
                    <span style={{ marginLeft: '.4rem' }} data-no-translate>
                      {`${lt('來自', '來自')} ${selectedSenderName === '系統' ? lt('系統') : selectedSenderName}`}
                    </span>
                  )}
                </div>
                {selectedFollowNotice ? (
                  <FollowNoticeList
                    meta={selectedMessage.meta}
                    onOpenProfile={(peer) => {
                      setSelectedMsgId(null);
                      route(`/profile/${encodeURIComponent(peer)}`);
                    }}
                  />
                ) : (
                  <div
                    style={{
                      fontSize: '.85rem',
                      lineHeight: 1.7,
                      padding: '.6rem',
                      background: 'var(--bg-elevated)',
                      borderRadius: 'var(--radius-sm)',
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {renderSiteLinks(String(selectedMessage.body ?? ''))}
                  </div>
                )}
                {renderActionSection(selectedMessage)}
                <div class="msg-detail-remove-row">
                  <button
                    type="button"
                    class="msg-detail-remove-btn"
                    onClick={() => {
                      handleRemoveMessage(selectedMessage).catch(() => {
                        // 已於 handleRemoveMessage 內處理
                      });
                    }}
                  >
                    {lt('從我的收件匣移除', '從我的收件匣移除')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      </section>
    </div>
  );
}
