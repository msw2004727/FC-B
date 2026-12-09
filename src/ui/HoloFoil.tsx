// 球員卡閃卡特效（站長 2026-12-09）：在卡片上方疊三層 pointer-events:none 的特效圖層（彩虹雷射、閃粉、高光），
// 樣式在 src/ui/holo-foil.css。只動 CSS 變數，不改卡片內容與排版。目前用在俱樂部成員放大卡、個人頁球員卡，以及俱樂部成員名單卡（名單只放 HoloLayers、不掛 useHoloPointer，固定靜態光澤）。
// 滑鼠：移動時跟著指標；手機：手指在卡片上拖曳時跟著手指（不用陀螺儀，iOS 要另外要權限）。
// 不動時慢慢回到預設角度（左上）的靜態光澤；設了「減少動態效果」就不掛事件，只留靜態光澤。
import type { JSX, RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import './holo-foil.css';

/** 靜態光澤的預設光源位置（卡片寬高的百分比）。holo-foil.css 的預設值要跟這裡一致。 */
export const HOLO_REST_X = 28;
export const HOLO_REST_Y = 18;
const REST_X = HOLO_REST_X;
const REST_Y = HOLO_REST_Y;

/** 放在 .holo-host 元素的最後面（要蓋在卡片內容上方）。 */
export function HoloLayers(): JSX.Element {
  return (
    <>
      <span class="holo-foil" aria-hidden="true"></span>
      <span class="holo-glitter" aria-hidden="true"></span>
      <span class="holo-glare" aria-hidden="true"></span>
    </>
  );
}

export interface HoloPointerOptions {
  /** true：監聽 ref 元素的父層（例如放大卡要連同下方賽事數據區一起感應）。 */
  parentZone?: boolean;
  /** 指標跟隨時額外加在水平光源位置上的位移（百分比）。 */
  tiltX?: (host: HTMLElement) => number;
  /**
   * 翻轉卡：observe 的元素變化時，直接給這張卡的光源位置（x、y 百分比）與強度 a（0～1）。
   * 由卡片自己依旋轉角度與轉速決定光怎麼掃（個人頁球員卡：沿對角線、方向跟著轉向）。
   */
  sweep?: (host: HTMLElement) => { x: number; y: number; a: number };
  /**
   * 翻轉卡：回傳轉卡程式每格寫入 style 的元素。特效用 MutationObserver 跟著它的 style 變化同步更新光源，
   * 不另外排 requestAnimationFrame（不跟轉卡搶影格，也不用另外猜什麼時候在轉）。
   */
  observe?: () => HTMLElement | null;
  /** false：不跟滑鼠和手指，光只跟著 observe 的轉動走（個人頁球員卡：站長 12-09「卡片沒轉時反光不要掃過」）。 */
  followPointer?: boolean;
}

interface HostState { el: HTMLElement; x: number; y: number; a: number }

const clamp = (v: number): number => Math.min(120, Math.max(-20, v));

/**
 * 監聽感應區的指標與觸控，用 requestAnimationFrame 節流，把光源位置寫成區內每個 .holo-host 的
 * --mx、--my（百分比，可略超出卡片 -20～120）、--px、--py（約 -1～1，超出時到 ±1.4）、--act（0～1，互動中的強度）。
 * 同一個指標對每張卡各自換算，光線會連續掃過相鄰的卡。每格先讀完所有位置再一次寫入，避免讀寫交錯造成重排。
 */
export function useHoloPointer(ref: RefObject<HTMLElement>, options: HoloPointerOptions = {}): void {
  const opts = useRef(options);
  opts.current = options;
  const parentZone = options.parentZone === true;
  const followPointer = options.followPointer !== false;
  useEffect(() => {
    const zone = parentZone ? ref.current?.parentElement : ref.current;
    if (!zone || typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let point: { x: number; y: number } | null = null;
    /** 翻轉卡（有 observe）被按著拖曳轉卡：不跟指標，光只跟著轉動角度走。沒有 observe 的卡按住也照常跟指標。 */
    let pressed = false;
    let frame = 0;
    let states: HostState[] = [];
    const syncStates = (): void => {
      const els = Array.from(zone.querySelectorAll<HTMLElement>('.holo-host'));
      states = els.map((el) => states.find((s) => s.el === el) ?? { el, x: REST_X, y: REST_Y, a: 0 });
    };
    const write = (s: HostState): void => {
      const st = s.el.style;
      st.setProperty('--mx', `${s.x.toFixed(2)}%`);
      st.setProperty('--my', `${s.y.toFixed(2)}%`);
      st.setProperty('--px', ((s.x - 50) / 50).toFixed(3));
      st.setProperty('--py', ((s.y - 50) / 50).toFixed(3));
      st.setProperty('--act', s.a.toFixed(3));
    };
    const tick = (): void => {
      frame = 0;
      const { tiltX } = opts.current;
      syncStates();
      const p = point;
      const rects = p ? states.map((s) => s.el.getBoundingClientRect()) : null;
      const k = p ? 0.22 : 0.08;
      const ta = p ? 1 : 0;
      let moving = false;
      states.forEach((s, i) => {
        const r = rects?.[i];
        const tilt = tiltX ? tiltX(s.el) : 0;
        const tx = clamp((p && r && r.width > 0 ? ((p.x - r.left) / r.width) * 100 : REST_X) + tilt);
        const ty = p && r && r.height > 0 ? clamp(((p.y - r.top) / r.height) * 100) : REST_Y;
        s.x += (tx - s.x) * k;
        s.y += (ty - s.y) * k;
        s.a += (ta - s.a) * k;
        if (Math.abs(tx - s.x) > 0.1 || Math.abs(ty - s.y) > 0.1 || Math.abs(ta - s.a) > 0.005) moving = true;
        else { s.x = tx; s.y = ty; s.a = ta; }
        write(s);
      });
      if (moving) frame = requestAnimationFrame(tick);
    };
    const schedule = (): void => { if (!frame) frame = requestAnimationFrame(tick); };
    // 轉卡每格寫完角度後同步跟上（不排 rAF）：光源＝預設位置＋角度位移；強度跟著位移大小，停下時平順回到靜態光澤。
    const target = opts.current.observe?.() ?? null;
    const observer = target && typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
        if (point && !pressed) return;
        const { tiltX, sweep } = opts.current;
        syncStates();
        states.forEach((s) => {
          if (sweep) {
            const v = sweep(s.el);
            s.x = clamp(v.x);
            s.y = clamp(v.y);
            s.a = Math.min(1, Math.max(0, v.a));
          } else {
            const tilt = tiltX ? tiltX(s.el) : 0;
            s.x = clamp(REST_X + tilt);
            s.y = REST_Y;
            s.a = Math.min(1, Math.abs(tilt) / 25);
          }
          write(s);
        });
      })
      : null;
    observer?.observe(target as HTMLElement, { attributes: true, attributeFilter: ['style', 'class'] });
    const onPointerDown = (): void => { pressed = true; };
    const onPointerUp = (): void => { pressed = false; };
    const onPointerMove = (e: PointerEvent): void => {
      if (e.pointerType === 'touch' || (pressed && target)) return;
      point = { x: e.clientX, y: e.clientY };
      schedule();
    };
    const onPointerLeave = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') return;
      point = null;
      schedule();
    };
    const onTouch = (e: TouchEvent): void => {
      if (target) return; // 翻轉卡：手指拖曳是在轉卡，光跟著角度（MutationObserver）走
      const t = e.touches[0];
      if (!t) return;
      point = { x: t.clientX, y: t.clientY };
      schedule();
    };
    const onTouchEnd = (e: TouchEvent): void => {
      if (e.touches.length > 0) return;
      point = null;
      schedule();
    };
    if (!followPointer) {
      return () => {
        observer?.disconnect();
        if (frame) cancelAnimationFrame(frame);
      };
    }
    const passive = { passive: true } as const;
    zone.addEventListener('pointermove', onPointerMove);
    zone.addEventListener('pointerleave', onPointerLeave);
    zone.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    zone.addEventListener('touchstart', onTouch, passive);
    zone.addEventListener('touchmove', onTouch, passive);
    zone.addEventListener('touchend', onTouchEnd);
    zone.addEventListener('touchcancel', onTouchEnd);
    return () => {
      zone.removeEventListener('pointermove', onPointerMove);
      zone.removeEventListener('pointerleave', onPointerLeave);
      zone.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      observer?.disconnect();
      zone.removeEventListener('touchstart', onTouch);
      zone.removeEventListener('touchmove', onTouch);
      zone.removeEventListener('touchend', onTouchEnd);
      zone.removeEventListener('touchcancel', onTouchEnd);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ref, parentZone, followPointer]);
}
