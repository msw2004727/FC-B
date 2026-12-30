// 頁尾「數字怎麼算」：兩頁共用，平常收著。
import './board.css';
import type { ComponentChildren, JSX } from 'preact';

export function Notes({ title, children }: { title: string; children: ComponentChildren }): JSX.Element {
  return (
    <details class="bd-notes">
      <summary>{title}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg></summary>
      <ul>{children}</ul>
    </details>
  );
}
