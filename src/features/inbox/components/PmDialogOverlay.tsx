import type { ComponentChildren, JSX } from 'preact';
import { createPortal, lazy, Suspense } from 'preact/compat';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';

import { FRIENDS_ENABLED } from '@/core/hidden-features';
import { pushOverlay } from '@/core/overlay-back';
import { useLegacyT } from '@/i18n/i18n';
import { useViewer } from '@/features/profile/data/viewer';
import { BusySpinner } from '@/ui/BusySpinner';
import { toast } from '@/ui/Toast';
import { FriendFollowButtons } from '@/features/profile/friends/FriendFollowButtons';
import { loadFriendsModule } from '@/features/profile/friends/use-friends';
import type { Relation } from '@/features/profile/friends/friends-cache';
import { ServerHoldText, serverHoldCode, serverHoldText } from '@/features/text-check/server-hold';
import {
  editPrivateMessage,
  markConversationRead,
  PM_MAX_BODY_LENGTH,
  recallPrivateMessage,
  sendPrivateMessage,
  subscribeConversation,
  type PmMessage,
} from '../data/pm-repo';
import { beginOptimisticPmRead, getInboxStoreState } from '../data/inbox-store';
import {
  discardPm,
  enqueuePm,
  mergeOutbox,
  pruneDelivered,
  pruneSentFor,
  retryPm,
  usePmOutbox,
  type PmOutboxItem,
  type PmRow,
} from '../data/pm-outbox';
import { getPmChatApi, type PmReaction } from '../data/pm-chat-api';
import {
  effectiveReactions,
  settleReactions,
  summarizeReactions,
  toggleMyReaction,
  usePmReactionVersion,
} from '../data/pm-reactions';
import {
  PmBubbleMenu,
  PmReactButton,
  PmReactionChips,
  useDismissReactTray,
  layoutPmRows,
  useLongPress,
  usePmViewportGuard,
} from './pm-chat-parts';
import { closePmDialog, usePmDialogTarget } from './pm-dialog-store';
import { renderPmMessageBody } from './pm-message-format';
import { pmClock, pmDayKey, pmDayLabel, pmMillis } from './pm-time';
import './pm-dialog.css';

// 封鎖與檢舉（3c）：moderation 一律 lazy 載入，不讓入口的動態依賴表多出新檔（入口 +0）。
const ModPersonMoreMenu = lazy(() => import('@/features/moderation/components/menus').then((m) => ({ default: m.PersonMoreMenu })));
const ModBlockedTag = lazy(() => import('@/features/moderation/components/menus').then((m) => ({ default: m.BlockedTag })));
const ModBlockGate = lazy(() => import('@/features/moderation/components/menus').then((m) => ({ default: m.BlockGate })));

const PM_MARK_READ_DEBOUNCE_MS = 500;
/** 字數剩這麼多時才顯示計數。 */
const PM_COUNT_SHOW_FROM = 250;

const SAFETY_NOTICE =
  '安全提醒：此連結由用戶提供，開啟前請確認網址與對方身份。ToosterX 不會透過私訊要求你提供密碼、驗證碼或付款資訊。';

const UID_RE = /^U[0-9a-f]{32}$/i;

// ASSUMPTION: B 尚無共用 toast 模組，先以瀏覽器 alert 呈現 A `showToast` 的原文。
function showToast(message: string): void {
  try {
    window.alert(message);
  } catch {
    console.warn('[pm-dialog]', message);
  }
}

function errorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    return String((err as { code?: unknown }).code ?? '');
  }
  return '';
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message ?? '');
  }
  return '';
}

/** 照 A `pmBuildConversationId`：`pm_<uidA>_<uidB>`，兩 UID 排序固定。 */
function buildConversationId(myUid: string, peerUid: string): string {
  const a = String(myUid ?? '').trim();
  const b = String(peerUid ?? '').trim();
  if (!a || !b || !UID_RE.test(a) || !UID_RE.test(b)) return '';
  const first = a < b ? a : b;
  const second = a < b ? b : a;
  return `pm_${first}_${second}`;
}

function getMessageId(message: PmMessage): string {
  return String(message.messageId || message.id || message._docId || '');
}

/** 對方和我的好友關係（只為了「非好友」標籤與加好友／關注列）；讀不到就當不知道，不顯示。 */
function usePeerRelation(myUid: string, peerUid: string): Relation | null {
  const [rel, setRel] = useState<Relation | null>(null);
  useEffect(() => {
    setRel(null);
    if (!FRIENDS_ENABLED || !myUid || !peerUid) return undefined;
    let alive = true;
    let off: (() => void) | null = null;
    const run = async (): Promise<void> => {
      const m = await loadFriendsModule();
      if (!alive) return;
      const sync = (): void => {
        const view = m.peekGraph(myUid);
        if (alive) setRel(view ? m.relationOf(view, peerUid) : null);
      };
      off = m.subscribeFriends(sync);
      await m.loadGraph(myUid);
      sync();
    };
    run().catch(() => undefined);
    return () => {
      alive = false;
      off?.();
    };
  }, [myUid, peerUid]);
  return rel;
}

/** 一則訊息的氣泡：點一下（觸控長按也可）開選單。 */
function PmBubble(props: {
  interactive: boolean;
  open: boolean;
  onToggle: () => void;
  children: ComponentChildren;
}): JSX.Element {
  const press = useLongPress(() => {
    if (props.interactive && !props.open) props.onToggle();
  });
  if (!props.interactive) return <div class="pm-message-bubble">{props.children}</div>;
  return (
    <div
      class="pm-message-bubble"
      role="button"
      tabIndex={0}
      aria-expanded={props.open}
      aria-haspopup="menu"
      onPointerDown={press.onPointerDown}
      onPointerUp={press.onPointerUp}
      onPointerLeave={press.onPointerLeave}
      onPointerCancel={press.onPointerCancel}
      onClick={(event) => {
        if (press.consumeClick()) return;
        if ((event.target as Element | null)?.closest('a')) return;
        props.onToggle();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        props.onToggle();
      }}
    >
      {props.children}
    </div>
  );
}

export function PmDialogOverlay(): JSX.Element | null {
  const lt = useLegacyT();
  const { route } = useLocation();
  const { uid } = useViewer();
  const target = usePmDialogTarget();

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  // 編輯被伺服器擋下時留住剛打的字，下次再按編輯帶回來；按取消就丟掉。
  const heldEditsRef = useRef(new Map<string, string>());
  const readTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readRunningRef = useRef(false);

  const [messages, setMessages] = useState<PmMessage[]>([]);
  const [composeBody, setComposeBody] = useState('');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [reactKey, setReactKey] = useState<string | null>(null);
  useDismissReactTray(reactKey, () => setReactKey(null));
  const [busyAction, setBusyAction] = useState<{
    messageId: string;
    type: 'editing' | 'recalling';
  } | null>(null);

  const myUid = String(uid ?? '');
  const peerUid = target?.uid ?? '';
  // 名字／頭像缺值時，先用收件匣已訂閱的對話列表補（不另讀）；仍沒有就顯示「未知用戶」，不再露出 UID。
  const peerThread = useMemo(
    () => (peerUid ? getInboxStoreState().threads.find((t) => t.peerUid === peerUid) : undefined),
    [peerUid],
  );
  const peerName = target?.name
    || (typeof peerThread?.peerName === 'string' ? peerThread.peerName : '')
    || lt('未知用戶', '未知用戶');
  const peerRef = useMemo(
    () => ({ uid: peerUid, name: peerName, photo: target?.pictureUrl ?? null }),
    [peerUid, peerName, target?.pictureUrl],
  );
  const peerPicture = target?.pictureUrl
    || (typeof peerThread?.peerAvatar === 'string' ? peerThread.peerAvatar : '');
  const peerInitial = String(peerName || '?').slice(0, 1);
  const conversationId = useMemo(
    () => buildConversationId(myUid, peerUid),
    [myUid, peerUid],
  );
  const outbox = usePmOutbox(myUid, peerUid);
  // 表情回應要等後端開放（pm-chat-api 預設「尚未開放」時，點氣泡只有自己的編輯／撤回，和第一版相同）。
  const chatApi = getPmChatApi();
  const reactionsOn = chatApi.available;
  usePmReactionVersion();
  const relation = usePeerRelation(myUid, peerUid);
  const notFriend = !!relation && !relation.fr;

  const isOwnMessage = useCallback(
    (message: PmMessage): boolean => message.fromUid === myUid || message.direction === 'out',
    [myUid],
  );
  const merged = useMemo(
    () => mergeOutbox(messages, outbox, isOwnMessage),
    [messages, outbox, isOwnMessage],
  );
  const keyword = searchKeyword.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!keyword) return merged.rows;
    return merged.rows.filter((row) => {
      const body = row.item ? row.item.body : String(row.message?.body || '');
      const sender = row.message ? String(row.message.senderName || '') : '';
      return body.toLowerCase().includes(keyword) || sender.toLowerCase().includes(keyword);
    });
  }, [merged, keyword]);
  const lastRowKey = rows.length > 0 ? rows[rows.length - 1]!.key : '';

  // 伺服器的表情資料追上我的樂觀覆寫後，改回以伺服器為準。
  useEffect(() => {
    if (!reactionsOn || !conversationId) return;
    settleReactions(
      conversationId,
      messages.map((m) => ({ id: getMessageId(m), reactions: m.reactions })),
      myUid,
    );
  }, [messages, reactionsOn, conversationId, myUid]);

  // 伺服器訊息已出現的樂觀氣泡移出送件匣（key 由 aliases 保留，畫面不重建）。
  useEffect(() => {
    if (merged.delivered.length > 0) pruneDelivered(merged.delivered);
  }, [merged]);

  // 關閉或換人：已送達的清掉；傳送中的照樣送完（不顯示），失敗的留到下次打開。
  useEffect(() => {
    if (!myUid || !peerUid) return undefined;
    return () => pruneSentFor(myUid, peerUid);
  }, [myUid, peerUid]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 切換對象時重設頁面狀態（照 A `_openPmDialogImpl` 先清空訊息與輸入）。
  useEffect(() => {
    setMessages([]);
    setComposeBody('');
    setSearchKeyword('');
    setSearchExpanded(false);
    setAvatarError(false);
    setLoaded(false);
    setSelectedKey(null);
    setBusyAction(null);
  }, [target?.uid]);

  useEffect(() => {
    if (!target) return;
    document.body.classList.add('pm-dialog-open');
    return () => {
      document.body.classList.remove('pm-dialog-open');
    };
  }, [target]);

  useEffect(() => {
    // viewer 首次渲染時 uid 可能還在載入：等 uid 到位後才判斷，避免一開就被關掉（T-019 瀏覽器實測抓到）。
    if (!target || !myUid || conversationId) return;
    showToast(lt('無法開啟私訊', '無法開啟私訊'));
    closePmDialog();
  }, [target, myUid, conversationId, lt]);

  const resizeInput = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    const style = window.getComputedStyle(input);
    const maxHeight = parseFloat(style.maxHeight || '') || 112;
    const nextHeight = Math.min(
      input.scrollHeight || input.offsetHeight || maxHeight,
      maxHeight,
    );
    input.style.height = `${nextHeight}px`;
    input.style.overflowY = (input.scrollHeight || 0) > maxHeight ? 'auto' : 'hidden';
  }, []);

  useEffect(() => {
    resizeInput();
  }, [composeBody, resizeInput]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [rows.length, lastRowKey]);

  // 照 A `_installPmDialogViewportGuard`：iOS 鍵盤／visualViewport 保護（共用零件，邏輯原樣）。
  usePmViewportGuard(overlayRef, listRef, target?.uid ?? null);

  // 照 A `_closePmDialog`：返回鍵、Esc、遮罩與 × 都關閉浮層。
  useEffect(() => {
    if (!target) return undefined;
    const release = pushOverlay(() => {
      closePmDialog();
      return true;
    });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closePmDialog();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      release();
      document.removeEventListener('keydown', onKey, true);
    };
  }, [target]);

  // 照 A `_startPmConversationListener`：開啟時訂閱、關閉時退訂。
  useEffect(() => {
    if (!target || !myUid || !conversationId) return undefined;

    let active = true;
    let hasReceivedSnapshot = false;
    let unsubscribe: (() => void) | null = null;
    // 鈴鐺樂觀已讀：看到未讀就先扣，已讀寫入結束再結算（失敗還原成伺服器資料）。
    let settleOptimisticRead: ((ok: boolean) => void) | null = null;

    const clearReadTimer = (): void => {
      if (readTimerRef.current) {
        clearTimeout(readTimerRef.current);
        readTimerRef.current = null;
      }
    };

    const runMarkRead = async (): Promise<void> => {
      if (!active || readRunningRef.current) return;
      readRunningRef.current = true;
      const settleRead = settleOptimisticRead;
      settleOptimisticRead = null;
      let ok = false;
      try {
        let guard = 0;
        while (active && guard < 20) {
          guard += 1;
          const result = await markConversationRead(conversationId);
          if (!active) break;
          if (!result.hasMore) break;
          if (result.readCount <= 0) {
            console.warn('[pm-dialog] mark read stopped because server made no progress');
            break;
          }
        }
        ok = true;
      } catch (err) {
        if (active) console.warn('[pm-dialog] mark read failed', err);
      } finally {
        readRunningRef.current = false;
        settleRead?.(ok);
      }
    };

    const scheduleMarkRead = (): void => {
      if (!active) return;
      settleOptimisticRead = beginOptimisticPmRead(myUid, conversationId);
      clearReadTimer();
      readTimerRef.current = setTimeout(() => {
        readTimerRef.current = null;
        runMarkRead().catch((err) => {
          console.warn('[pm-dialog] mark read task failed', err);
        });
      }, PM_MARK_READ_DEBOUNCE_MS);
    };

    try {
      unsubscribe = subscribeConversation(
        myUid,
        conversationId,
        (nextMessages) => {
          if (!active) return;
          hasReceivedSnapshot = true;
          setMessages(nextMessages);
          setLoaded(true);
          const shouldMarkRead = nextMessages.some(
            (message) => message.direction === 'in' && message.read === false,
          );
          if (shouldMarkRead) scheduleMarkRead();
          else clearReadTimer();
        },
        (err) => {
          if (!active) return;
          console.warn('[pm-dialog] conversation load failed', err);
          if (!hasReceivedSnapshot) showToast(lt('私訊載入失敗', '私訊載入失敗'));
          setLoaded(true); // 收掉「訊息載入中...」轉圈，不要失敗後一直轉。
        },
      );
    } catch (err) {
      console.warn('[pm-dialog] conversation subscribe failed', err);
      showToast(lt('私訊載入失敗', '私訊載入失敗'));
      setLoaded(true);
    }

    return () => {
      active = false;
      clearReadTimer();
      // 還沒送出已讀就關閉：撤掉樂觀標記，鈴鐺回到伺服器資料。
      settleOptimisticRead?.(false);
      settleOptimisticRead = null;
      if (unsubscribe) {
        try {
          unsubscribe();
        } catch (err) {
          console.warn('[pm-dialog] conversation unsubscribe failed', err);
        }
      }
    };
  }, [target, myUid, conversationId, lt]);

  const handlePeerProfile = useCallback(
    (event: JSX.TargetedMouseEvent<HTMLButtonElement>): void => {
      event.preventDefault();
      event.stopPropagation();
      if (!target) return;
      closePmDialog();
      route(`/profile/${encodeURIComponent(target.uid)}`);
    },
    [target, route],
  );

  const sendFailText = useCallback(
    (item: PmOutboxItem): string | JSX.Element => {
      if (item.error === 'blocked' || item.error === 'revise') return <ServerHoldText code={item.error} />;
      if (item.error === 'rate') return lt('私訊太頻繁，請稍後再試', '私訊太頻繁，請稍後再試');
      if (item.error === 'denied') return lt('目前無法私訊此用戶', '目前無法私訊此用戶');
      return lt('私訊送出失敗', '私訊送出失敗');
    },
    [lt],
  );

  // 樂觀送出：按下就排入送件匣、清空輸入框，氣泡立刻出現（傳送中）；可連續送，依序送出。
  const handleSend = useCallback((): void => {
    if (!target || !myUid || !conversationId) return;
    const body = composeBody.trim();
    if (!body) return;
    if (body.length > PM_MAX_BODY_LENGTH) {
      showToast(
        lt('訊息最多 {max} 字', '訊息最多 {max} 字', { max: PM_MAX_BODY_LENGTH }),
      );
      return;
    }
    const baseline = messages.map(getMessageId).filter(Boolean);
    enqueuePm(myUid, target.uid, body, baseline);
    setComposeBody('');
    setSelectedKey(null);
    if (searchKeyword) setSearchKeyword('');
  }, [target, myUid, conversationId, composeBody, messages, searchKeyword, lt]);

  const handleEdit = useCallback(
    async (message: PmMessage): Promise<void> => {
      if (!target || !conversationId || busyAction) return;
      const messageId = getMessageId(message);
      if (!messageId) return;
      if (message.peerRead === true) {
        showToast(lt('對方已讀，無法編輯或撤回', '對方已讀，無法編輯或撤回'));
        return;
      }
      const nextBody = window.prompt(
        lt('編輯訊息', '編輯訊息'),
        heldEditsRef.current.get(messageId) ?? String(message.body || ''),
      );
      heldEditsRef.current.delete(messageId);
      if (nextBody == null) return;
      const body = String(nextBody || '').trim();
      if (!body || body.length > PM_MAX_BODY_LENGTH) {
        showToast(
          lt('訊息最多 {max} 字', '訊息最多 {max} 字', { max: PM_MAX_BODY_LENGTH }),
        );
        return;
      }

      setBusyAction({ messageId, type: 'editing' });
      try {
        await editPrivateMessage(conversationId, messageId, body);
      } catch (err) {
        console.warn('[pm-dialog] edit failed', err);
        if (!mountedRef.current) return;
        const hold = serverHoldCode(err);
        if (hold) {
          heldEditsRef.current.set(messageId, body);
          const holdText = await serverHoldText(hold);
          if (mountedRef.current) showToast(holdText);
          return;
        }
        const code = errorCode(err);
        const text = errorMessage(err);
        if (code.includes('failed-precondition') && text.includes('already read')) {
          showToast(lt('對方已讀，無法編輯或撤回', '對方已讀，無法編輯或撤回'));
        } else if (code.includes('failed-precondition')) {
          showToast(lt('訊息狀態已變更，無法編輯或撤回', '訊息狀態已變更，無法編輯或撤回'));
        } else {
          showToast(lt('編輯失敗，請稍後再試', '編輯失敗，請稍後再試'));
        }
      } finally {
        if (mountedRef.current) setBusyAction(null);
      }
    },
    [target, conversationId, busyAction, lt],
  );

  const handleRecall = useCallback(
    async (message: PmMessage): Promise<void> => {
      if (!target || !conversationId || busyAction) return;
      const messageId = getMessageId(message);
      if (!messageId) return;
      if (message.peerRead === true) {
        showToast(lt('對方已讀，無法編輯或撤回', '對方已讀，無法編輯或撤回'));
        return;
      }
      if (!window.confirm(lt('確定要撤回這則訊息嗎？', '確定要撤回這則訊息嗎？'))) return;

      setBusyAction({ messageId, type: 'recalling' });
      try {
        await recallPrivateMessage(conversationId, messageId);
      } catch (err) {
        console.warn('[pm-dialog] recall failed', err);
        if (!mountedRef.current) return;
        const code = errorCode(err);
        const text = errorMessage(err);
        if (code.includes('failed-precondition') && text.includes('already read')) {
          showToast(lt('對方已讀，無法編輯或撤回', '對方已讀，無法編輯或撤回'));
        } else if (code.includes('failed-precondition')) {
          showToast(lt('訊息狀態已變更，無法編輯或撤回', '訊息狀態已變更，無法編輯或撤回'));
        } else {
          showToast(lt('撤回失敗，請稍後再試', '撤回失敗，請稍後再試'));
        }
      } finally {
        if (mountedRef.current) setBusyAction(null);
      }
    },
    [target, conversationId, busyAction, lt],
  );

  const handleReact = useCallback(
    async (message: PmMessage, picked: PmReaction): Promise<void> => {
      const messageId = getMessageId(message);
      if (!conversationId || !messageId || !myUid) return;
      setReactKey(null);
      const ok = await toggleMyReaction({
        scope: conversationId,
        messageId,
        myUid,
        server: message.reactions,
        picked,
        send: (reaction) => chatApi.reactPrivateMessage({ conversationId, messageId, reaction }),
      });
      if (!ok && mountedRef.current) {
        toast.show({ message: lt('表情回應失敗，請稍後再試', '表情回應失敗，請稍後再試'), tone: 'error' });
      }
    },
    [conversationId, myUid, chatApi, lt],
  );

  const toggleSearch = useCallback((): void => {
    const next = !searchExpanded;
    setSearchExpanded(next);
    if (next) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    } else {
      setSearchKeyword('');
    }
  }, [searchExpanded]);

  if (!target) return null;

  const avatar = (big: boolean): JSX.Element => (
    peerPicture && !avatarError ? (
      <img
        src={peerPicture}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setAvatarError(true)}
      />
    ) : (
      <span class={big ? 'pm-dialog-initial is-big' : 'pm-dialog-initial'}>{peerInitial}</span>
    )
  );

  const nowMs = Date.now();
  const cells = layoutPmRows(rows.map((row) => {
    const own = row.item ? true : isOwnMessage(row.message!);
    const ms = row.item ? row.item.createdAt : pmMillis(row.message?.createdAt);
    return { sender: own ? 'own' : 'peer', at: ms };
  }));

  const messageNodes: JSX.Element[] = [];
  rows.forEach((row: PmRow, i) => {
    const { at, newDay, joinsPrev, isLast } = cells[i]!;
    const own = row.item ? true : isOwnMessage(row.message!);
    if (newDay && at != null) {
      messageNodes.push(
        <div key={`day-${pmDayKey(at)}`} class="pm-day" role="separator">
          <span>{pmDayLabel(at, nowMs)}</span>
        </div>,
      );
    }

    const item = row.item;
    const message = row.message;
    const messageId = message ? getMessageId(message) : '';
    const status = message ? String(message.status || 'active') : 'active';
    const recalled = status === 'recalled';
    const edited = status === 'edited';
    const peerRead = own && message?.peerRead === true;
    const isBusy = !!message && busyAction?.messageId === messageId;
    const canEdit = own && !!message && !!messageId && !recalled && !peerRead && !isBusy;
    const canReact = reactionsOn && !!message && !!messageId && !recalled && !isBusy;
    const interactive = canEdit;
    const selected = interactive && selectedKey === row.key;
    const reactOpen = canReact && reactKey === row.key;
    const reactionMap = message && reactionsOn && !recalled
      ? effectiveReactions(conversationId, messageId, message.reactions, myUid)
      : {};
    const summary = summarizeReactions(reactionMap, myUid);
    const bodyText = item
      ? item.body
      : recalled
        ? lt('訊息已撤回', '訊息已撤回')
        : String(message?.body ?? '');
    const rendered = renderPmMessageBody(bodyText);
    const sending = item?.state === 'sending';
    const failed = item?.state === 'failed';

    const metaParts: string[] = [];
    if (sending) {
      metaParts.push(lt('傳送中', '傳送中'));
    } else if (!failed) {
      if (at != null && (isLast || edited || isBusy)) metaParts.push(pmClock(at));
      if (isBusy) {
        metaParts.push(
          busyAction?.type === 'recalling' ? lt('撤回中', '撤回中') : lt('編輯中', '編輯中'),
        );
      }
      if (edited) metaParts.push(lt('已編輯', '已編輯'));
      if (peerRead && isLast) metaParts.push(lt('已讀', '已讀'));
    }
    const showMeta = metaParts.length > 0 || failed;

    const cls = [
      'pm-message',
      own ? 'is-own' : 'is-peer',
      joinsPrev ? 'is-joined' : '',
      isLast ? 'is-last' : '',
      recalled ? 'is-recalled' : '',
      sending ? 'is-sending' : '',
      failed ? 'is-failed' : '',
      item ? 'is-local' : '',
      isBusy ? 'is-pending' : '',
      selected ? 'is-selected' : '',
      reactOpen ? 'is-reacting' : '',
      summary.length > 0 ? 'has-reacts' : '',
    ].filter(Boolean).join(' ');

    messageNodes.push(
      <article key={row.key} class={cls} data-message-id={messageId || undefined}>
        <div class="pm-message-wrap">
          <PmBubble
            interactive={interactive}
            open={selected}
            onToggle={() => setSelectedKey(selected ? null : row.key)}
          >
            {rendered.nodes}
          </PmBubble>
          <PmReactionChips summary={summary} />
          {canReact && message && (
            <PmReactButton
              open={reactOpen}
              mine={reactionMap[myUid] ?? null}
              below={i === 0}
              onToggle={() => {
                setSelectedKey(null);
                setReactKey(reactOpen ? null : row.key);
              }}
              onPick={(picked) => {
                handleReact(message, picked).catch((err) => {
                  console.error('[pm-dialog] react task failed', err);
                });
              }}
            />
          )}
        </div>
        {!recalled && rendered.hasExternalLink && (
          <div class="pm-message-link-safety" role="note">
            {lt(SAFETY_NOTICE, SAFETY_NOTICE)}
          </div>
        )}
        {showMeta && (
          <div class="pm-message-meta">
            {failed && item ? (
              <>
                <span class="pm-message-fail">
                  <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                    <circle cx="8" cy="8" r="7" />
                    <path d="M8 4.6v4.1M8 11.2v.2" />
                  </svg>
                  {sendFailText(item)}
                </span>
                {item.error !== 'blocked' && item.error !== 'revise' && (
                  <button type="button" class="pm-message-retry" onClick={() => retryPm(item.localId)}>
                    {lt('重試', '重試')}
                  </button>
                )}
                <button type="button" class="pm-message-discard" onClick={() => discardPm(item.localId)}>
                  {lt('刪除', '刪除')}
                </button>
              </>
            ) : (
              <span>
                {(sending || isBusy) && <BusySpinner tone="current" class="busy-spinner--gap pm-meta-spin" />}
                {metaParts.join(' · ')}
              </span>
            )}
          </div>
        )}
        {selected && message && (
          <PmBubbleMenu
            messageId={messageId}
            onEdit={() => {
              setSelectedKey(null);
              handleEdit(message).catch((err) => {
                console.error('[pm-dialog] edit task failed', err);
              });
            }}
            onRecall={() => {
              setSelectedKey(null);
              handleRecall(message).catch((err) => {
                console.error('[pm-dialog] recall task failed', err);
              });
            }}
          />
        )}
      </article>,
    );
  });

  const bodyLength = composeBody.length;
  const canSend = composeBody.trim().length > 0;

  return createPortal(
    <div
      id="pm-dialog-overlay"
      class="pm-dialog-overlay"
      data-confirm-host=""
      ref={overlayRef}
      onClick={(event) => {
        if (event.target === event.currentTarget) closePmDialog();
      }}
    >
      <section
        class="pm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={lt('私訊對話', '私訊對話')}
      >
        <header class="pm-dialog-header">
          <button
            type="button"
            class="pm-dialog-close"
            aria-label={lt('關閉', '關閉')}
            onClick={() => closePmDialog()}
          >
            {/* 手機全螢幕用返回箭頭、寬螢幕卡片用 ×（CSS 切換）。 */}
            <svg class="pm-dialog-close-back" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M14.5 5.5 8 12l6.5 6.5" />
            </svg>
            <svg class="pm-dialog-close-x" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
            </svg>
          </button>
          <button
            type="button"
            class="pm-dialog-avatar"
            aria-label={lt('Open user profile', 'Open user profile')}
            data-peer-uid={target.uid}
            data-peer-name={peerName}
            onClick={handlePeerProfile}
          >
            {avatar(false)}
          </button>
          {/* 第三版：暱稱放進卡片（太長省略），非好友時加好友／關注兩顆圓鈕與暱稱同一排，取代第二版標題下的細列。 */}
          <span class="pm-dialog-title">
            <span class="pm-dialog-namecard">
              <strong class="pm-dialog-peer-name" data-no-translate>
                {peerName}
              </strong>
              {notFriend && <span class="pm-dialog-tag">{lt('非好友', '非好友')}</span>}
              <Suspense fallback={null}><ModBlockedTag uid={peerUid} /></Suspense>
            </span>
          </span>
          {notFriend && (() => {
            const soc = (): JSX.Element => (
              <span class="pm-dialog-soc">
                <FriendFollowButtons viewerUid={myUid} peerUid={target.uid} peerName={peerName} variant="chat" />
              </span>
            );
            return <Suspense fallback={soc()}><ModBlockGate peer={peerRef}>{soc()}</ModBlockGate></Suspense>;
          })()}
          <button
            type="button"
            class={`pm-dialog-search-toggle${searchExpanded ? ' is-active' : ''}`}
            aria-label={lt('搜尋對話', '搜尋對話')}
            aria-expanded={searchExpanded}
            onClick={toggleSearch}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <circle cx="10.75" cy="10.75" r="5.75" />
              <path d="m15.2 15.2 4.3 4.3" />
            </svg>
          </button>
          {peerUid && <Suspense fallback={null}><ModPersonMoreMenu peer={peerRef} targetType="pmPeer" /></Suspense>}
        </header>
        {searchExpanded && (
          <div class="pm-dialog-searchbar">
            <input
              ref={searchInputRef}
              class="pm-dialog-search"
              type="search"
              placeholder={lt('搜尋', '搜尋')}
              value={searchKeyword}
              onInput={(event) => setSearchKeyword(event.currentTarget.value)}
            />
          </div>
        )}

        <div
          class="pm-dialog-messages"
          ref={listRef}
          onClick={(event) => {
            if (selectedKey && !(event.target as Element | null)?.closest('.pm-message.is-selected')) {
              setSelectedKey(null);
            }
          }}
        >
          {messageNodes.length > 0 ? (
            messageNodes
          ) : keyword ? (
            <div class="pm-empty-dialog">
              {lt('沒有符合條件的訊息', '沒有符合條件的訊息')}
            </div>
          ) : loaded ? (
            <div class="pm-dialog-hello" aria-hidden="true">
              <span class="pm-dialog-hello-avatar">{avatar(true)}</span>
              <strong data-no-translate>{peerName}</strong>
            </div>
          ) : (
            <div class="pm-dialog-loading" role="status">
              <BusySpinner tone="current" />
              <span>{lt('訊息載入中...', '訊息載入中...')}</span>
            </div>
          )}
        </div>

        {(() => {
        const compose = (): JSX.Element => (
        <form
          class="pm-dialog-compose"
          onSubmit={(event) => {
            event.preventDefault();
            handleSend();
          }}
        >
          <div class="pm-dialog-field">
            <textarea
              ref={inputRef}
              class="pm-dialog-input"
              maxLength={PM_MAX_BODY_LENGTH}
              rows={1}
              placeholder={lt('輸入訊息', '輸入訊息')}
              aria-label={lt('輸入訊息', '輸入訊息')}
              value={composeBody}
              onInput={(event) => {
                setComposeBody(event.currentTarget.value);
                resizeInput();
              }}
            />
            {bodyLength >= PM_COUNT_SHOW_FROM && (
              <span class="pm-dialog-count" aria-live="polite">
                {bodyLength}/{PM_MAX_BODY_LENGTH}
              </span>
            )}
          </div>
          <button
            type="submit"
            class="pm-dialog-send"
            aria-label={lt('送出', '送出')}
            disabled={!canSend}
            // 送出時不讓輸入框失焦：手機鍵盤不收起，可連續輸入。
            onPointerDown={(event) => event.preventDefault()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M12 19V5.5M6.2 11.2 12 5.4l5.8 5.8" />
            </svg>
          </button>
        </form>
        );
        return <Suspense fallback={compose()}><ModBlockGate peer={peerRef} showBar>{compose()}</ModBlockGate></Suspense>;
        })()}
      </section>
    </div>,
    document.body,
  );
}

export default PmDialogOverlay;
