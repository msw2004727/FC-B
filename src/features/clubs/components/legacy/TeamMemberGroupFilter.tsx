// 成員頁小組篩選（站長 12-06 第六輪，取代原生 select：外觀不搭）：膠囊觸發鈕「小組名 人數 ▾」，點開是卡片風格的選單，
// 每個選項附人數、目前選中有勾。點外面、Esc、返回鍵或選好後收起。
// fix2（顧問 §3.1342，取代「選單不掛到 body」）：人少組多時選單往下伸出會被底部導覽蓋住、被頁面外殼（overflow-x:hidden）裁掉，
// 改掛到 body 的 .legacy-ui 層、fixed 定位：下方到底部導覽的空間不夠就往上開，上下都不夠就縮到可用高度（至少約 3 項）在選單內捲動。
// 樣式仍是同一份 legacy CSS（外層 .legacy-ui），顏色變數從成員面板抄到外層，深淺色不變。
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';

/** 選單用到的成員面板顏色變數（定義在 .td-member-management-panel，掛到 body 後要帶過去）。 */
const PANEL_VARS = ['--td-mm-surface', '--td-mm-line', '--td-mm-ink', '--td-mm-ink-3', '--td-mm-hover', '--td-mm-accent-bg', '--td-mm-accent-ink'] as const;
const GAP = 6; // 觸發鈕與選單的距離（同原本 top: calc(100% + 6px)）
const EDGE = 8; // 選單與頂部列／底部導覽／視窗邊緣至少留的空隙
const MAX_H = 320; // 原本 max-height: min(320px, 60vh)
const MIN_H = 138; // 約 3 個選項（40px＋間距）加上下內距
// 偏好往下（顧問 §3.1343）：下方放得下約 5 項就往下開、其餘在選單內捲動；往上開會蓋住人數與上方按鈕。
// 5 × 42（40px 選項＋2px 間距）− 2 ＋ 14（上下內距與框線）＝ 222。
const PREFER_DOWN_H = 222;
const MENU_MIN_W = 220; // 同 CSS .td-gf-menu min-width

export type GroupFilterPlacement = { up: boolean; top: number; left: number; maxWidth: number; maxHeight: number };

/** 依觸發鈕位置算選單擺法（純函式，方便測試）。below／above 是觸發鈕下緣到底部界線、上緣到頂部界線的空間。 */
export function placeGroupFilterMenu(
  trigger: { top: number; bottom: number; left: number },
  natural: number,
  limits: { top: number; bottom: number; viewportW: number; viewportH: number; rowW: number },
): GroupFilterPlacement {
  const want = Math.min(natural, MAX_H, Math.round(limits.viewportH * 0.6));
  const below = limits.bottom - EDGE - (trigger.bottom + GAP);
  const above = trigger.top - GAP - (limits.top + EDGE);
  const up = want > below && below < PREFER_DOWN_H && above > below;
  const room = up ? above : below;
  const maxHeight = Math.max(Math.min(want, room), Math.min(want, MIN_H));
  const top = up ? trigger.top - GAP - maxHeight : trigger.bottom + GAP;
  // 站長 12-08 排序鈕在右邊：選單最小寬 220px，從觸發鈕左緣往右放會超出視窗時往左挪，右邊至少留 15px。
  const left = Math.max(Math.min(15, trigger.left), Math.min(trigger.left, limits.viewportW - 15 - MENU_MIN_W));
  const maxWidth = Math.max(0, Math.min(limits.rowW - 30, limits.viewportW - left - 15));
  return { up, top, left, maxWidth, maxHeight };
}

function barEdge(selector: string, edge: 'top' | 'bottom'): number | null {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.height > 0 ? r[edge] : null;
}

export interface GroupFilterOption {
  value: string;
  name: string;
  /** 人數；排序選單不給（不畫人數）。 */
  count?: number;
}

export interface TeamMemberGroupFilterProps {
  /** 給報讀用的名稱（例：依小組篩選）。 */
  label: string;
  value: string;
  options: readonly GroupFilterOption[];
  onChange: (value: string) => void;
  /** 觸發鈕圖示：篩選（漏斗，預設）或排序（上下箭頭）。站長 12-08 排序選單共用同一個元件。 */
  icon?: 'filter' | 'sort';
  /** 非預設值時觸發鈕加強調色（讓人看出條件生效中）。 */
  active?: boolean;
}

export function TeamMemberGroupFilter({ label, value, options, onChange, icon = 'filter', active = false }: TeamMemberGroupFilterProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [layer, setLayer] = useState<{ place: GroupFilterPlacement; vars: Record<string, string> } | null>(null);
  const current = options.find((o) => o.value === value) ?? options[0];

  // 用 layout effect：一打開就掛上點外面／Esc 的監聽，不留空窗。
  useLayoutEffect(() => {
    if (!open) return undefined;
    const release = pushOverlay(() => {
      setOpen(false);
      return true;
    });
    // 點選單外面只收起選單，這一下不再觸發底下的東西（例如開到成員卡）。
    const swallowClick = (event: Event) => {
      event.stopPropagation();
      event.preventDefault();
    };
    const onPointer = (event: Event) => {
      const target = event.target as Node;
      if (!rootRef.current || rootRef.current.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
      document.addEventListener('click', swallowClick, { capture: true, once: true });
      window.setTimeout(() => document.removeEventListener('click', swallowClick, true), 600);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    // 頁面捲動、視窗縮放或旋轉就收起（同原生下拉）：選單是 fixed，不跟著觸發鈕走；收起比逐格重新定位穩、也不必每格量版面。
    // 選單自己內部捲動不算。
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      release();
    };
  }, [open]);

  // 打開時量位置：先以 visibility:hidden 掛上量自然高度，再定位顯示。
  useLayoutEffect(() => {
    if (!open) {
      setLayer(null);
      return;
    }
    const trigger = triggerRef.current;
    if (!trigger) return;
    const panel = trigger.closest<HTMLElement>('.td-member-management-panel') ?? trigger;
    const cs = getComputedStyle(panel);
    const vars: Record<string, string> = {};
    for (const name of PANEL_VARS) {
      const v = cs.getPropertyValue(name).trim();
      if (v) vars[name] = v;
    }
    const t = trigger.getBoundingClientRect();
    // 成員頁工具列（站長 12-08）：左右內距在外層 .td-mc-tools，量它才是原本的列寬（Opus 審 P3-2）。
    const row = rootRef.current?.closest<HTMLElement>('.td-mc-tools') ?? rootRef.current?.parentElement;
    const place = placeGroupFilterMenu(t, menuNatural(), {
      top: barEdge('#top-bar', 'bottom') ?? 0,
      bottom: barEdge('#bottom-tabs', 'top') ?? window.innerHeight,
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      rowW: row ? row.clientWidth : window.innerWidth,
    });
    setLayer({ place, vars });
  }, [open]);

  // 自然高度＝選項數 × 42（40px＋2px 間距）＋上下內距與框線；不先畫出來再量，避免閃一下。
  const menuNatural = () => options.length * 42 - 2 + 14;

  // 定位好之後才把焦點移到目前選中的項目（preventScroll：不要讓頁面捲動而把選單關掉），方向鍵可上下移動。
  useLayoutEffect(() => {
    if (!layer) return;
    menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
  }, [layer]);

  const close = (focusTrigger: boolean) => {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  };

  const onMenuKey = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('.td-gf-opt') ?? []);
    const idx = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? Math.min(items.length - 1, idx + 1) : Math.max(0, idx - 1);
    items[next]?.focus();
  };

  return (
    <div
      class={`td-gf${open ? ' is-open' : ''}${active ? ' is-active' : ''}`}
      ref={rootRef}
      onKeyDown={(event) => {
        // 剛點開、選單的監聽還沒掛上時按 Esc 也要收起。
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        class="td-gf-trigger"
        aria-label={`${label} ${current?.name ?? ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <svg class="td-gf-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          {icon === 'sort'
            ? <path d="M7 4v16m0 0-3.5-3.5M7 20l3.5-3.5M17 20V4m0 0-3.5 3.5M17 4l3.5 3.5"></path>
            : <path d="M3 5h18l-7 8.2V19l-4 2v-7.8L3 5Z"></path>}
        </svg>
        <span class="td-gf-name">{current?.name}</span>
        {current?.count !== undefined && <span class="td-gf-count">{current.count}</span>}
        <svg class="td-gf-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="m6 9 6 6 6-6"></path>
        </svg>
      </button>
      {open && layer && createPortal(
        <div class="legacy-ui legacy-chrome td-gf-layer" style={layer.vars}>
        <div
          id={menuId}
          class={`td-gf-menu${layer.place.up ? ' is-up' : ''}`}
          role="menu"
          aria-label={label}
          ref={menuRef}
          onKeyDown={(event) => {
            // 選單掛在 body，不會冒泡到外層 onKeyDown：Esc 在這裡也收。
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              close(true);
              return;
            }
            onMenuKey(event);
          }}
          style={{
            top: `${layer.place.top}px`,
            left: `${layer.place.left}px`,
            maxWidth: `${layer.place.maxWidth}px`,
            maxHeight: `${layer.place.maxHeight}px`,
          }}
        >
          {options.map((o) => {
            const selected = o.value === current?.value;
            return (
              <button
                key={o.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                class={`td-gf-opt${selected ? ' is-selected' : ''}`}
                onClick={() => {
                  onChange(o.value);
                  close(true);
                }}
              >
                <span class="td-gf-opt-name">{o.name}</span>
                {o.count !== undefined && <span class="td-gf-opt-count">{o.count}</span>}
                <svg class="td-gf-check" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="m5 12.5 4.5 4.5L19 7.5"></path>
                </svg>
              </button>
            );
          })}
        </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
