// 群組圖示（兩個人）：群組聊天室標題、成員鈕與抽屜群組列共用。樣式由使用處的 CSS 決定（.pmg-icon）。
import type { JSX } from 'preact';

export function GroupIcon(): JSX.Element {
  return (
    <svg class="pmg-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="9" cy="9" r="3.2" />
      <path d="M3.5 18.5c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6" />
      <circle cx="16.6" cy="8.2" r="2.5" />
      <path d="M15.4 13.2c2.6-.3 4.6 1.2 5.1 4" />
    </svg>
  );
}
