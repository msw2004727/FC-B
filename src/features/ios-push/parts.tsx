import type { JSX } from 'preact';

export function Bell({ size }: { size: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      <path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 004 0" />
    </svg>
  );
}

/** 按鈕字留在原位佔寬度，等待時轉圈蓋在上面，寬度不變。 */
export function BusyLabel({ busy, label }: { busy: boolean; label: string }): JSX.Element {
  return (
    <>
      <span class={busy ? 'ios-push-ghost' : undefined}>{label}</span>
      {busy && (
        <svg class="ios-push-spin" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false">
          <path d="M12 3a9 9 0 1 1-9 9" />
        </svg>
      )}
    </>
  );
}
