// 運動喜好九宮格左右滑換頁（站長 12-01）：跟手、不循環，兩端（含只有一頁）是橡皮筋，放開回彈；
// 「換一批」按鈕仍照舊可繞回第一頁。
// 輪播式（站長 12-01 實測後要求，取代「上一頁滑出後下一頁才滑入」）：外框裡的軌道放目前頁，左右各掛相鄰頁，
// 拖動時整條軌道跟手、兩頁並排；放開後一起滑到定位，同一格內換頁碼並歸零位移。
// 上下捲動交給瀏覽器：外框 CSS touch-action: pan-y，加上這裡只在水平位移明顯大於垂直時才接手。
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

const LOCK_PX = 8; // 位移超過才判斷方向
const H_OVER_V = 1.3; // 水平要大於垂直的倍數才算左右滑
const TAP_SLOP_PX = 10; // 左右滑超過就取消這次點擊（不選格子）
const SWITCH_RATIO = 0.22; // 位移超過寬度的比例就換頁
const FLICK_V = 0.35; // px/ms：快速甩動也換頁
const FLICK_MIN_PX = 24;
const STALE_MS = 100; // 放開前停住超過這段時間，不算甩動
const SUPPRESS_MS = 400; // 左右滑放開後這段時間內的點擊不算（手機滑過頭通常根本不送 click，用時間窗避免旗標殘留）
const SLIDE_MS = 320; // 換頁滑到定位（剩下的距離越短越快，最少 160ms）；與回彈同一曲線
const BACK_MS = 320;
/** 相鄰頁與目前頁的間距，要與 sport-prefs.css 的 .spf-peek 一致 */
export const PANEL_GAP = 16;

/** 橡皮筋：位移越大阻力越大，最多趨近寬度（iOS 捲動邊界同一公式） */
export function rubberBand(d: number, width: number): number {
  const w = width > 0 ? width : 1;
  return Math.sign(d) * (1 - 1 / ((Math.abs(d) * 0.55) / w + 1)) * w;
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface Drag {
  id: number;
  mode: 'idle' | 'pending' | 'h' | 'v';
  x0: number;
  y0: number;
  lastX: number;
  lastT: number;
  vx: number;
  w: number;
}

export interface PageSwipe {
  ref: { current: HTMLDivElement | null };
  props: Pick<
    JSX.HTMLAttributes<HTMLDivElement>,
    'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onClickCapture' | 'onKeyDown'
  >;
  /** 換頁動畫進行中或手指正在左右拖（期間按鈕換頁先忽略，避免動畫結束時蓋掉） */
  busy: () => boolean;
  /** 往前滑到 to 頁（按鈕用；繞回時呼叫端要先把 to 頁掛在下一頁的位置） */
  slide: (to: number) => void;
}

export function usePageSwipe(page: number, pages: number, onPage: (next: number) => void): PageSwipe {
  const ref = useRef<HTMLDivElement | null>(null);
  const drag = useRef<Drag>({ id: -1, mode: 'idle', x0: 0, y0: 0, lastX: 0, lastT: 0, vx: 0, w: 0 });
  const busyRef = useRef(false);
  const suppressUntil = useRef(0);
  /** 回彈動畫的收尾；再次拖曳或換頁時先取消，免得保底計時在新動作中途清掉樣式 */
  const settling = useRef<(() => void) | null>(null);
  const live = useRef({ page, pages, onPage });
  live.current = { page, pages, onPage };
  const cleanups = useRef(new Set<() => void>());

  useEffect(() => {
    const set = cleanups.current;
    return () => {
      for (const c of set) c();
      set.clear();
    };
  }, []);

  const paint = (el: HTMLElement, x: number, ms: number, ease: string): void => {
    el.style.transition = ms > 0 ? `transform ${ms}ms ${ease}` : 'none';
    el.style.transform = `translate3d(${x}px,0,0)`;
  };
  const clear = (el: HTMLElement): void => {
    el.style.transition = '';
    el.style.transform = '';
  };
  // transitionend 不一定會來（被打斷、背景分頁），另設保底計時
  const after = (el: HTMLElement, ms: number, cb: () => void): (() => void) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      el.removeEventListener('transitionend', onEnd);
      clearTimeout(timer);
      cleanups.current.delete(cancel);
      cb();
    };
    const onEnd = (e: TransitionEvent): void => {
      if (e.target === el && e.propertyName === 'transform') finish();
    };
    const cancel = (): void => {
      done = true;
      el.removeEventListener('transitionend', onEnd);
      clearTimeout(timer);
    };
    el.addEventListener('transitionend', onEnd);
    const timer = setTimeout(finish, ms + 80);
    cleanups.current.add(cancel);
    return () => {
      cancel();
      cleanups.current.delete(cancel);
    };
  };
  const nextFrame = (cb: () => void): void => {
    const id = requestAnimationFrame(() => {
      cleanups.current.delete(cancel);
      cb();
    });
    const cancel = (): void => cancelAnimationFrame(id);
    cleanups.current.add(cancel);
  };

  const target = (): HTMLElement | null => (ref.current?.firstElementChild as HTMLElement | null) ?? null;
  /** 目前頁的格子（排除相鄰頁：相鄰頁掛 inert，不支援 inert 的舊 WebView 也會有這個屬性） */
  const liveButtons = (): HTMLElement[] =>
    Array.from(target()?.querySelectorAll<HTMLElement>('button') ?? []).filter((b) => !b.closest('[inert]'));
  /** 焦點在目前頁第幾格（不在就 null） */
  const focusIndex = (): number | null => {
    const i = liveButtons().indexOf(document.activeElement as HTMLElement);
    return i >= 0 ? i : null;
  };

  const stopSettle = (): void => {
    settling.current?.();
    settling.current = null;
  };

  const settleBack = (el: HTMLElement): void => {
    stopSettle();
    if (reducedMotion()) {
      clear(el);
      return;
    }
    paint(el, 0, BACK_MS, 'cubic-bezier(.2,.9,.3,1)');
    settling.current = after(el, BACK_MS, () => {
      settling.current = null;
      clear(el);
    });
  };

  /** dir：+1 往下一頁方向、-1 往上一頁方向；to：滑完後的頁碼。焦點原本在格子上（鍵盤、或滑鼠點過再拖）就放回新頁同位置的格子 */
  const go = (el: HTMLElement, dir: 1 | -1, to: number): void => {
    stopSettle();
    const refocus = focusIndex();
    const focusAt = (): void => {
      if (refocus == null) return;
      const btns = liveButtons();
      btns[Math.min(refocus, btns.length - 1)]?.focus();
    };
    if (reducedMotion()) {
      clear(el);
      live.current.onPage(to);
      nextFrame(focusAt);
      return;
    }
    busyRef.current = true;
    const step = el.offsetWidth + PANEL_GAP;
    const from = Number(/translate3d\((-?[\d.e-]+)px/.exec(el.style.transform)?.[1] ?? 0);
    const left = Math.abs(-dir * step - from) / (step || 1);
    const ms = Math.round(Math.max(160, Math.min(SLIDE_MS, left * SLIDE_MS)));
    const land = (): void => {
      // 相鄰頁已停在目前頁的位置：歸零位移並換頁碼，Preact 在微任務重繪、畫面不會閃
      clear(el);
      live.current.onPage(to);
      busyRef.current = false;
      nextFrame(focusAt);
    };
    // 已經拖到底（位移不會再變、不會有 transitionend）：直接收尾，不等保底計時
    if (left < 0.01) {
      land();
      return;
    }
    paint(el, -dir * step, ms, 'cubic-bezier(.2,.9,.3,1)');
    after(el, ms, land);
  };

  const atEdge = (dx: number): boolean =>
    (dx > 0 && live.current.page <= 0) || (dx < 0 && live.current.page >= live.current.pages - 1);

  const props: PageSwipe['props'] = {
    onPointerDown: (e) => {
      // 第二根手指（非主要指標）不能打斷正在拖的第一根
      if (!e.isPrimary) return;
      suppressUntil.current = 0;
      const d = drag.current;
      d.mode = 'idle';
      if (busyRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
      stopSettle();
      d.id = e.pointerId;
      d.mode = 'pending';
      d.x0 = e.clientX;
      d.y0 = e.clientY;
      d.lastX = e.clientX;
      d.lastT = e.timeStamp;
      d.vx = 0;
      d.w = target()?.offsetWidth ?? 0;
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (e.pointerId !== d.id || (d.mode !== 'pending' && d.mode !== 'h')) return;
      const el = target();
      if (!el) return;
      const dx = e.clientX - d.x0;
      const dy = e.clientY - d.y0;
      if (d.mode === 'pending') {
        const ax = Math.abs(dx);
        const ay = Math.abs(dy);
        if (ax < LOCK_PX && ay < LOCK_PX) return;
        if (ax < LOCK_PX || ax <= ay * H_OVER_V) {
          // 上下捲動或斜向：整段手勢都不接手
          if (ay >= LOCK_PX) d.mode = 'v';
          return;
        }
        d.mode = 'h';
        try {
          ref.current?.setPointerCapture(e.pointerId);
        } catch {
          /* 舊 WebView 不支援時照樣跟手，只是指標離開外框後收不到移動 */
        }
      }
      if (e.pointerType === 'mouse' && e.cancelable) e.preventDefault();
      const dt = e.timeStamp - d.lastT;
      if (dt > 0) {
        d.vx = 0.8 * ((e.clientX - d.lastX) / dt) + 0.2 * d.vx;
        d.lastX = e.clientX;
        d.lastT = e.timeStamp;
      }
      const w = d.w || 1;
      const step = w + PANEL_GAP;
      const x = atEdge(dx) ? rubberBand(dx, w) : Math.max(-step, Math.min(step, dx));
      paint(el, x, 0, '');
    },
    onPointerUp: (e) => {
      const d = drag.current;
      if (e.pointerId !== d.id) return;
      const mode = d.mode;
      d.mode = 'idle';
      if (mode !== 'h') return;
      const dx = e.clientX - d.x0;
      if (Math.abs(dx) > TAP_SLOP_PX) suppressUntil.current = performance.now() + SUPPRESS_MS;
      try {
        ref.current?.releasePointerCapture(e.pointerId);
      } catch {
        /* 已釋放 */
      }
      const el = target();
      if (!el) return;
      const vx = e.timeStamp - d.lastT > STALE_MS ? 0 : d.vx;
      const far = Math.abs(dx) >= Math.max(d.w * SWITCH_RATIO, FLICK_MIN_PX);
      const flick = Math.abs(dx) >= FLICK_MIN_PX && Math.abs(vx) >= FLICK_V && Math.sign(vx) === Math.sign(dx);
      if (dx !== 0 && !atEdge(dx) && (far || flick)) {
        const dir = dx < 0 ? 1 : -1;
        go(el, dir, live.current.page + dir);
      }
      else settleBack(el);
    },
    onPointerCancel: (e) => {
      const d = drag.current;
      if (e.pointerId !== d.id) return;
      const mode = d.mode;
      d.mode = 'idle';
      const el = target();
      if (mode !== 'h') return;
      suppressUntil.current = performance.now() + SUPPRESS_MS;
      if (el) settleBack(el);
    },
    onClickCapture: (e) => {
      if (performance.now() >= suppressUntil.current) return;
      suppressUntil.current = 0;
      e.preventDefault();
      e.stopPropagation();
    },
    onKeyDown: (e) => {
      suppressUntil.current = 0;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const { page: p, pages: n } = live.current;
      const el = target();
      // 不循環：第一頁按左、最後一頁按右不動
      if (busyRef.current || !el || p + dir < 0 || p + dir > n - 1) return;
      if (focusIndex() == null) liveButtons()[0]?.focus();
      go(el, dir, p + dir);
    },
  };

  const slide = (to: number): void => {
    // 手指正在拖（另一指點按鈕）時先忽略，免得兩邊搶著動
    if (busyRef.current || drag.current.mode === 'h') return;
    busyRef.current = true;
    // 等呼叫端把目標頁掛上（繞回時）再量寬度開滑
    nextFrame(() => {
      const el = target();
      busyRef.current = false;
      if (el) go(el, 1, to);
      else live.current.onPage(to);
    });
  };

  // 拖曳中也算忙：按鈕在呼叫端先擋下，不會先掛上繞回頁才被 slide 拒絕
  return { ref, props, busy: () => busyRef.current || drag.current.mode === 'h', slide };
}
