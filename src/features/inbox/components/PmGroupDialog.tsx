// 群組聊天室（2026-12-11 站長第二版）：和 1:1 私訊同一套外觀與行為（樂觀送出、表情回應、編輯撤回、iOS 鍵盤保護），
// 另外顯示發言者頭像與名字（連續發言只顯示一次）、標題顯示群組名＋人數，成員面板可看成員、改名與加人（建立者）、退出群組。
// 資料一律走 pm-chat-api（後端未開放時這個元件不會被打開：入口只在 available=true 時出現）。
import type { ComponentChildren, JSX } from 'preact';
import { createPortal, lazy, Suspense } from 'preact/compat';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import { useLegacyT } from '@/i18n/i18n';
import { useViewer } from '@/features/profile/data/viewer';
import { ServerHoldText, serverHoldCode, serverHoldText } from '@/features/text-check/server-hold';
import { appConfirm } from '@/ui/AppConfirm';
import { Avatar } from '@/ui/Avatar';
import { BusySpinner } from '@/ui/BusySpinner';
import { toast } from '@/ui/Toast';

import {
  PM_GROUP_MAX_MEMBERS,
  PM_GROUP_NAME_MAX,
  getPmChatApi,
  normalizePmGroupName,
  type PmGroupInfo,
  type PmGroupMessage,
  type PmReaction,
} from '../data/pm-chat-api';
import {
  discardGroupMessage,
  enqueueGroupMessage,
  mergeGroupOutbox,
  pruneGroupDelivered,
  pruneGroupSentFor,
  retryGroupMessage,
  useGroupOutbox,
  type PmGroupOutboxItem,
} from '../data/pm-group-outbox';
import { PM_MAX_BODY_LENGTH } from '../data/pm-repo';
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
  layoutPmRows,
  useDismissReactTray,
  useLongPress,
  usePmViewportGuard,
} from './pm-chat-parts';
import { pmGroupColorIndex, pmGroupColorStyle } from './pm-group-colors';
import { GroupIcon } from './pm-group-icon';
import { closePmGroupDialog, usePmGroupTarget } from './pm-group-store';
import { PmFriendPicker, usePickerFriends } from './PmFriendPicker';
import { renderPmMessageBody } from './pm-message-format';
import { PmRoleTag, pmRoleCardClass, pmSpecialRole } from './pm-role';
import { pmClock, pmDayKey, pmDayLabel, pmMillis } from './pm-time';
import { pmSystemText } from './pm-system-text';
import './pm-dialog.css';
import './pm-group.css';

// 封鎖與檢舉（3c）：moderation 一律 lazy 載入，不讓入口的動態依賴表多出新檔（入口 +0）。
const ModBlockedSetProbe = lazy(() => import('@/features/moderation/components/menus').then((m) => ({ default: m.BlockedSetProbe })));
const ModCollapsedRow = lazy(() => import('@/features/moderation/components/menus').then((m) => ({ default: m.CollapsedRow })));
const ModPeerMessageActions = lazy(() => import('@/features/moderation/components/menus').then((m) => ({ default: m.PeerMessageActions })));

const MARK_READ_DEBOUNCE_MS = 500;
const COUNT_SHOW_FROM = 250;

function errorCode(err: unknown): string {
  return err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
}
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : '';
}

function Bubble(props: { interactive: boolean; open: boolean; onToggle: () => void; children: ComponentChildren }): JSX.Element {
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

type SheetMode = 'list' | 'rename' | 'add';

/** 成員面板：成員名單、改名與加人（建立者）、退出群組。 */
function MembersSheet(props: {
  info: PmGroupInfo;
  myUid: string;
  onClose: () => void;
}): JSX.Element {
  const lt = useLegacyT();
  const api = getPmChatApi();
  const { info, myUid } = props;
  const isOwner = info.ownerUid === myUid;
  const [mode, setMode] = useState<SheetMode>('list');
  const [name, setName] = useState(info.name);
  const [picked, setPicked] = useState<string[]>([]);
  // 哪個動作在等後端（站長 12-11：按鈕內轉圈＋短文字）；null＝沒有。
  const [busyKind, setBusyKind] = useState<'rename' | 'add' | 'leave' | null>(null);
  const busy = busyKind !== null;
  const friends = usePickerFriends(myUid);
  const memberSet = useMemo(() => new Set(info.members.map((m) => m.uid)), [info.members]);
  const room = Math.max(0, PM_GROUP_MAX_MEMBERS - info.members.length);
  const unknown = lt('未知用戶', '未知用戶');

  const run = async (kind: 'rename' | 'add' | 'leave', task: () => Promise<void>, failText: string): Promise<boolean> => {
    setBusyKind(kind);
    try {
      await task();
      return true;
    } catch (err) {
      console.warn('[pm-group] action failed', err);
      const hold = serverHoldCode(err);
      toast.show({ message: hold ? await serverHoldText(hold) : failText, tone: 'error' });
      return false;
    } finally {
      setBusyKind(null);
    }
  };
  const busyLabel = (text: string, light = true): JSX.Element => (
    <>
      <BusySpinner tone={light ? 'light' : 'current'} />
      <span>{text}</span>
    </>
  );

  const saveName = async (): Promise<void> => {
    const safe = normalizePmGroupName(name);
    if (!safe || busy) return;
    if (safe === info.name) {
      setMode('list');
      return;
    }
    const ok = await run('rename', () => api.renamePmGroup({ groupId: info.groupId, name: safe }), lt('改名失敗，請稍後再試', '改名失敗，請稍後再試'));
    if (ok) setMode('list');
  };
  const addMembers = async (): Promise<void> => {
    if (picked.length === 0 || busy) return;
    const ok = await run(
      'add',
      () => api.addPmGroupMembers({ groupId: info.groupId, memberUids: picked }),
      lt('邀請失敗，請稍後再試', '邀請失敗，請稍後再試'),
    );
    if (ok) {
      setPicked([]);
      setMode('list');
    }
  };
  const leave = async (): Promise<void> => {
    if (busy) return;
    const yes = await appConfirm(lt('退出「{name}」？', '退出「{name}」？', { name: info.name }), {
      okText: lt('退出群組', '退出群組'),
      danger: true,
    });
    if (!yes) return;
    const ok = await run('leave', () => api.leavePmGroup({ groupId: info.groupId }), lt('退出失敗，請稍後再試', '退出失敗，請稍後再試'));
    if (ok) closePmGroupDialog();
  };

  let title = lt('成員 {n}', '成員 {n}', { n: info.members.length });
  if (mode === 'rename') title = lt('群組名稱', '群組名稱');
  if (mode === 'add') title = lt('邀請好友', '邀請好友');

  return (
    <div class="pmg-sheet" role="dialog" aria-modal="true" aria-label={title}>
      <header class="pmg-sheet-head">
        <button
          type="button"
          class="pm-dialog-close pmg-sheet-back"
          aria-label={lt('返回', '返回')}
          onClick={() => (mode === 'list' ? props.onClose() : setMode('list'))}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>
        </button>
        <strong>{title}</strong>
        {mode === 'add' && <span class="pmg-sheet-count">{picked.length}/{room}</span>}
      </header>

      {mode === 'list' && (
        <div class="pmg-sheet-body">
          {isOwner && (
            <div class="pmg-actions">
              <button type="button" class="pmg-action" onClick={() => { setName(info.name); setMode('rename'); }}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4.5 19.5h4l10-10-4-4-10 10z" /><path d="M13 7l4 4" /></svg>
                {lt('改名', '改名')}
              </button>
              <button type="button" class="pmg-action" disabled={room === 0} onClick={() => setMode('add')}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="9.5" cy="8.5" r="3.3" /><path d="M3.5 19.5c.7-3.3 3-5.1 6-5.1 1.6 0 3 .5 4.1 1.5" /><path d="M18 13.5v6M15 16.5h6" /></svg>
                {lt('加人', '加人')}
              </button>
            </div>
          )}
          <ul class="pmg-members">
            {info.members.map((m) => (
              <li key={m.uid} class={`pmg-member${pmRoleCardClass(pmSpecialRole(m.siteRole))}`}>
                <Avatar name={m.name || unknown} pictureUrl={m.avatar || null} size="md" decorative class="pmp-av" />
                <span class="pmp-name" data-no-translate>{m.name || unknown}</span>
                <PmRoleTag role={pmSpecialRole(m.siteRole)} />
                {m.uid === info.ownerUid && <span class="pmg-badge">{lt('建立者', '建立者')}</span>}
                {m.uid === myUid && <span class="pmg-badge is-me">{lt('你', '你')}</span>}
              </li>
            ))}
          </ul>
          <button type="button" class={`pmg-leave${busyKind === 'leave' ? ' is-busy' : ''}`} disabled={busy} aria-busy={busyKind === 'leave'} onClick={() => void leave()}>
            {busyKind === 'leave' ? busyLabel(lt('正在退出群組...', '正在退出群組...'), false) : lt('退出群組', '退出群組')}
          </button>
        </div>
      )}

      {mode === 'rename' && (
        <form
          class="pmg-sheet-body pmg-form"
          onSubmit={(event) => {
            event.preventDefault();
            void saveName();
          }}
        >
          <input
            class="pmg-input pm-dialog-search"
            value={name}
            maxLength={PM_GROUP_NAME_MAX}
            aria-label={lt('群組名稱', '群組名稱')}
            onInput={(event) => setName(event.currentTarget.value)}
          />
          <button type="submit" class={`pmg-primary${busyKind === 'rename' ? ' is-busy' : ''}`} disabled={busy || !normalizePmGroupName(name)} aria-busy={busyKind === 'rename'}>
            {busyKind === 'rename' ? busyLabel(lt('儲存中...', '儲存中...')) : lt('儲存', '儲存')}
          </button>
        </form>
      )}

      {mode === 'add' && (
        <div class="pmg-sheet-body pmg-add">
          <div class="pmg-scroll">
            <PmFriendPicker friends={friends} exclude={memberSet} max={room} selected={picked} onChange={setPicked} />
          </div>
          <button type="button" class={`pmg-primary${busyKind === 'add' ? ' is-busy' : ''}`} disabled={busy || picked.length === 0} aria-busy={busyKind === 'add'} onClick={() => void addMembers()}>
            {busyKind === 'add'
              ? busyLabel(lt('正在加入成員...', '正在加入成員...'))
              : picked.length > 0 ? lt('邀請 {n} 人', '邀請 {n} 人', { n: picked.length }) : lt('邀請', '邀請')}
          </button>
        </div>
      )}
    </div>
  );
}

export function PmGroupDialog(): JSX.Element | null {
  const lt = useLegacyT();
  const { uid } = useViewer();
  const target = usePmGroupTarget();
  const api = getPmChatApi();
  const myUid = String(uid ?? '');
  const groupId = target?.groupId ?? '';
  const scope = `g:${groupId}`;

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const mountedRef = useRef(true);
  // 編輯被伺服器擋下時留住剛打的字，下次再按編輯帶回來；按取消就丟掉。
  const heldEditsRef = useRef(new Map<string, string>());
  const [info, setInfo] = useState<PmGroupInfo | null | undefined>(undefined);
  const [messages, setMessages] = useState<PmGroupMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [composeBody, setComposeBody] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [reactKey, setReactKey] = useState<string | null>(null);
  useDismissReactTray(reactKey, () => setReactKey(null));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyRecall, setBusyRecall] = useState(false);
  const [sheet, setSheet] = useState(false);
  usePmReactionVersion();
  const [blockedSet, setBlockedSet] = useState<ReadonlySet<string>>(() => new Set());
  const [unfoldedRuns, setUnfoldedRuns] = useState<ReadonlySet<string>>(() => new Set());

  const outbox = useGroupOutbox(myUid, groupId);
  const merged = useMemo(() => mergeGroupOutbox(messages, outbox), [messages, outbox]);
  const rows = merged.rows;
  const lastKey = rows.length > 0 ? rows[rows.length - 1]!.key : '';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setInfo(undefined);
    setMessages([]);
    setLoaded(false);
    setComposeBody('');
    setSelectedKey(null);
    setSheet(false);
  }, [groupId]);

  useEffect(() => {
    if (merged.delivered.length > 0) pruneGroupDelivered(merged.delivered);
  }, [merged]);

  useEffect(() => {
    if (!myUid || !groupId) return undefined;
    return () => pruneGroupSentFor(myUid, groupId);
  }, [myUid, groupId]);

  useEffect(() => {
    settleReactions(scope, messages, myUid);
  }, [messages, scope, myUid]);

  useEffect(() => {
    if (!target) return undefined;
    document.body.classList.add('pm-dialog-open');
    return () => document.body.classList.remove('pm-dialog-open');
  }, [target]);

  usePmViewportGuard(overlayRef, listRef, groupId || null);

  // 送出後輸入框回到一行高。
  useEffect(() => {
    if (!composeBody && inputRef.current) inputRef.current.style.height = '';
  }, [composeBody]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [rows.length, lastKey]);

  // 返回鍵／Esc：先關成員面板，再關聊天室。
  useEffect(() => {
    if (!target) return undefined;
    const release = pushOverlay(() => {
      closePmGroupDialog();
      return true;
    });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (sheet) setSheet(false);
      else closePmGroupDialog();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      release();
      document.removeEventListener('keydown', onKey, true);
    };
  }, [target, sheet]);

  // 訂閱群組資料與訊息；有新訊息就（延遲）標記已讀。
  useEffect(() => {
    if (!groupId || !myUid) return undefined;
    let active = true;
    let readTimer: ReturnType<typeof setTimeout> | null = null;
    const offInfo = api.subscribeGroup(groupId, (next) => {
      if (active) setInfo(next);
    }, (err) => console.warn('[pm-group] info load failed', err));
    const offMsgs = api.subscribeGroupMessages(groupId, (next) => {
      if (!active) return;
      setMessages(next);
      setLoaded(true);
      if (readTimer) clearTimeout(readTimer);
      readTimer = setTimeout(() => {
        api.markPmGroupRead({ groupId }).catch((err) => console.warn('[pm-group] mark read failed', err));
      }, MARK_READ_DEBOUNCE_MS);
    }, (err) => {
      if (!active) return;
      console.warn('[pm-group] messages load failed', err);
      setLoaded(true);
    });
    return () => {
      active = false;
      if (readTimer) clearTimeout(readTimer);
      offInfo();
      offMsgs();
    };
  }, [groupId, myUid, api]);

  const handleSend = useCallback((): void => {
    if (!groupId || !myUid || !info) return;
    const body = composeBody.trim();
    if (!body) return;
    if (body.length > PM_MAX_BODY_LENGTH) {
      toast.show({ message: lt('訊息最多 {max} 字', '訊息最多 {max} 字', { max: PM_MAX_BODY_LENGTH }), tone: 'error' });
      return;
    }
    enqueueGroupMessage(myUid, groupId, body);
    setComposeBody('');
    setSelectedKey(null);
  }, [groupId, myUid, info, composeBody, lt]);

  const actFail = useCallback((err: unknown, fallback: string): void => {
    const code = errorCode(err);
    if (code.includes('failed-precondition') && errorMessage(err).includes('already read')) {
      toast.show({ message: lt('已有人讀過，無法編輯或撤回', '已有人讀過，無法編輯或撤回'), tone: 'error' });
    } else {
      toast.show({ message: fallback, tone: 'error' });
    }
  }, [lt]);

  const handleEdit = useCallback(async (message: PmGroupMessage): Promise<void> => {
    if (busyId) return;
    const next = window.prompt(lt('編輯訊息', '編輯訊息'), heldEditsRef.current.get(message.id) ?? message.body);
    heldEditsRef.current.delete(message.id);
    if (next == null) return;
    const body = next.trim();
    if (!body || body.length > PM_MAX_BODY_LENGTH) return;
    setBusyRecall(false);
    setBusyId(message.id);
    try {
      await api.editGroupMessage({ groupId, messageId: message.id, body });
    } catch (err) {
      const hold = serverHoldCode(err);
      if (hold) {
        heldEditsRef.current.set(message.id, body);
        const holdText = await serverHoldText(hold);
        if (mountedRef.current) toast.show({ message: holdText, tone: 'error' });
      } else if (mountedRef.current) actFail(err, lt('編輯失敗，請稍後再試', '編輯失敗，請稍後再試'));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  }, [api, groupId, busyId, lt, actFail]);

  const handleRecall = useCallback(async (message: PmGroupMessage): Promise<void> => {
    if (busyId) return;
    if (!window.confirm(lt('確定要撤回這則訊息嗎？', '確定要撤回這則訊息嗎？'))) return;
    setBusyRecall(true);
    setBusyId(message.id);
    try {
      await api.recallGroupMessage({ groupId, messageId: message.id });
    } catch (err) {
      if (mountedRef.current) actFail(err, lt('撤回失敗，請稍後再試', '撤回失敗，請稍後再試'));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  }, [api, groupId, busyId, lt, actFail]);

  const handleReact = useCallback(async (message: PmGroupMessage, picked: PmReaction): Promise<void> => {
    setSelectedKey(null);
    const ok = await toggleMyReaction({
      scope,
      messageId: message.id,
      myUid,
      server: message.reactions,
      picked,
      send: (reaction) => api.reactGroupMessage({ groupId, messageId: message.id, reaction }),
    });
    if (!ok && mountedRef.current) {
      toast.show({ message: lt('表情回應失敗，請稍後再試', '表情回應失敗，請稍後再試'), tone: 'error' });
    }
  }, [scope, myUid, api, groupId, lt]);

  const sendFailText = (item: PmGroupOutboxItem): string | JSX.Element => {
    if (item.error === 'blocked' || item.error === 'revise') return <ServerHoldText code={item.error} />;
    if (item.error === 'rate') return lt('私訊太頻繁，請稍後再試', '私訊太頻繁，請稍後再試');
    if (item.error === 'denied') return lt('你已不在這個群組', '你已不在這個群組');
    return lt('私訊送出失敗', '私訊送出失敗');
  };

  if (!target) return null;

  const unknown = lt('未知用戶', '未知用戶');
  const title = info?.name || target.name || lt('群組', '群組');
  const memberCount = info?.members.length ?? 0;
  const members = new Map((info?.members ?? []).map((m) => [m.uid, m]));
  const otherMembers = (info?.members ?? []).filter((m) => m.uid !== myUid);
  const othersReadAt = otherMembers.map((m) => m.lastReadAt ?? 0);
  const othersReadSeq = otherMembers.map((m) => m.readSeq ?? 0);
  const nowMs = Date.now();

  const cells = layoutPmRows(rows.map((row) => {
    if (row.item) return { sender: myUid, at: row.item.createdAt };
    const m = row.message!;
    return { sender: m.kind === 'system' ? 'system' : m.fromUid, at: pmMillis(m.createdAt) };
  }));

  // 被我封鎖的成員連續幾則合成一列（站長 12-14 選定）；只影響我這邊的顯示。
  const foldOf = new Map<string, { runKey: string; n: number; first: boolean }>();
  {
    let i = 0;
    while (i < rows.length) {
      const m = rows[i]!.message;
      const uid = m && m.kind !== 'system' && m.fromUid !== myUid ? m.fromUid : '';
      if (uid && blockedSet.has(uid)) {
        let j = i;
        while (j < rows.length) {
          const mj = rows[j]!.message;
          if (!mj || mj.kind === 'system' || mj.fromUid !== uid) break;
          j += 1;
        }
        const runKey = rows[i]!.key;
        for (let k = i; k < j; k += 1) foldOf.set(rows[k]!.key, { runKey, n: j - i, first: k === i });
        i = j;
      } else i += 1;
    }
  }

  const nodes: JSX.Element[] = [
    <Suspense key="mod-blocked-probe" fallback={null}><ModBlockedSetProbe onChange={setBlockedSet} /></Suspense>,
  ];
  rows.forEach((row, i) => {
    const { at, newDay, joinsPrev, isLast } = cells[i]!;
    if (newDay && at != null) {
      nodes.push(<div key={`day-${pmDayKey(at)}`} class="pm-day" role="separator"><span>{pmDayLabel(at, nowMs)}</span></div>);
    }
    const fold = foldOf.get(row.key);
    if (fold) {
      const open = unfoldedRuns.has(fold.runKey);
      if (fold.first) {
        nodes.push(
          <div key={`fold-${fold.runKey}`} class="mod-pm-fold-host">
            <Suspense fallback={null}>
              <ModCollapsedRow kind="pm" n={fold.n} expanded={open} onToggle={() => setUnfoldedRuns((prev) => { const next = new Set(prev); if (next.has(fold.runKey)) next.delete(fold.runKey); else next.add(fold.runKey); return next; })} />
            </Suspense>
          </div>,
        );
      }
      if (!open) return;
    }
    const message = row.message;
    if (message?.kind === 'system') {
      const text = pmSystemText(message.body || message.preview || '');
      nodes.push(<div key={row.key} class="pmg-system" role="note"><span data-no-translate>{text}</span></div>);
      return;
    }
    const item = row.item;
    const own = item ? true : message!.fromUid === myUid;
    const status = message?.status ?? 'active';
    const recalled = status === 'recalled';
    const edited = status === 'edited';
    const createdMs = at ?? 0;
    const seqRead = typeof message?.seq === 'number' ? othersReadSeq.filter((s) => s >= message!.seq!).length : -1;
    const readCount = own && message
      ? (seqRead >= 0 ? seqRead : othersReadAt.filter((t) => t >= createdMs).length)
      : 0;
    const within24h = !!message && !recalled && createdMs > 0 && (nowMs - createdMs) <= 24 * 60 * 60 * 1000;
    const isBusy = !!message && busyId === message.id;
    const canEdit = own && !!message && !recalled && readCount === 0 && !isBusy;
    const canRecall = own && !!message && !recalled && within24h && !isBusy;
    const menuable = canEdit || canRecall;
    // 站長 12-15：點別人的氣泡可檢舉發訊者（pmPeer，不附訊息內容）或封鎖。
    const peerMenuable = !own && !!message && !recalled && !!message.fromUid;
    const canReact = !!message && !recalled && !isBusy;
    const selected = (menuable || peerMenuable) && selectedKey === row.key;
    const reactOpen = canReact && reactKey === row.key;
    const reactionMap = message && !recalled ? effectiveReactions(scope, message.id, message.reactions, myUid) : {};
    const summary = summarizeReactions(reactionMap, myUid);
    const rendered = renderPmMessageBody(item ? item.body : recalled ? lt('訊息已撤回', '訊息已撤回') : message!.body);
    const sending = item?.state === 'sending';
    const failed = item?.state === 'failed';
    const sender = message && !own ? members.get(message.fromUid) : undefined;
    const senderName = sender?.name || message?.senderName || unknown;
    const senderAvatar = sender?.avatar || message?.senderAvatar || '';
    const showSender = !own && !joinsPrev;
    const senderRole = sender ? pmSpecialRole(sender.siteRole) : null;
    // 對方的氣泡依伺服器色號上色（backend-plan §8.1）；自己的維持藍綠漸層。
    const colorStyle = message && !own ? pmGroupColorStyle(pmGroupColorIndex(message.fromUid, info?.memberColors)) : undefined;

    const meta: string[] = [];
    if (sending) meta.push(lt('傳送中', '傳送中'));
    else if (!failed) {
      if (at != null && (isLast || edited || isBusy)) meta.push(pmClock(at));
      // 和 1:1 同一組字（取代「處理中」）。
      if (isBusy) meta.push(busyRecall ? lt('撤回中', '撤回中') : lt('編輯中', '編輯中'));
      if (edited) meta.push(lt('已編輯', '已編輯'));
      if (own && isLast && readCount > 0) meta.push(lt('已讀 {n}', '已讀 {n}', { n: readCount }));
    }

    const cls = [
      'pm-message', own ? 'is-own' : 'is-peer', 'is-group',
      joinsPrev ? 'is-joined' : '', isLast ? 'is-last' : '', recalled ? 'is-recalled' : '',
      sending ? 'is-sending' : '', failed ? 'is-failed' : '', item ? 'is-local' : '',
      isBusy ? 'is-pending' : '', selected ? 'is-selected' : '', reactOpen ? 'is-reacting' : '',
      summary.length > 0 ? 'has-reacts' : '',
    ].filter(Boolean).join(' ');

    nodes.push(
      <article key={row.key} class={cls} data-message-id={message?.id} style={colorStyle}>
        {showSender && (
          <span class="pmg-sender">
            <span class="pmg-sender-name" data-no-translate>{senderName}</span>
            <PmRoleTag role={senderRole} />
          </span>
        )}
        <div class="pmg-line">
          {!own && (
            <span class="pmg-av-slot">
              {showSender && <Avatar name={senderName} pictureUrl={senderAvatar || null} size="sm" decorative class="pmg-av" />}
            </span>
          )}
          <div class="pmg-col">
            <div class="pm-message-wrap">
              <Bubble interactive={menuable || peerMenuable} open={selected} onToggle={() => setSelectedKey(selected ? null : row.key)}>
                {rendered.nodes}
              </Bubble>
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
                    setReactKey(null);
                    void handleReact(message, picked);
                  }}
                />
              )}
            </div>
            {(meta.length > 0 || failed) && (
              <div class="pm-message-meta">
                {failed && item ? (
                  <>
                    <span class="pm-message-fail">
                      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="7" /><path d="M8 4.6v4.1M8 11.2v.2" /></svg>
                      {sendFailText(item)}
                    </span>
                    {item.error !== 'blocked' && item.error !== 'revise' && (
                      <button type="button" class="pm-message-retry" onClick={() => retryGroupMessage(item.localId)}>{lt('重試', '重試')}</button>
                    )}
                    <button type="button" class="pm-message-discard" onClick={() => discardGroupMessage(item.localId)}>{lt('刪除', '刪除')}</button>
                  </>
                ) : (
                  <span>
                    {(sending || isBusy) && <BusySpinner tone="current" class="busy-spinner--gap pm-meta-spin" />}
                    {meta.join(' · ')}
                  </span>
                )}
              </div>
            )}
            {selected && message && !own && (
              <Suspense fallback={null}>
                <ModPeerMessageActions
                  peer={{ uid: message.fromUid, name: senderName, photo: senderAvatar || null }}
                  onDone={() => setSelectedKey(null)}
                />
              </Suspense>
            )}
            {selected && message && own && (
              <PmBubbleMenu
                messageId={message.id}
                onEdit={() => {
                  setSelectedKey(null);
                  void handleEdit(message);
                }}
                onRecall={() => {
                  setSelectedKey(null);
                  void handleRecall(message);
                }}
              />
            )}
          </div>
        </div>
      </article>,
    );
  });

  const gone = info === null;
  const canSend = composeBody.trim().length > 0 && !gone && !!info;

  return createPortal(
    <div
      class="pm-dialog-overlay pmg-overlay"
      data-confirm-host=""
      ref={overlayRef}
      onClick={(event) => {
        if (event.target === event.currentTarget) closePmGroupDialog();
      }}
    >
      <section class="pm-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <header class="pm-dialog-header">
          <button type="button" class="pm-dialog-close" aria-label={lt('關閉', '關閉')} onClick={() => closePmGroupDialog()}>
            <svg class="pm-dialog-close-back" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>
            <svg class="pm-dialog-close-x" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg>
          </button>
          <span class="pmg-head-av" aria-hidden="true"><GroupIcon /></span>
          <span class="pm-dialog-title">
            <strong class="pm-dialog-peer-name" data-no-translate>{title}</strong>
            {memberCount > 0 && <span class="pm-dialog-sub">({memberCount})</span>}
          </span>
          <button
            type="button"
            class="pm-dialog-search-toggle"
            aria-label={lt('成員', '成員')}
            aria-expanded={sheet}
            disabled={!info}
            onClick={() => setSheet(true)}
          >
            <GroupIcon />
          </button>
        </header>

        <div
          class="pm-dialog-messages"
          ref={listRef}
          onClick={(event) => {
            if (selectedKey && !(event.target as Element | null)?.closest('.pm-message.is-selected')) setSelectedKey(null);
          }}
        >
          {nodes.length > 0 ? nodes : gone ? (
            <div class="pm-empty-dialog">{lt('你已不在這個群組', '你已不在這個群組')}</div>
          ) : loaded ? (
            <div class="pm-dialog-hello" aria-hidden="true">
              <span class="pm-dialog-hello-avatar pmg-hello"><GroupIcon /></span>
              <strong data-no-translate>{title}</strong>
            </div>
          ) : (
            <div class="pm-dialog-loading" role="status">
              <BusySpinner tone="current" />
              <span>{lt('訊息載入中...', '訊息載入中...')}</span>
            </div>
          )}
        </div>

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
              disabled={gone}
              placeholder={lt('輸入訊息', '輸入訊息')}
              aria-label={lt('輸入訊息', '輸入訊息')}
              value={composeBody}
              onInput={(event) => {
                setComposeBody(event.currentTarget.value);
                const el = event.currentTarget;
                el.style.height = 'auto';
                el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
              }}
            />
            {composeBody.length >= COUNT_SHOW_FROM && (
              <span class="pm-dialog-count" aria-live="polite">{composeBody.length}/{PM_MAX_BODY_LENGTH}</span>
            )}
          </div>
          <button
            type="submit"
            class="pm-dialog-send"
            aria-label={lt('送出', '送出')}
            disabled={!canSend}
            onPointerDown={(event) => event.preventDefault()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 19V5.5M6.2 11.2 12 5.4l5.8 5.8" /></svg>
          </button>
        </form>

        {sheet && info && <MembersSheet info={info} myUid={myUid} onClose={() => setSheet(false)} />}
      </section>
    </div>,
    document.body,
  );
}

export default PmGroupDialog;
