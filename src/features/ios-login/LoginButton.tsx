// 登入框與分流頁的登入鈕。每一顆各自有進度環，環只出現在被按的那一顆。

import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';

import { on } from '@/core/events';
import { getCurrentLocale, useT } from '@/i18n/i18n';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';

interface Props {
  /** 這一顆進行中。 */
  busy: boolean;
  /** 有任何一顆進行中：都不能按。 */
  disabled: boolean;
  onPress: () => void;
  children: ComponentChildren;
}

function Base({ busy, disabled, onPress, children, look = '' }: Props & { look?: string }): JSX.Element {
  const t = useT();
  const control = useActionRingControl();
  // 登入中縮成進度環；結束不打勾直接展開（成功時整個框會關閉，不顯示成功畫面）
  useLayoutEffect(() => {
    if (busy) control.start();
    else control.fail();
  }, [busy]);
  return (
    <ActionRingButton
      type="button"
      class={`line-login-hint-action line-login-hint-open${look}`}
      control={control}
      busyLabel={t('ui.modal.loading')}
      disabled={disabled}
      aria-busy={busy}
      onClick={onPress}
    >
      {children}
    </ActionRingButton>
  );
}

export function LineButton({ children, ...props }: Props): JSX.Element {
  return (
    <Base {...props}>
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#fff" d="M12 3C6.48 3 2 6.58 2 11c0 3.96 3.6 7.27 8.46 7.9.33.07.78.22.89.5.1.26.07.66.03.92l-.14.86c-.04.26-.2 1 .88.55 1.08-.46 5.83-3.43 7.95-5.88C21.53 14.24 22 12.67 22 11c0-4.42-4.48-8-10-8z" />
      </svg>
      {children}
    </Base>
  );
}

// Apple 登入鈕的標誌與字是 Apple 按鈕圖服務產生的圖，不重畫、不裁切、不改色；來源與雜湊見 apple-button/SOURCE.md。
// 開關打開前 14 張必須都在（apple-flag.test.ts）。
const images = import.meta.glob<string>('./apple-button/*.png', { eager: true, query: '?url', import: 'default' });

const isDark = (): boolean => document.documentElement.getAttribute('data-theme') === 'dark';

/** 黑鈕（深色畫面是白鈕）上的官方圖；圖還沒到或載不到就看得到原本的文字。文字一直留給報讀。 */
function AppleFace({ children }: { children: ComponentChildren }): JSX.Element {
  const [dark, setDark] = useState(isDark);
  const [loaded, setLoaded] = useState('');
  useEffect(() => {
    // 跟隨系統時主題值不變，所以讀實際套用的那一個
    const sync = (): void => setDark(isDark());
    sync();
    return on('theme:changed', sync);
  }, []);
  const src = images[`./apple-button/${getCurrentLocale()}-${dark ? 'white' : 'black'}.png`];
  return (
    <>
      {src && <img class={`ios-apple-image${loaded === src ? '' : ' is-waiting'}`} src={src} width="280" height="44" alt="" onLoad={() => setLoaded(src)} />}
      <span class={src && loaded === src ? 'ios-apple-text' : undefined}>{children}</span>
    </>
  );
}

/** official=false：分流頁的「建立帳號」。同樣底色，但它不是 Apple 登入鈕，不放官方圖。 */
export function AppleButton({ children, official = true, ...props }: Props & { official?: boolean }): JSX.Element {
  return (
    <Base {...props} look=" ios-apple">
      {official ? <AppleFace>{children}</AppleFace> : children}
    </Base>
  );
}
