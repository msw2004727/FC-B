// 成員頁小組篩選（站長 12-06 第六輪，取代原生 select：外觀不搭）：膠囊觸發鈕「小組名 人數 ▾」，點開是卡片風格的選單，
// 每個選項附人數、目前選中有勾。點外面、Esc、返回鍵或選好後收起。選單不掛到 body，樣式跟成員卡同一份 legacy CSS。
import type { JSX } from 'preact';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';

export interface GroupFilterOption {
  value: string;
  name: string;
  count: number;
}

export interface TeamMemberGroupFilterProps {
  /** 給報讀用的名稱（例：依小組篩選）。 */
  label: string;
  value: string;
  options: readonly GroupFilterOption[];
  onChange: (value: string) => void;
}

export function TeamMemberGroupFilter({ label, value, options, onChange }: TeamMemberGroupFilterProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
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
      if (!rootRef.current || rootRef.current.contains(event.target as Node)) return;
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
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    // 開啟時焦點移到目前選中的項目，方向鍵可上下移動。
    menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
      release();
    };
  }, [open]);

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
      class={`td-gf${open ? ' is-open' : ''}`}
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
          <path d="M3 5h18l-7 8.2V19l-4 2v-7.8L3 5Z"></path>
        </svg>
        <span class="td-gf-name">{current?.name}</span>
        <span class="td-gf-count">{current?.count}</span>
        <svg class="td-gf-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="m6 9 6 6 6-6"></path>
        </svg>
      </button>
      {open && (
        <div id={menuId} class="td-gf-menu" role="menu" aria-label={label} ref={menuRef} onKeyDown={onMenuKey}>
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
                <span class="td-gf-opt-count">{o.count}</span>
                <svg class="td-gf-check" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="m5 12.5 4.5 4.5L19 7.5"></path>
                </svg>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
