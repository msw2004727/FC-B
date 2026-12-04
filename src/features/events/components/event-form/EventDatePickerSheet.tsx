import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { getCurrentLocale, useLegacyT } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import type { EventFormT } from './form-i18n';
import './event-date-picker.css';

/*
 * 活動日期選擇面板（站長 12-01：日期要能一次複選，按打勾才一次套用；取消不套用）。
 * 原生 <input type="date"> 一次只能選一天、選完就關，所以改用自製月曆。
 * 只由 EventFormFields 引入，跟著延後載入的表單分塊走，不進首頁入口。
 * multiple=false（編輯既有活動）時點一天就是換成那一天。
 */

export const MAX_EVENT_DATES = 30;

export interface EventDatePickerSheetProps {
  open: boolean;
  /** 建立模式可複選；編輯只能單選。 */
  multiple: boolean;
  /** 打開當下已選的日期（YYYY-MM-DD）。 */
  initial: readonly string[];
  /** 今天（YYYY-MM-DD，本機時區）；早於今天的日期不能選（已選的舊日期仍可取消）。 */
  today: string;
  ft: EventFormT;
  onApply(dates: string[]): void;
  onCancel(): void;
}

interface YM { y: number; m: number } // m：1～12

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function isoDate(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

export function localTodayIso(now: Date = new Date()): string {
  return isoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function parseYM(value: string | undefined): YM | null {
  const match = value ? ISO_RE.exec(value) : null;
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]) };
}

function shiftMonth(ym: YM, delta: number): YM {
  const index = ym.y * 12 + (ym.m - 1) + delta;
  return { y: Math.floor(index / 12), m: (index % 12) + 1 };
}

function daysInMonth(ym: YM): number {
  return new Date(ym.y, ym.m, 0).getDate();
}

/** 把 ISO 日期加減天數（用本機日曆，跨月跨年都對）。 */
function addDays(iso: string, delta: number): string {
  const match = ISO_RE.exec(iso);
  if (!match) return iso;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + delta);
  return localTodayIso(date);
}

/** 把 ISO 日期加減月數，日子超過該月天數時取月底。 */
function addMonths(iso: string, delta: number): string {
  const match = ISO_RE.exec(iso);
  if (!match) return iso;
  const ym = shiftMonth({ y: Number(match[1]), m: Number(match[2]) }, delta);
  return isoDate(ym.y, ym.m, Math.min(Number(match[3]), daysInMonth(ym)));
}

function formatter(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat | null {
  try {
    return new Intl.DateTimeFormat(getCurrentLocale(), options);
  } catch {
    return null;
  }
}

export function EventDatePickerSheet(props: EventDatePickerSheetProps): JSX.Element | null {
  const { open } = props;
  const lt = useLegacyT();
  const latest = useRef(props);
  latest.current = props;
  // 已選日期與「游標日期」（決定顯示哪個月、哪一天接 Tab）。同時存 ref：連點／連按在重畫前也以最新值計算。
  const [selected, setSelectedState] = useState<readonly string[]>([]);
  const selectedRef = useRef<readonly string[]>([]);
  const [focusIso, setFocusIsoState] = useState('');
  const focusRef = useRef('');
  const setSelected = (next: readonly string[]): void => {
    selectedRef.current = next;
    setSelectedState(next);
  };
  const setFocusIso = (next: string): void => {
    focusRef.current = next;
    setFocusIsoState(next);
  };
  const gridRef = useRef<HTMLDivElement | null>(null);
  /** 下一次重畫後要把焦點移過去的日期（打開時、方向鍵換日時）；畫面上還沒有那天就等下一次重畫。 */
  const pendingFocus = useRef('');

  // 每次打開都從當下已選日期重來（取消不套用＝下次打開仍是原本的）。
  useLayoutEffect(() => {
    if (!open) return;
    const { initial, today } = latest.current;
    const start = [...initial].filter(v => ISO_RE.test(v)).sort();
    setSelected(start);
    const anchor = start[0] ?? today;
    setFocusIso(anchor);
    pendingFocus.current = anchor;
  }, [open]);

  // 關閉後把焦點還給打開面板的那顆鈕（鍵盤／讀屏不會掉到 body、跳出表單）。
  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (opener && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    return pushOverlay(() => {
      latest.current.onCancel();
      return true;
    });
  }, [open]);

  // 打開時與方向鍵換日時，把焦點放到對應日期（鍵盤／讀屏可直接操作）。
  useEffect(() => {
    const wanted = pendingFocus.current;
    if (!open || !wanted || wanted !== focusIso) return;
    const button = gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${wanted}"]`);
    if (!button) return;
    pendingFocus.current = '';
    const target = button.disabled
      ? gridRef.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]:not(:disabled)')
      : button;
    target?.focus({ preventScroll: true });
  }, [open, focusIso]);

  const monthTitleFmt = useMemo(() => formatter({ year: 'numeric', month: 'long' }), [open]);
  const weekdayFmt = useMemo(() => formatter({ weekday: 'narrow' }), [open]);
  const fullDateFmt = useMemo(() => formatter({ year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }), [open]);

  if (!open) return null;

  const { multiple, today, ft, initial } = props;
  const selectedSet = new Set(selected);
  const initialSet = new Set(initial);
  const isDisabled = (iso: string): boolean => iso < today && !initialSet.has(iso);

  const toggle = (iso: string): void => {
    if (isDisabled(iso)) return;
    const current = selectedRef.current;
    const has = current.includes(iso);
    if (!multiple) {
      // 單選（編輯）像單選鈕：點已選那天不動作，避免按 ✓ 後變成沒有日期。
      if (!has) setSelected([iso]);
      return;
    }
    if (has) {
      setSelected(current.filter(v => v !== iso));
      return;
    }
    if (current.length >= MAX_EVENT_DATES) {
      toast.show(lt('最多選擇 30 個日期', '最多選擇 30 個日期'));
      return;
    }
    setSelected([...current, iso].sort());
  };

  const goMonth = (delta: number): void => {
    setFocusIso(addMonths(focusRef.current || today, delta));
  };

  // 鍵盤照 WAI-ARIA 日期選擇對話框：方向鍵換日／週，PageUp／PageDown 換月，加 Shift 換年；Enter／空白鍵＝點選。
  const onGridKey = (event: KeyboardEvent): void => {
    const from = focusRef.current;
    if (!from) return;
    const dayStep: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const monthStep: Record<string, number> = { PageUp: -1, PageDown: 1 };
    let next: string;
    if (dayStep[event.key] !== undefined) {
      next = addDays(from, dayStep[event.key] ?? 0);
    } else if (monthStep[event.key] !== undefined) {
      next = addMonths(from, (monthStep[event.key] ?? 0) * (event.shiftKey ? 12 : 1));
    } else {
      return;
    }
    event.preventDefault();
    setFocusIso(next);
    pendingFocus.current = next;
  };

  // Esc＝取消；Tab 只在面板內循環（面板 portal 到 body，表單 modal 的 Esc／Tab 處理收不到這裡的事件）。
  const onPanelKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      latest.current.onCancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const panel = event.currentTarget as HTMLElement;
    const items = [...panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter(b => b.tabIndex >= 0);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const view: YM = parseYM(focusIso) ?? parseYM(today) ?? { y: 2000, m: 1 };
  const firstWeekday = new Date(view.y, view.m - 1, 1).getDay();
  const total = daysInMonth(view);
  let tabbableIso = ISO_RE.test(focusIso) ? focusIso : isoDate(view.y, view.m, 1);
  // 停在不能選的過去日期時，改讓本月第一個可選的日子接 Tab（停用的按鈕拿不到焦點）。
  if (isDisabled(tabbableIso)) {
    for (let d = 1; d <= total; d += 1) {
      const candidate = isoDate(view.y, view.m, d);
      if (!isDisabled(candidate)) {
        tabbableIso = candidate;
        break;
      }
    }
  }

  const cells: JSX.Element[] = [];
  for (let i = 0; i < firstWeekday; i += 1) cells.push(<span key={`pad-${i}`} class="cedp-pad" />);
  for (let d = 1; d <= total; d += 1) {
    const iso = isoDate(view.y, view.m, d);
    const isOn = selectedSet.has(iso);
    const disabled = isDisabled(iso);
    const label = fullDateFmt ? fullDateFmt.format(new Date(view.y, view.m - 1, d)) : iso;
    cells.push(
      <button
        key={iso}
        type="button"
        class={`cedp-day${isOn ? ' is-on' : ''}${iso === today ? ' is-today' : ''}`}
        data-date={iso}
        aria-pressed={isOn}
        aria-label={label}
        disabled={disabled}
        tabIndex={iso === tabbableIso ? 0 : -1}
        onClick={() => {
          setFocusIso(iso);
          toggle(iso);
        }}
      >
        {d}
      </button>,
    );
  }

  const weekdays: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    // 2023-01-01 是星期日
    weekdays.push(weekdayFmt ? weekdayFmt.format(new Date(2023, 0, 1 + i)) : '日一二三四五六'.charAt(i));
  }
  const monthTitle = monthTitleFmt ? monthTitleFmt.format(new Date(view.y, view.m - 1, 1)) : `${view.y}/${view.m}`;

  return createPortal(
    <div class="legacy-ui">
      <div
        id="ce-date-sheet"
        class="cedp-overlay"
        onClick={(event) => {
          if (event.target === event.currentTarget) latest.current.onCancel();
        }}
      >
        <div class="cedp-panel" role="dialog" aria-modal="true" aria-labelledby="cedp-title" onKeyDown={onPanelKey}>
          <div class="cedp-head">
            <button type="button" class="cedp-cancel" onClick={() => latest.current.onCancel()}>
              {lt('取消', '取消')}
            </button>
            <div class="cedp-title" id="cedp-title">{ft('form.date.title')}</div>
            <button
              type="button"
              class="cedp-done"
              aria-label={ft('form.date.done')}
              onClick={() => latest.current.onApply([...selectedRef.current])}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 12.5 10 17.5 19 7" />
              </svg>
            </button>
          </div>
          <div class="cedp-month">
            <button type="button" class="cedp-nav" aria-label={ft('form.date.prevMonth')} onClick={() => goMonth(-1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6" /></svg>
            </button>
            <div class="cedp-month-title" aria-live="polite">{monthTitle}</div>
            <button type="button" class="cedp-nav" aria-label={ft('form.date.nextMonth')} onClick={() => goMonth(1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6" /></svg>
            </button>
          </div>
          <div class="cedp-week" aria-hidden="true">
            {weekdays.map((w, i) => <span key={i}>{w}</span>)}
          </div>
          <div class="cedp-grid" ref={gridRef} onKeyDown={onGridKey}>
            {cells}
          </div>
          {multiple && (
            <div class="cedp-foot" aria-live="polite">
              {ft('form.date.count', { N: selected.length })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
