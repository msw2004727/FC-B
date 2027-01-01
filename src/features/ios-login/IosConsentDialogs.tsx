// 已登入、沒有同意紀錄時的同意框，以及「不同意就會登出」說明（撤回同意也用同一個畫面）。
// 兩個框都沒有 ✕：Esc、返回鍵、點背景都關不掉，只能選一個按鈕。外觀沿用登入框。

import type { ComponentChildren, JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';

import '@/app/MobileLineLoginHintModal.css';
import { useT } from '@/i18n/i18n';
import { useAppleMember } from '@/data/apple-member';
import { signOutAndReload } from '@/data/auth';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import { BusySpinner } from '@/ui/BusySpinner';
import { Modal } from '@/ui/Modal';

import {
  acceptIosConsent, IosConsentError, isIosLatestWithChats, withdrawIosConsent, type IosConsentErrorKind,
} from './consent';
import { useIosLoginT, type IosLoginKey } from './ios-login-i18n';
import { useQuietFocus, wrapBackward } from './quiet-focus';
import './ios-login.css';
import './ios-consent.css';

const ERROR_TEXT: Record<IosConsentErrorKind, IosLoginKey> = {
  network: 'errNetwork',
  later: 'errLater',
  limit: 'errLimit',
  account: 'errAccount',
  version: 'errVersion',
  auth: 'errAuth',
  other: 'errOther',
};

const kindOf = (err: unknown): IosConsentErrorKind => (err instanceof IosConsentError ? err.kind : 'other');

function Box({ title, onClose, children }: { title: string; /** 有給才關得掉（Esc、返回鍵）。 */ onClose?: () => void; children: ComponentChildren }): JSX.Element {
  // 返回鍵關掉的是歷史紀錄那一格；重新掛載一次，框和返回鍵攔截都回來。
  const [round, setRound] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useQuietFocus(heading, undefined, round);
  return (
    <Modal key={round} open title={title} class="ios-login ios-consent-box action-ring-spin" closeOnOverlay={false} closeOnEsc={onClose !== undefined} onClose={onClose ?? (() => setRound((n) => n + 1))}>
      <div class="legacy-ui">
        <div class="modal-overlay open line-login-hint-overlay" id="modal-overlay" />
        <div class="modal open" id="mobile-line-login-hint-modal">
          <div class="modal-header">
            <h3 ref={heading} tabIndex={-1} onKeyDown={wrapBackward}>{title}</h3>
          </div>
          <div class="modal-body line-login-hint-body">{children}</div>
        </div>
      </div>
    </Modal>
  );
}

function ErrorLine({ kind }: { kind: IosConsentErrorKind | null }): JSX.Element | null {
  const text = useIosLoginT();
  return kind === null ? null : <p class="ios-login-error" role="alert">{text(ERROR_TEXT[kind])}</p>;
}

const icon = (path: JSX.Element): JSX.Element => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {path}
  </svg>
);
const POINTS: readonly (readonly [IosLoginKey, IosLoginKey, JSX.Element])[] = [
  ['pushTitle', 'pushText', icon(<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2.2 2.2 0 0 0 4 0" />)],
  ['dataTitle', 'dataText', icon(<path d="M9 2.8h6a2 2 0 0 1 2 2v14.4a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V4.8a2 2 0 0 1 2-2zM11 18.3h2" />)],
  ['permTitle', 'permText', icon(<path d="M4 8h3.2l1.5-2.4h6.6L16.8 8H20v11H4zM12 16.4a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z" />)],
];

export function IosConsentAsk({ onRead, onDecline }: { onRead: () => void; onDecline: () => void }): JSX.Element {
  const t = useT();
  const text = useIosLoginT();
  const control = useActionRingControl();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<IosConsentErrorKind | null>(null);
  const outdated = error === 'version';

  const accept = async (): Promise<void> => {
    if (busy) return;
    if (outdated) return location.reload();
    setBusy(true);
    setError(null);
    control.start();
    try {
      const apply = await acceptIosConsent();
      if (await control.succeed()) apply();
    } catch (err) {
      control.fail();
      setError(kindOf(err));
      setBusy(false);
    }
  };

  return (
    <Box title={text('notice')}>
      <ul class="ios-consent-points">
        {POINTS.map(([title, body, mark]) => (
          <li key={title}>
            {mark}
            <div>
              <b>{text(title)}</b>
              <span>{text(body)}</span>
            </div>
          </li>
        ))}
      </ul>
      <button type="button" class="ios-consent-link" disabled={busy} onClick={onRead}>{text('readFull')}</button>
      <ErrorLine kind={error} />
      <ActionRingButton type="button" class="ios-consent-primary" control={control} busyLabel={t('ui.modal.loading')} disabled={busy} onClick={() => void accept()}>
        {text(outdated ? 'reload' : 'accept')}
      </ActionRingButton>
      <button type="button" class="ios-consent-quiet" disabled={busy} onClick={() => { window.dispatchEvent(new Event('fcb:create-void')); onDecline(); }}>{text('decline')}</button>
    </Box>
  );
}

/** 已同意舊版、手機通知開著的人：問要不要收新種類。不擋使用，返回鍵可以先收起。 */
export function IosLatestAsk({ onRead, onLater, onClose }: {
  onRead: () => void;
  onLater: () => void;
  onClose: () => void;
}): JSX.Element {
  const chats = isIosLatestWithChats();
  const t = useT();
  const text = useIosLoginT();
  const control = useActionRingControl();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<IosConsentErrorKind | null>(null);

  const accept = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    control.start();
    try {
      const apply = await acceptIosConsent();
      if (await control.succeed()) apply();
    } catch (err) {
      control.fail();
      setError(kindOf(err));
      setBusy(false);
    }
  };

  return (
    <Box title={text(chats ? 'moreTitle' : 'moreTitleInbox')} onClose={onClose}>
      <p class="ios-consent-text">
        <span>{text(chats ? 'moreText' : 'moreTextInbox')}</span>
        <span>{text('moreEach')}</span>
      </p>
      <button type="button" class="ios-consent-link" disabled={busy} onClick={onRead}>{text('readFull')}</button>
      <ErrorLine kind={error} />
      <ActionRingButton type="button" class="ios-consent-primary" control={control} busyLabel={t('ui.modal.loading')} disabled={busy} onClick={() => void accept()}>
        {text('moreAccept')}
      </ActionRingButton>
      <button type="button" class="ios-consent-quiet" disabled={busy} onClick={onLater}>{text('moreLater')}</button>
    </Box>
  );
}

export function IosConsentDecline({ uid, withdraw, onBack, onDelete }: {
  uid: string;
  /** 從全文按「撤回同意」進來：按登出前先記撤回。 */
  withdraw: boolean;
  onBack: () => void;
  onDelete: () => void;
}): JSX.Element {
  const text = useIosLoginT();
  const apple = useAppleMember(uid);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<IosConsentErrorKind | null>(null);

  const leave = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (withdraw) await withdrawIosConsent();
      // 失敗時 signOutAndReload 自己會提示
      if (!(await signOutAndReload())) setBusy(false);
    } catch (err) {
      setError(kindOf(err));
      setBusy(false);
    }
  };

  return (
    <Box title={text('declineTitle')}>
      <p class="ios-consent-text">
        <span>{text('declineKeep')}</span>
        {/* 兩種會員的代號格式一樣，要看登入憑證；Apple 會員在網站沒有登入入口。還不知道時先不寫這句 */}
        {apple !== null && <span>{text(apple ? 'declineLater' : 'declineLine')}</span>}
      </p>
      <ErrorLine kind={error} />
      <button type="button" class="ios-consent-primary" disabled={busy} onClick={onBack}>{text('back')}</button>
      <button type="button" class="ios-consent-secondary" disabled={busy} aria-busy={busy} onClick={() => void leave()}>
        {busy && <BusySpinner tone="current" />}
        {text('signOut')}
      </button>
      <button type="button" class="ios-consent-link is-quiet" disabled={busy} onClick={onDelete}>{text('deleteAccount')}</button>
    </Box>
  );
}
