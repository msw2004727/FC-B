import type { JSX } from 'preact';
import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import '../moderation.css';

export interface MoreMenuItem {
  key: string;
  label: string;
  icon?: 'flag' | 'block' | 'unblock' | 'trash';
  danger?: boolean;
  sep?: boolean;
  disabled?: boolean;
  /** signal：本選單卸載（換頁）時中止，讓它開出的表單跟著關。 */
  onSelect: (signal: AbortSignal) => void;
}

const ICON_PATH: Record<NonNullable<MoreMenuItem['icon']>, JSX.Element> = {
  flag: <path d="M5 21V4.5M5 4.5h11l-2 4 2 4H5" />,
  block: <><circle cx="12" cy="12" r="8" /><path d="M6.4 6.4l11.2 11.2" /></>,
  unblock: <><circle cx="12" cy="12" r="8" /><path d="M8.5 12.2l2.4 2.4 4.6-4.8" /></>,
  trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v5M13.5 11v5" />,
};

function MoreIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="5.5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="18.5" cy="12" r="1.8" />
    </svg>
  );
}

export function MoreMenu(props: {
  items: readonly MoreMenuItem[];
  label: string;
  triggerClass?: string;
}): JSX.Element | null {
  const { items, label } = props;
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const lifeRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      lifeRef.current?.abort();
      lifeRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: PointerEvent): void => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (items.length === 0) return null;
  const triggerClass = props.triggerClass ?? 'mod-more';
  return (
    <span class="mod-anchor" ref={anchorRef}>
      <button
        type="button"
        class={triggerClass}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreIcon />
      </button>
      {open ? (
        <div class="mod-menu" role="menu" aria-label={label}>
          {items.map((item) => (
            <Fragment key={item.key}>
              {item.sep ? <div class="mod-sep" role="separator" /> : null}
              <button
                type="button"
                role="menuitem"
                class={item.danger ? 'mod-danger' : undefined}
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  lifeRef.current ??= new AbortController();
                  item.onSelect(lifeRef.current.signal);
                }}
              >
                {item.icon ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{ICON_PATH[item.icon]}</svg>
                ) : null}
                <span>{item.label}</span>
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
    </span>
  );
}
