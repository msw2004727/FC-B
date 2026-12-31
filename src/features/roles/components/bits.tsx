// 權限管理頁共用的小元件：圖示、標籤、開關、清單列、對話框。
import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useId, useRef } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { lockBody } from '@/ui/Modal';
import { nameOf } from '../data/perm-model';

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={d} /></svg>
);
export type MarkKind = 'on' | 'off' | 'bad' | 'wa';
const MARKS: Record<MarkKind, [string, string]> = {
  on: ['M5 13l4 4L19 7', '開'], off: ['M7 7l10 10M17 7L7 17', '關'], bad: ['M12 6v7M12 18v.01', '要處理'], wa: ['M12 6v7M12 18v.01', '提醒'],
};
export const Mark = ({ kind, label }: { kind: MarkKind; label?: string }) => (
  <span class={`rcf-mark ${kind}`} role="img" aria-label={label ?? MARKS[kind][1]}><Icon d={MARKS[kind][0]} /></span>
);
export const Go = () => <span class="rcf-go"><Icon d="M9 6l6 6-6 6" /></span>;
export const Tag = ({ tone, children }: { tone: 'risk' | 'warn' | 'gray' | 'ok'; children: ComponentChildren }) => <span class={`rcf-tag ${tone}`}>{children}</span>;

export function Switch({ on, label, disabled = false, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
  return <label class={`toggle-switch rcf-sw${disabled ? ' is-disabled' : ''}`}>
    <input type="checkbox" role="switch" aria-label={label} checked={on} disabled={disabled}
      onChange={event => { event.currentTarget.checked = on; onToggle(); }} />
    <span class="toggle-slider" />
  </label>;
}
export const Line = ({ kind, children }: { kind: MarkKind; children: ComponentChildren }) => <div class="rcf-line"><Mark kind={kind} /><span>{children}</span></div>;
export const CodeLines = ({ kind, codes }: { kind: MarkKind; codes: readonly string[] }) => <>{codes.map(code => <Line key={code} kind={kind}>{nameOf(code)}</Line>)}</>;
/** 受限提醒：每句依逗號分兩行。 */
export const LimitNotes = ({ notes }: { notes: readonly string[] }) => <>{notes.map(note => {
  const lines = note.split('，');
  return <div key={note} class="rcf-gap rcf-limit" data-limit-note>
    {lines.map((line, index) => <span key={line}>{line}{index < lines.length - 1 ? '，' : ''}</span>)}
  </div>;
})}</>;
export function Row({ mark, title, detail, children }: { mark?: MarkKind; title: ComponentChildren; detail?: ComponentChildren; children?: ComponentChildren }) {
  return <div class="rcf-row">{mark && <Mark kind={mark} />}<div class="t"><b>{title}</b>{detail && <small>{detail}</small>}</div>{children}</div>;
}
export const Empty = ({ children }: { children: ComponentChildren }) => <div class="rcf-card rcf-empty">{children}</div>;
export const Loading = () => <div class="rcf-card rcf-empty" role="status">載入中…</div>;
export const Retry = ({ onRetry }: { onRetry: () => void }) => (
  <div class="rcf-card rcf-empty" role="alert">讀取失敗<button type="button" class="rcf-btn acc" onClick={onRetry}>再試一次</button></div>
);
export function Search({ label, value, onInput }: { label: string; value: string; onInput: (value: string) => void }) {
  return <input class="rcf-in" type="search" placeholder={label} aria-label={label} value={value} onInput={event => onInput(event.currentTarget.value)} />;
}
export function Seg<T extends string>({ items, value, onPick }: { items: readonly (readonly [T, string])[]; value: T; onPick: (value: T) => void }) {
  return <div class="rcf-seg">{items.map(([key, label]) => (
    <button key={key} type="button" class={`rcf-chip${key === value ? ' on' : ''}`} aria-pressed={key === value} onClick={() => onPick(key)}>{label}</button>
  ))}</div>;
}

/** 對話框：鎖背景捲動、返回鍵與 Esc 關閉、Tab 不跑出去；送出中不能關。 */
export function Dialog({ title, children, footer, busy = false, onClose }: {
  title: string; children: ComponentChildren; footer: ComponentChildren; busy?: boolean; onClose: () => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const latest = useRef({ busy, onClose });
  latest.current = { busy, onClose };
  useEffect(() => {
    const previous = document.activeElement;
    const unlock = lockBody(document.body);
    const close = (): boolean => {
      if (latest.current.busy) return false;
      latest.current.onClose();
      return true;
    };
    const release = pushOverlay(close);
    const keydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key !== 'Tab') return;
      const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? []);
      const [first, last] = [items[0], items[items.length - 1]];
      const at = document.activeElement;
      if (!first || !last) { event.preventDefault(); panel.current?.focus(); }
      else if (event.shiftKey && (at === first || at === panel.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && at === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', keydown, true);
    panel.current?.focus();
    return () => {
      document.removeEventListener('keydown', keydown, true);
      release(); unlock();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return createPortal(
    <div class="legacy-ui">
      <div class="rcf-ov" onClick={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
        <div ref={panel} class="rcf-dlg" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
          <h3 id={id}>{title}</h3>
          <div class="rcf-dlg-b">{children}</div>
          <div class="rcf-dlg-f">{footer}</div>
        </div>
      </div>
    </div>, document.body,
  );
}
export interface Note { title: string; body: ComponentChildren }
export const NoteDialog = ({ note, onClose }: { note: Note; onClose: () => void }) => (
  <Dialog title={note.title} onClose={onClose} footer={<button type="button" class="primary-btn" onClick={onClose}>知道了</button>}>{note.body}</Dialog>
);
/** 高風險逐項勾選。 */
export function RiskBox({ rows, ticked, disabled = false, onTick }: {
  rows: readonly { key: string; title: string; detail: string }[]; ticked: ReadonlySet<string>; disabled?: boolean; onTick: (key: string) => void;
}) {
  if (!rows.length) return null;
  return <div class="rcf-risk"><div class="rcf-sec">高風險，請逐項勾選</div>{rows.map(row => (
    <label key={row.key}><input type="checkbox" checked={ticked.has(row.key)} disabled={disabled} onChange={() => onTick(row.key)} />
      <span><b>{row.title}</b><small>{row.detail}</small></span></label>
  ))}</div>;
}
export const toggleIn = (set: ReadonlySet<string>, key: string): Set<string> => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};
