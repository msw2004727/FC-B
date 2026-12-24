// 框打開時焦點放在標題或對話框本身（不畫框），不落在第一顆按鈕上：框常是自己跳出來的，
// 一開就套粗框很突兀。共用 Modal 沒有指定初始焦點的方式，所以在它聚焦之後再移一次，不改共用檔。
// 焦點仍在對話框內，報讀軟體念得到標題；之後按 Tab 照常看得到焦點框。

import type { JSX, RefObject } from 'preact';
import { useEffect } from 'preact/hooks';

export function useQuietFocus(ref: RefObject<HTMLElement>, select: (node: HTMLElement) => HTMLElement | null = (node) => node, again = 0): void {
  useEffect(() => {
    if (ref.current) select(ref.current)?.focus({ preventScroll: true });
  }, [again]);
}

/** 焦點在標題上按 Shift+Tab：標題前面沒有可聚焦的東西，接到框內最後一個，焦點才不會跑出去。 */
export function wrapBackward(event: JSX.TargetedKeyboardEvent<HTMLElement>): void {
  if (event.key !== 'Tab' || !event.shiftKey) return;
  const all = event.currentTarget.closest('dialog')?.querySelectorAll<HTMLElement>('a[href], button, input') ?? [];
  const last = [...all].filter((el) => !el.matches(':disabled') && getComputedStyle(el).visibility !== 'hidden').pop();
  if (!last) return;
  event.preventDefault();
  event.stopPropagation();
  last.focus();
}
