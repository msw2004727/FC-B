// iOS App 登入框的畫面（站長 2026-12-23 同意的五格）。狀態與動作都在 controller.ts。
// 焦點、返回鍵、最上層沿用共用 Modal；外觀沿用網站登入提示框（MobileLineLoginHintModal.css），
// Modal 自己的外框在 ios-login.css 收掉。審查登入在最下方。過渡版只有 LINE 一顆。
// 同意列每次打開都是空的：沒勾按登入只顯示提示，不通知 App、不給票。審查登入不用勾（登入後走同意框）。

import type { JSX } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';

import '@/app/MobileLineLoginHintModal.css';
import { lt, useT } from '@/i18n/i18n';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import { Modal } from '@/ui/Modal';

import { cancelIosLogin, startIosLogin, type IosLoginErrorKind } from './controller';
import { useIosLoginT, type IosLoginKey } from './ios-login-i18n';
import { IosNoticeReader } from './IosNoticeReader';
import { useQuietFocus, wrapBackward } from './quiet-focus';
import { useIosLogin } from './useIosLogin';
import './ios-login.css';
import './ios-consent.css';

/** 畫面只顯示固定文字與代號，不顯示套件或伺服器的原文。 */
const ERROR_TEXT: Record<IosLoginErrorKind, IosLoginKey> = {
  busy: 'busy',
  network: 'network',
  not_ready: 'notReady',
  failed: 'failed',
};

export function IosLoginSheet({ onClose }: { onClose: () => void }): JSX.Element {
  const t = useT();
  const text = useIosLoginT();
  const { route } = useLocation();
  const view = useIosLogin(onClose);
  const busy = view.phase === 'waiting' || view.phase === 'finishing';
  const finishing = view.phase === 'finishing';
  const control = useActionRingControl();
  // 登入中縮成進度環；結束不打勾直接展開（成功時整個框會關閉，不顯示成功畫面）
  useLayoutEffect(() => {
    if (busy) control.start();
    else control.fail();
  }, [busy]);
  const login = lt('lineLoginHint.title', '用 LINE 登入');
  const [agreed, setAgreed] = useState(false);
  const [missed, setMissed] = useState(false);
  const [reading, setReading] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useQuietFocus(heading);
  const notice = text('notice');
  // 各語言詞序不同：用 {name} 標出連結的位置
  const [before = '', after = ''] = text('agree').split('{name}').map((part) => part.trim());
  const sentence = text('agree').replace('{name}', notice);
  const press = (): void => {
    if (!agreed) return setMissed(true);
    void startIosLogin(agreed);
  };

  return (
    <>
      <Modal open title={text('title')} busy={finishing} busyMessage={t('ui.modal.loading')} class="ios-login" closeOnOverlay={false} onClose={cancelIosLogin}>
        <div class="legacy-ui">
          <div class="modal-overlay open line-login-hint-overlay" id="modal-overlay" />
          <div class="modal open" id="mobile-line-login-hint-modal">
            <div class="modal-header">
              <h3 ref={heading} tabIndex={-1} onKeyDown={wrapBackward}>{text('title')}</h3>
              <button type="button" class="modal-close" aria-label={lt('common.close', '關閉')} disabled={finishing} onClick={cancelIosLogin}>
                ✕
              </button>
            </div>
            <div class="modal-body line-login-hint-body">
              {view.phase === 'unsupported' ? (
                <p class="ios-login-old" role="alert">{text('oldApp')}</p>
              ) : (
                <>
                  <div class={`ios-agree${missed ? ' is-missing' : ''}`}>
                    <label>
                      <input
                        id="ios-agree-box"
                        type="checkbox"
                        checked={agreed}
                        disabled={busy}
                        aria-label={sentence}
                        aria-invalid={missed}
                        onChange={(event) => {
                          setAgreed(event.currentTarget.checked);
                          setMissed(false);
                        }}
                      />
                      {before}
                    </label>
                    <button type="button" class="ios-agree-link" disabled={busy} onClick={() => setReading(true)}>
                      {notice}
                    </button>
                    {after !== '' && <label for="ios-agree-box">{after}</label>}
                  </div>
                  {missed && <p class="ios-agree-error" role="alert">{text('agreeFirst')}</p>}
                  <ActionRingButton
                    type="button"
                    class="line-login-hint-action line-login-hint-open"
                    control={control}
                    busyLabel={t('ui.modal.loading')}
                    disabled={busy}
                    aria-busy={busy}
                    onClick={press}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#fff" d="M12 3C6.48 3 2 6.58 2 11c0 3.96 3.6 7.27 8.46 7.9.33.07.78.22.89.5.1.26.07.66.03.92l-.14.86c-.04.26-.2 1 .88.55 1.08-.46 5.83-3.43 7.95-5.88C21.53 14.24 22 12.67 22 11c0-4.42-4.48-8-10-8z" />
                    </svg>
                    {login}
                  </ActionRingButton>
                </>
              )}
              {view.phase === 'error' && (
                <p class="ios-login-error" role="alert" data-code={view.code}>
                  {text(ERROR_TEXT[view.kind])}
                  <span>{view.code}</span>
                </p>
              )}
              <button type="button" class="line-login-hint-cancel" disabled={finishing} onClick={cancelIosLogin}>
                {lt('common.cancel', '取消')}
              </button>
              <div class="rv-hint-foot">
                <button
                  type="button"
                  class="rv-hint-link"
                  disabled={busy}
                  onClick={() => {
                    if (cancelIosLogin()) route('/review-login');
                  }}
                >
                  {lt('lineLoginHint.reviewerSignIn', 'Reviewer sign-in')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </Modal>
      {reading && <IosNoticeReader onClose={() => setReading(false)} />}
    </>
  );
}
