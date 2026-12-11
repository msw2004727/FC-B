// 1:1 私訊與群組聊天共用的零件：iOS 鍵盤保護、訊息分組、氣泡選單（編輯撤回）、笑臉表情鈕、表情角標、長按。
// 鍵盤保護整段是從 PmDialogOverlay 原樣搬來（照 A `_installPmDialogViewportGuard`），只把判斷範圍從 #pm-dialog-overlay 放寬到 .pm-dialog-overlay，
// 讓群組對話框也受保護。
import type { JSX, RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import { useLegacyT } from '@/i18n/i18n';

import { PM_REACTIONS, type PmReaction } from '../data/pm-chat-api';
import type { PmReactionSummary } from '../data/pm-reactions';
import { pmDayKey } from './pm-time';

const PM_KEYBOARD_MIN_VIEWPORT_HEIGHT = 320;
const PM_KEYBOARD_RESTORE_DELAY_MS = 320;
const PM_KEYBOARD_ACCESSORY_GAP_PX = 0;
const PM_KEYBOARD_MIN_KEYBOARD_RESERVE_PX = 260;
/** 同一人連續訊息間隔在這之內併成一組（只在組尾顯示時間）。 */
export const PM_GROUP_GAP_MS = 5 * 60_000;
const LONG_PRESS_MS = 420;

function isPmDialogTextControl(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement) || !el.closest('.pm-dialog-overlay')) return false;
  if (el.matches('.pm-dialog-input, .pm-dialog-search')) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName.toUpperCase());
}

function isIOSPmViewport(): boolean {
  const nav = window.navigator;
  const platform = String(nav.platform || '');
  const ua = String(nav.userAgent || '');
  if (/iP(ad|hone|od)/i.test(platform) || /iP(ad|hone|od)/i.test(ua)) return true;
  return platform === 'MacIntel' && Number(nav.maxTouchPoints || 0) > 1;
}

interface UsableViewportParams {
  layoutHeight: number;
  viewportHeight: number;
  viewportTop: number;
  keyboardOpen: boolean;
}

/** 照 A `_getPmDialogUsableViewportHeight`。 */
function getPmDialogUsableViewportHeight(params: UsableViewportParams): {
  height: number;
  reclaimed: number;
} {
  const minHeight = PM_KEYBOARD_MIN_VIEWPORT_HEIGHT;
  const safeLayoutHeight = Math.max(0, Number(params.layoutHeight || 0));
  const safeViewportHeight = Math.max(minHeight, Number(params.viewportHeight || minHeight));
  const safeViewportTop = Math.max(0, Number(params.viewportTop || 0));
  const maxUsableHeight = safeLayoutHeight
    ? Math.max(minHeight, safeLayoutHeight - safeViewportTop)
    : safeViewportHeight;

  if (!params.keyboardOpen || !isIOSPmViewport()) {
    return { height: Math.min(safeViewportHeight, maxUsableHeight), reclaimed: 0 };
  }

  const accessoryMax = Math.max(0, PM_KEYBOARD_ACCESSORY_GAP_PX);
  const keyboardReserve = Math.max(0, PM_KEYBOARD_MIN_KEYBOARD_RESERVE_PX);
  const keyboardDelta = Math.max(0, safeLayoutHeight - safeViewportHeight - safeViewportTop);
  const reclaimed = Math.min(accessoryMax, Math.max(0, keyboardDelta - keyboardReserve));
  const height = Math.min(safeViewportHeight + reclaimed, maxUsableHeight);
  return {
    height,
    reclaimed: Math.max(0, height - safeViewportHeight),
  };
}

/** 照 A `_installPmDialogViewportGuard`：iOS 鍵盤／visualViewport 保護。activeKey 改變（換人、換群組）時重裝。 */
export function usePmViewportGuard(
  overlayRef: RefObject<HTMLElement>,
  listRef: RefObject<HTMLElement>,
  activeKey: string | null,
): void {
  const pageScrollYRef = useRef(0);
  const viewportFrameRef = useRef(0);
  const fitFrameRef = useRef(0);
  // 非 iOS 鍵盤打開時，實測對話框底緣超出可見區的量（px），下次計算高度時扣掉（站長 12-11 安卓 Chrome 回報輸入框被候選字列蓋到）。
  const bottomFixRef = useRef(0);
  // 上次排版用的可見區（原始值）；量測時可見區已變（鍵盤動畫中）就不修，避免量到過渡狀態而過度縮短。
  const appliedViewportRef = useRef<{ height: number; top: number } | null>(null);
  const keyboardRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !activeKey) return undefined;

    let disposed = false;
    const vv = window.visualViewport || null;
    const root = document.documentElement;
    const minHeight = PM_KEYBOARD_MIN_VIEWPORT_HEIGHT;
    const restoreDelay = PM_KEYBOARD_RESTORE_DELAY_MS;
    pageScrollYRef.current = window.scrollY || root.scrollTop || 0;

    const scrollToBottomSoon = (): void => {
      requestAnimationFrame(() => {
        const list = listRef.current;
        if (list) list.scrollTop = list.scrollHeight;
      });
    };

    // 量對話框底緣是否超出可見區（visualViewport 底）；超出就加大修正量再排一次。只用在非 iOS：
    // iOS 刻意讓對話框多佔輸入配件列的高度（getPmDialogUsableViewportHeight 的 reclaimed），不能被這裡扣回去。
    const fitBottom = (): void => {
      fitFrameRef.current = 0;
      if (disposed || !vv || isIOSPmViewport()) return;
      if (!overlay.classList.contains('is-keyboard-open')) return;
      const dialog = overlay.querySelector('.pm-dialog');
      if (!(dialog instanceof HTMLElement)) return;
      const applied = appliedViewportRef.current;
      if (!applied || applied.height !== vv.height || applied.top !== vv.offsetTop) return;
      const visibleBottom = (vv.offsetTop || 0) + (vv.height || 0);
      const overflow = dialog.getBoundingClientRect().bottom - visibleBottom;
      // 超出就加、留白就減（不低於 0）；只在差距超過 1px 時重排，收斂後不再觸發。
      if (Math.abs(overflow) <= 1) return;
      const nextFix = Math.max(0, Math.min(160, bottomFixRef.current + Math.ceil(overflow)));
      if (nextFix === bottomFixRef.current) return;
      bottomFixRef.current = nextFix;
      schedule();
    };

    const update = (): void => {
      if (disposed || overlay.style.display === 'none') return;
      const layoutHeight = window.innerHeight || root.clientHeight || 0;
      const focused = isPmDialogTextControl(document.activeElement);
      const rawViewportHeight = Math.floor(vv?.height || layoutHeight || minHeight);
      const viewportTop = Math.max(0, Math.floor(vv?.offsetTop || 0));
      const resizedForKeyboard =
        !!vv && layoutHeight > 0 && layoutHeight - rawViewportHeight > 80;
      const keyboardOpen = !!focused && (resizedForKeyboard || window.innerWidth <= 560);
      // 鍵盤打開時不套 320 下限：可見區比 320 矮（小螢幕、橫向、注音鍵盤＋候選字列）時，下限會把輸入框推到鍵盤後面。
      const viewportHeight = keyboardOpen
        ? Math.max(120, rawViewportHeight)
        : Math.max(minHeight, rawViewportHeight);
      if (!keyboardOpen) bottomFixRef.current = 0;
      appliedViewportRef.current = vv ? { height: vv.height, top: vv.offsetTop } : null;
      const usable = getPmDialogUsableViewportHeight({
        layoutHeight,
        viewportHeight,
        viewportTop,
        keyboardOpen,
      });

      const fittedHeight = Math.max(120, Math.floor(usable.height) - (keyboardOpen ? bottomFixRef.current : 0));
      overlay.style.setProperty('--pm-vv-height', `${fittedHeight}px`);
      overlay.style.setProperty('--pm-vv-raw-height', `${viewportHeight}px`);
      overlay.style.setProperty('--pm-keyboard-reclaim', `${Math.floor(usable.reclaimed || 0)}px`);
      overlay.style.setProperty('--pm-vv-top', `${viewportTop}px`);
      overlay.classList.toggle('is-keyboard-open', keyboardOpen);
      if (keyboardOpen) {
        scrollToBottomSoon();
        if (fitFrameRef.current) cancelAnimationFrame(fitFrameRef.current);
        fitFrameRef.current = requestAnimationFrame(fitBottom);
      }
    };

    const schedule = (): void => {
      if (disposed) return;
      if (viewportFrameRef.current) cancelAnimationFrame(viewportFrameRef.current);
      viewportFrameRef.current = requestAnimationFrame(update);
    };

    const restore = (): void => {
      if (disposed) return;
      if (keyboardRestoreTimerRef.current) clearTimeout(keyboardRestoreTimerRef.current);
      keyboardRestoreTimerRef.current = setTimeout(() => {
        schedule();
        if (!isPmDialogTextControl(document.activeElement)) {
          overlay.classList.remove('is-keyboard-open');
          try {
            window.scrollTo(0, pageScrollYRef.current || 0);
          } catch {
            // 忽略瀏覽器限制。
          }
        }
      }, restoreDelay);
    };

    const onFocusIn = (event: FocusEvent): void => {
      const el = event.target instanceof Element ? event.target : null;
      if (isPmDialogTextControl(el)) {
        overlay.classList.add('is-keyboard-open');
        schedule();
      }
    };
    const onFocusOut = (event: FocusEvent): void => {
      const el = event.target instanceof Element ? event.target : null;
      if (isPmDialogTextControl(el)) restore();
    };

    overlay.addEventListener('focusin', onFocusIn);
    overlay.addEventListener('focusout', onFocusOut);
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', restore);
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    schedule();

    return () => {
      disposed = true;
      if (viewportFrameRef.current) cancelAnimationFrame(viewportFrameRef.current);
      viewportFrameRef.current = 0;
      if (fitFrameRef.current) cancelAnimationFrame(fitFrameRef.current);
      fitFrameRef.current = 0;
      bottomFixRef.current = 0;
      appliedViewportRef.current = null;
      if (keyboardRestoreTimerRef.current) clearTimeout(keyboardRestoreTimerRef.current);
      keyboardRestoreTimerRef.current = null;
      overlay.removeEventListener('focusin', onFocusIn);
      overlay.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', restore);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      overlay.classList.remove('is-keyboard-open');
      overlay.style.removeProperty('--pm-vv-height');
      overlay.style.removeProperty('--pm-vv-raw-height');
      overlay.style.removeProperty('--pm-keyboard-reclaim');
      overlay.style.removeProperty('--pm-vv-top');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);
}

export interface PmLayoutInput {
  /** 發言者：1:1 用 own／peer，群組用 uid；系統訊息用 'system'（不與前後併組）。 */
  sender: string;
  at: number | null;
}

export interface PmLayoutCell {
  at: number | null;
  newDay: boolean;
  joinsPrev: boolean;
  isLast: boolean;
}

/** 日期分隔與分組：同一人、同一天、間隔 5 分鐘內併成一組。 */
export function layoutPmRows(inputs: readonly PmLayoutInput[]): PmLayoutCell[] {
  let prevSender = '';
  let prevMs: number | null = null;
  let prevDay: number | null = null;
  const cells = inputs.map((input) => {
    const at = input.at ?? prevMs;
    const day = at == null ? prevDay : pmDayKey(at);
    const newDay = day != null && day !== prevDay;
    const joinsPrev = !newDay && input.sender !== 'system' && input.sender === prevSender
      && at != null && prevMs != null && Math.abs(at - prevMs) < PM_GROUP_GAP_MS;
    prevSender = input.sender;
    prevMs = at;
    prevDay = day;
    return { at, newDay, joinsPrev, isLast: true };
  });
  cells.forEach((cell, i) => {
    const next = cells[i + 1];
    cell.isLast = !next || !next.joinsPrev;
  });
  return cells;
}

/** 長按（觸控約 0.4 秒）開選單；長按後接著來的 click 吞掉，避免選單一開就被關。 */
export function useLongPress(onLongPress: () => void): {
  onPointerDown: (e: PointerEvent) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  consumeClick: () => boolean;
} {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const cancel = (): void => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancel, []);
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      fired.current = false;
      cancel();
      timer.current = setTimeout(() => {
        fired.current = true;
        onLongPress();
      }, LONG_PRESS_MS);
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    consumeClick: () => {
      const was = fired.current;
      fired.current = false;
      return was;
    },
  };
}

/** 氣泡選單（第三版）：只剩自己的、對方還沒讀的訊息的「編輯／撤回」；表情改由氣泡旁的笑臉鈕觸發。 */
export function PmBubbleMenu(props: {
  messageId: string;
  onEdit: () => void;
  onRecall: () => void;
}): JSX.Element {
  const lt = useLegacyT();
  return (
    <div class="pm-menu" role="menu">
      <div class="pm-message-actions">
        <button type="button" role="menuitem" data-pm-action="edit" data-message-id={props.messageId} onClick={props.onEdit}>
          {lt('編輯', '編輯')}
        </button>
        <button type="button" role="menuitem" data-pm-action="recall" data-message-id={props.messageId} onClick={props.onRecall}>
          {lt('撤回', '撤回')}
        </button>
      </div>
    </div>
  );
}

/**
 * 氣泡旁的笑臉鈕（站長 12-11 第三版）：自己的在氣泡左側、對方的在右側，貼齊氣泡底部。
 * 點了在氣泡上方展開四個表情（靠外側對齊，不會超出畫面；第一則訊息改往下展開，免得被列表頂端切掉）；選完或點外面收合。
 * 視覺 18px、點擊範圍 32px；已按過的表情在列裡標成選中，再按同一個＝取消。
 */
export function PmReactButton(props: {
  open: boolean;
  mine: PmReaction | null;
  below?: boolean;
  onToggle: () => void;
  onPick: (reaction: PmReaction) => void;
}): JSX.Element {
  const lt = useLegacyT();
  return (
    <>
      <button
        type="button"
        class={`pm-react-face${props.open ? ' is-open' : ''}${props.mine ? ' is-reacted' : ''}`}
        aria-label={lt('表情回應', '表情回應')}
        aria-haspopup="menu"
        aria-expanded={props.open}
        onClick={(event) => {
          event.stopPropagation();
          props.onToggle();
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="8.6" />
          <path d="M8.7 14c.8 1.2 1.9 1.8 3.3 1.8s2.5-.6 3.3-1.8" />
          <path d="M9.4 9.7v.6M14.6 9.7v.6" />
        </svg>
      </button>
      {props.open && (
        <span class={`pm-react-tray${props.below ? ' is-below' : ''}`} role="menu" aria-label={lt('表情回應', '表情回應')}>
          {PM_REACTIONS.map((r) => (
            <button
              key={r.key}
              type="button"
              role="menuitemradio"
              aria-checked={props.mine === r.key}
              aria-label={lt(r.label, r.label)}
              class={`pm-menu-react${props.mine === r.key ? ' is-on' : ''}`}
              data-reaction={r.key}
              onClick={(event) => {
                event.stopPropagation();
                props.onPick(r.key);
              }}
            >
              <span aria-hidden="true">{r.emoji}</span>
            </button>
          ))}
        </span>
      )}
    </>
  );
}

/** 點外面或按 Esc 收合笑臉列。 */
export function useDismissReactTray(openKey: string | null, close: () => void): void {
  useEffect(() => {
    if (!openKey) return undefined;
    const onDown = (event: PointerEvent): void => {
      if (!(event.target as Element | null)?.closest?.('.pm-react-face, .pm-react-tray')) close();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);
}

/** 氣泡角落的表情與人數（最多列三種，總數 ≥2 才寫數字）。 */
export function PmReactionChips({ summary }: { summary: PmReactionSummary[] }): JSX.Element | null {
  const lt = useLegacyT();
  if (summary.length === 0) return null;
  const total = summary.reduce((n, s) => n + s.count, 0);
  const mine = summary.some((s) => s.mine);
  const label = summary.map((s) => `${s.emoji} ${s.count}`).join('、');
  return (
    <span class={`pm-reacts${mine ? ' is-mine' : ''}`} role="img" aria-label={`${lt('表情回應', '表情回應')} ${label}`}>
      {summary.slice(0, 3).map((s) => (
        <span key={s.key} class="pm-reacts-emoji">{s.emoji}</span>
      ))}
      {total > 1 && <span class="pm-reacts-n">{total}</span>}
    </span>
  );
}
