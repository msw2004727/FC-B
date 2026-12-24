// 登入框與分流頁的登入鈕。每一顆各自有進度環，環只出現在被按的那一顆。

import type { ComponentChildren, JSX } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

import { useT } from '@/i18n/i18n';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';

interface Props {
  /** 這一顆進行中。 */
  busy: boolean;
  /** 有任何一顆進行中：都不能按。 */
  disabled: boolean;
  onPress: () => void;
  children: ComponentChildren;
}

function Base({ busy, disabled, onPress, children, look = 'line-login-hint-open' }: Props & { look?: string }): JSX.Element {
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
      class={`line-login-hint-action ${look}`}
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

/** 不是登入鈕：一般按鈕，不放品牌標誌。沿用網站登入提示框的第二顆。 */
export function PlainButton(props: Props): JSX.Element {
  return <Base {...props} look="line-login-hint-login" />;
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

// 標誌只能用 Apple Design Resources 下載的檔，不自己畫：black.svg（白底用）、white.svg（黑底用）放進 apple-logo/ 就會出現。
// 開關打開前兩個檔必須都在（apple-flag.test.ts）。
const logos = import.meta.glob<string>('./apple-logo/{black,white}.svg', { eager: true, query: '?url', import: 'default' });

export function AppleButton({ children, ...props }: Props): JSX.Element {
  return (
    <Base {...props} look="line-login-hint-open ios-apple">
      {(['white', 'black'] as const).map((name) => {
        const src = logos[`./apple-logo/${name}.svg`];
        return src && <img key={name} class={`ios-apple-logo is-${name}`} src={src} alt="" />;
      })}
      {children}
    </Base>
  );
}
