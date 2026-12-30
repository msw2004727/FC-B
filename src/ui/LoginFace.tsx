import type { JSX } from 'preact';

import { isIosApp } from '@/core/android-app';
import { lt } from '@/i18n/i18n';

const LINE_PATH = 'M12 2C6.48 2 2 5.83 2 10.5c0 4.18 3.66 7.68 8.58 8.38.33.07.78.22.9.5.1.26.07.66.03.92l-.15.86c-.04.26-.2 1.01.88.55s5.88-3.47 8.03-5.93C22.08 13.79 22 12.18 22 10.5 22 5.83 17.52 2 12 2z';

/** 登入鈕的字。iPhone App 內按了還能選 Apple，所以只寫「登入」；其他地方是「LINE 登入」。 */
export const loginLabel = (): string => (isIosApp() ? lt('登入') : lt('LINE 登入'));

/** 接在 line-login-btn 後面：iPhone App 內改用站內主色，不用 LINE 綠。 */
export const loginLook = (): string => (isIosApp() ? ' is-app' : '');

/** 沒有 line-login-btn 樣式的登入鈕用。 */
export const loginColors = (): string => (
  isIosApp() ? 'background:var(--login-app-bg);color:var(--login-app-fg)' : 'background:#06C755;color:#fff'
);

/** 登入鈕的圖示：iPhone App 內是人像，其他地方是 LINE 對話框。 */
export function LoginIcon({ size }: { size: number }): JSX.Element {
  return isIosApp() ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c.7-3.7 3.7-6 7.5-6s6.8 2.3 7.5 6" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="#fff" aria-hidden="true" focusable="false">
      <path d={LINE_PATH} />
    </svg>
  );
}
