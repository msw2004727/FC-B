// iOS App 登入框的畫面（站長 2026-12-23 同意的五格）。狀態與動作都在 controller.ts。
// 焦點、返回鍵、最上層沿用共用 Modal；外觀沿用網站登入提示框（MobileLineLoginHintModal.css），
// Modal 自己的外框在 ios-login.css 收掉。審查登入在最下方。
// 新版 App 而且開關有開才多一顆 Apple；沒有時版面和只有 LINE 時相同。Apple 第一次登入在同一個框換成分流頁。
// 同意列每次打開都是空的：沒勾按登入只顯示提示，不通知 App、不給票。審查登入不用勾（登入後走同意框）。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';

import '@/app/MobileLineLoginHintModal.css';
import { lt, useT } from '@/i18n/i18n';
import { Modal } from '@/ui/Modal';

import { isAppleOffered, subscribeAppleFlag } from './apple-flag';
import type { AppLoginMethod } from './bridge';
import { cancelIosLogin, startIosLogin, type IosLoginErrorKind } from './controller';
import { useIosLoginT, type IosLoginKey } from './ios-login-i18n';
import { IosLoginChoice } from './IosLoginChoice';
import { IosNoticeReader } from './IosNoticeReader';
import { AppleButton, LineButton } from './LoginButton';
import { Phrases } from './Phrases';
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
  reload: 'errVersion',
  later: 'later',
  lineExpired: 'lineExpired',
  appleExpired: 'appleExpired',
  applePaused: 'applePaused',
  appleFailed: 'appleFailed',
};

export function IosLoginSheet({ onClose }: { onClose: () => void }): JSX.Element {
  const t = useT();
  const text = useIosLoginT();
  const { route } = useLocation();
  const view = useIosLogin(onClose);
  const busy = view.phase === 'waiting' || view.phase === 'finishing';
  const finishing = view.phase === 'finishing';
  const choice = view.phase === 'choosing' || view.phase === 'creating';
  const locked = finishing || view.phase === 'creating';
  const method = 'method' in view ? view.method : null;
  const [offered, setOffered] = useState(isAppleOffered);
  useEffect(() => {
    const update = (): void => setOffered(isAppleOffered());
    update();
    return subscribeAppleFlag(update);
  }, []);
  // 正在用 Apple 登入時不收起那一顆
  const apple = offered || method === 'apple';
  const login = text('line');
  // 等待文字放在被按的那一顆正下方：兩顆都在時，LINE 下面本來就有一行小字，直接換掉
  const waitingLine = busy && apple && method === 'line';
  const [agreed, setAgreed] = useState(false);
  const [missed, setMissed] = useState(false);
  const [reading, setReading] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // 換成分流頁或換回來時，原本的按鈕不在了，焦點回到標題
  useQuietFocus(heading, undefined, Number(choice));
  // 沒登入就關掉：首頁不再接續開團。
  const cancel = (): boolean => {
    const cancelled = cancelIosLogin();
    if (cancelled) window.dispatchEvent(new Event('fcb:create-void'));
    return cancelled;
  };
  const title = text(choice ? 'choiceTitle' : 'title');
  const notice = text('notice');
  // 各語言詞序不同：用 {name} 標出連結的位置
  const [before = '', after = ''] = text('agree').split('{name}').map((part) => part.trim());
  const sentence = text('agree').replace('{name}', notice);
  const press = (by: AppLoginMethod): void => {
    if (!agreed) return setMissed(true);
    void startIosLogin(agreed, by);
  };

  return (
    <>
      <Modal open title={title} busy={locked} busyMessage={t('ui.modal.loading')} class="ios-login action-ring-spin" closeOnOverlay={false} onClose={cancel}>
        <div class="legacy-ui">
          <div class="modal-overlay open line-login-hint-overlay" id="modal-overlay" />
          <div class="modal open" id="mobile-line-login-hint-modal">
            <div class="modal-header">
              <h3 ref={heading} tabIndex={-1} onKeyDown={wrapBackward}>{title}</h3>
              <button type="button" class="modal-close" aria-label={lt('common.close', '關閉')} disabled={locked} onClick={cancel}>
                ✕
              </button>
            </div>
            <div class="modal-body line-login-hint-body">
              {choice ? <IosLoginChoice creating={view.phase === 'creating'} /> : (
                <>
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
                      <LineButton busy={busy && method === 'line'} disabled={busy} onPress={() => press('line')}>{login}</LineButton>
                      {apple && (
                        <>
                          <p class={`line-login-hint-note${waitingLine ? ' is-waiting' : ''}`} role="status">
                            {text(waitingLine ? 'waiting' : 'member')}
                          </p>
                          <div class="line-login-hint-or">{lt('lineLoginHint.or', '或')}</div>
                          <AppleButton busy={busy && method === 'apple'} disabled={busy} onPress={() => press('apple')}>{text('apple')}</AppleButton>
                        </>
                      )}
                    </>
                  )}
                  {view.phase !== 'unsupported' && view.phase !== 'error' && (
                    <p class="ios-login-wait" role="status">{busy && !waitingLine ? text('waiting') : ''}</p>
                  )}
                  {view.phase === 'error' && (
                    <p class="ios-login-error" role="alert" data-code={view.code}>
                      <Phrases text={text(ERROR_TEXT[view.kind])}><span>{view.code}</span></Phrases>
                    </p>
                  )}
                  {view.phase === 'error' && view.kind === 'reload' && (
                    <button type="button" class="ios-consent-link" onClick={() => location.reload()}>{text('reload')}</button>
                  )}
                  <button type="button" class="line-login-hint-cancel" disabled={finishing} onClick={cancel}>
                    {lt('common.cancel', '取消')}
                  </button>
                  <div class="rv-hint-foot">
                    <button
                      type="button"
                      class="rv-hint-link"
                      disabled={busy}
                      onClick={() => {
                        if (cancel()) route('/review-login');
                      }}
                    >
                      {lt('lineLoginHint.reviewerSignIn', 'Reviewer sign-in')}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </Modal>
      {reading && <IosNoticeReader onClose={() => setReading(false)} />}
    </>
  );
}
