// 賽事詳情頁右上「⋮」選單（站長賽事回饋第 4 項：刪除賽事、下架、恢復顯示、檢舉紀錄收進這裡）。
// 頁首 .cps-top 的直接子元素（Fragment，不包外層 div：.cps-iconbtn 的位置規則靠直接子元素、.cps-menu 貼頁首定位）。
// 鍵盤與讀屏照 menu-select.tsx：觸發鈕 aria-haspopup="menu"＋aria-expanded＋aria-controls；
// 打開（點按、Enter、空白鍵、↓）焦點到第一列，↑ 打開到最後一列；列上 ↑↓ 繞回、Home／End；
// Esc 收起且焦點回觸發鈕；Tab 移出就收起；點外面收起不搶焦點。選了某一列先把焦點放回觸發鈕再執行，
// 打開的確認框關掉後焦點回得來。

import type { JSX } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { Text } from '@/ui/Text';
import { DownIcon, MoreIcon } from './shell';

export interface MoreMenuItem {
  key: string;
  label: string;
  /** 紅字、上面一條細線（連著兩列紅字只留第一條）。 */
  danger?: boolean;
  /** 上面一條細線、字色照舊（cp-host 第 2 批「主辦 ▾」的「封面與聯絡」；行內樣式，不加 CSS）。 */
  sep?: boolean;
  onSelect: () => void;
}

export function MoreMenu({ label, items, initialOpen = false, text, id }: {
  /** 觸發鈕與選單的讀屏名稱（「更多」）。 */
  label: string;
  /** 有給：觸發鈕改成文字鈕「text ▾」（.cph-pill，報隊管理頁「主辦 ▾」）；沒給照舊是 ⋮ 圖示鈕。 */
  text?: string;
  /** 觸發鈕 id（收起面板時焦點回這顆）。 */
  id?: string;
  items: readonly MoreMenuItem[];
  /** harness 截圖用：首屏就展開（不搬焦點）。 */
  initialOpen?: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(initialOpen);
  // 打開時要把焦點放到哪一列；首屏展開（harness）不搬。
  const focusOnOpen = useRef<'first' | 'last' | null>(null);
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const itemNodes = (): HTMLButtonElement[] => Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);

  const openAt = (where: 'first' | 'last'): void => {
    focusOnOpen.current = where;
    setOpen(true);
  };

  const close = (returnFocus: boolean): void => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const where = focusOnOpen.current;
    focusOnOpen.current = null;
    if (!where) return;
    const nodes = itemNodes();
    (where === 'first' ? nodes[0] : nodes[nodes.length - 1])?.focus();
  }, [open]);

  // 開著時點觸發鈕與選單以外的地方就收起（擷取階段，不搶焦點）。
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: Event): void => {
      const target = event.target;
      if (target instanceof Node && (buttonRef.current?.contains(target) || menuRef.current?.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  const onButtonKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openAt(event.key === 'ArrowDown' ? 'first' : 'last');
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      close(true);
    }
  };

  const onMenuKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    const nodes = itemNodes();
    const index = nodes.findIndex((node) => node === event.target);
    if (index < 0) return;
    let target: HTMLButtonElement | undefined;
    if (event.key === 'ArrowDown') target = nodes[(index + 1) % nodes.length];
    else if (event.key === 'ArrowUp') target = nodes[index === 0 ? nodes.length - 1 : index - 1];
    else if (event.key === 'Home') target = nodes[0];
    else if (event.key === 'End') target = nodes[nodes.length - 1];
    else return;
    event.preventDefault();
    target?.focus();
  };

  const choose = (item: MoreMenuItem): void => {
    close(true);
    item.onSelect();
  };

  return (
    <>
      <button
        type="button"
        ref={buttonRef}
        id={id}
        class={text ? 'ui-button ui-button--secondary ui-button--sm cph-pill' : 'cps-iconbtn'}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          if (open) close(false);
          else openAt('first');
        }}
        onKeyDown={onButtonKeyDown}
      >
        {text ? (
          <>
            <Text class="ui-button__label">{text}</Text>
            <span class="ui-button__icon" aria-hidden="true"><DownIcon /></span>
          </>
        ) : <MoreIcon />}
      </button>
      {open ? (
        <div class="cps-menu" id={menuId} role="menu" aria-label={label} ref={menuRef} onKeyDown={onMenuKeyDown}>
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              tabIndex={-1}
              class={item.danger ? 'cps-menu__danger' : undefined}
              style={item.sep ? 'border-top:1px solid var(--d2-line);border-radius:0 0 10px 10px' : undefined}
              onClick={() => choose(item)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}
