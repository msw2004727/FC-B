// 賽事瀏覽次數（站長 12-11，預覽方案 A）：列表卡與賽事首頁右上角、賽制標籤左邊。圖示與活動詳情頁相同（眼睛 13px）。
import type { JSX } from 'preact';

export function ViewCount({ n, label }: { n: number; label: string }): JSX.Element {
  const text = n.toLocaleString();
  return (
    <span class="cp-vc" role="img" aria-label={`${label} ${text}`} title={label}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      {text}
    </span>
  );
}
