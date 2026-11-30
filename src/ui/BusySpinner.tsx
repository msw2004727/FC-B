import './busy-spinner.css';
import type { JSX } from 'preact';

export interface BusySpinnerProps {
  /** light：實心主色底按鈕（白圈）；current：淺底／outline／圖示鈕（跟文字色） */
  tone?: 'light' | 'current';
  class?: string;
}

/** 按鈕送出中的裝飾性小轉圈；忙碌狀態由按鈕本身的 disabled＋aria-busy 表達。 */
export function BusySpinner({ tone = 'light', class: className }: BusySpinnerProps): JSX.Element {
  return (
    <span
      class={['busy-spinner', tone === 'current' ? 'busy-spinner--current' : '', className ?? '']
        .filter(Boolean).join(' ')}
      aria-hidden="true"
    />
  );
}
